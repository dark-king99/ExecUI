import React, { useState, useEffect, useRef } from "react";
import {
  ArrowLeft, ArrowRight, BarChart3, Network, Users,
  Megaphone, AlertCircle, Loader2, Shield, KeyRound, Sun, Moon,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { auth, sso, setToken } from "../services/api";
import { track } from "../lib/analytics";
import AnimatedLogo from "../components/AnimatedLogo";
import { ENTERPRISE_ONBOARDING_KEY } from "./EnterpriseOnboarding";
import { PLANS } from "../lib/plans";
import InputField from "./InputField";
import { ForgotPassword, NewPassword } from "./Recovery";
import { resetToken, clearResetToken } from "../lib/resetToken";
import { domainArea, appUrl, siteUrl } from "../lib/domains";

// ─── Brand panel data ────────────────────────────────────────────────────────
const features = [
  { icon: Users,     label: "CRM & Pipeline",          desc: "Unify customer data and drive revenue growth." },
  { icon: Megaphone, label: "Marketing Automation",     desc: "Orchestrate campaigns across every channel." },
  { icon: Network,   label: "Network Operations",       desc: "Monitor and protect critical infrastructure." },
  { icon: BarChart3, label: "Analytics", desc: "Dashboards across sales, marketing and operations." },
];
// Claims here must be true today: each is described in the Security Policy.
const badges = ["Zero-trust access", "Isolated workspaces", "SSO + MFA", "Encrypted secrets"];

const legalLink = "font-medium text-indigo-600 underline underline-offset-2 dark:text-indigo-400";
const TERMS_NEEDED = "Please accept the Terms of Service and Privacy Policy to continue.";

const MODES = [
  { id: "signin",     label: "Sign In" },
  { id: "enterprise", label: "Create Enterprise" },
  { id: "employee",   label: "Join Enterprise" },
];

// ─── Theme (the auth screen runs outside the app's SidebarProvider) ───────────
function useTheme() {
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem("theme") || "dark"; } catch { return "dark"; }
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try { localStorage.setItem("theme", theme); } catch { /* ignore */ }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

// ─── Scroll-reveal wrapper (IntersectionObserver) ─────────────────────────────
function Reveal({ children, className = "", delay = 0 }) {
  const ref = useRef(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setShown(true); io.disconnect(); } },
      { threshold: 0.1 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${delay}ms`, transitionTimingFunction: "cubic-bezier(0.22,1,0.36,1)" }}
      className={`transition duration-700 ${shown ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"} ${className}`}
    >
      {children}
    </div>
  );
}

export default function Login({ onLogin, initialMode = "signin" }) {
  const navigate = useNavigate();
  const [theme, toggleTheme] = useTheme();
  const [mode, setMode] = useState(initialMode);
  // The plan the new enterprise subscribes to (pre-selected from Home's plan
  // cards via ?plan=). Checkout opens with it right after the email is verified.
  const [plan, setPlan] = useState(() => {
    const p = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("plan") : null;
    return PLANS.some((x) => x.id === p) ? p : "starter";
  });
  const [billingInterval, setBillingInterval] = useState("month");
  const [networkProfile, setNetworkProfile] = useState("office");

  // shared form fields
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [company, setCompany] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [enterpriseCode, setEnterpriseCode] = useState("");

  const [acceptTerms, setAcceptTerms] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState(null);
  const [mfaStep, setMfaStep] = useState(false); // password OK, awaiting TOTP code
  const [mfaCode, setMfaCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false); // a saved recovery code instead of the app
  // "forgot" or "reset" replaces the sign-in form until it's done.
  const [panel, setPanel] = useState(() => (resetToken() ? "reset" : null));
  const [notice, setNotice] = useState(null);
  // Enterprise sign-up: after the details are accepted, a code is emailed and
  // nothing exists until it's entered here.
  const [verify, setVerify] = useState(null); // { email, sentTo, expiresAt }
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyNote, setVerifyNote] = useState(null);
  const [ssoBusy, setSsoBusy] = useState(false);
  const [ssoNote, setSsoNote] = useState(null);

  const finish = (response) => {
    setToken(response.token);
    track("logged_in", { method: mode });
    onLogin({ ...response.user, token: response.token });
  };

  const handleSubmit = async () => {
    setApiError(null);
    try {
      if (mode === "signin") {
        if (!email.trim() || !password.trim() || !employeeId.trim()) {
          return setApiError("Email, password and employee ID are required.");
        }
        if (mfaStep && mfaCode.replace(/-/g, "").length !== (useRecovery ? 12 : 6)) {
          return setApiError(useRecovery ? "Enter one of your 12-character recovery codes." : "Enter the 6-digit code from your authenticator app.");
        }
        setSubmitting(true);
        const res = await auth.login({ email, password, employeeId, ...(mfaStep ? { mfaCode } : {}) });
        // Account has 2FA: credentials are valid, now ask for the TOTP code.
        if (res.mfaRequired) { setMfaStep(true); return; }
        finish(res);
      } else if (mode === "enterprise") {
        if (!company.trim() || !email.trim() || !password.trim()) {
          return setApiError("Company name, email and password are required.");
        }
        if (!verify) {
          if (!acceptTerms) return setApiError(TERMS_NEEDED);
          setSubmitting(true);
          const pending = await auth.signup({ company, email, password, firstName, lastName, acceptTerms });
          setVerify(pending); setVerifyCode(""); setVerifyNote(null);
          return;
        }
        if (verifyCode.length !== 6) return setApiError("Enter the 6-digit code we emailed you.");
        setSubmitting(true);
        const res = await auth.verifySignup(verify.email, verifyCode);
        track("enterprise_signup_verified");
        const onboarding = {
          token: res.token,
          user: res.user,
          enterpriseCode: res.enterpriseCode ?? res.user?.enterpriseCode,
          employeeId: res.user?.employeeId,
          selectedPlan: plan,
          billingInterval,
          networkProfile: PLANS.find((p) => p.id === plan)?.network ? networkProfile : "office",
        };
        setToken(res.token);
        // Checkout stays on this domain (the website, when there are two); the
        // hand-off to the workspace happens after Paddle confirms (Welcome).
        sessionStorage.setItem(ENTERPRISE_ONBOARDING_KEY, JSON.stringify(onboarding));
        // Straight to Paddle checkout for the chosen plan. The workspace opens
        // after Paddle confirms the subscription (the trial means $0 today).
        navigate("/onboarding?checkout=start", { replace: true });
      } else {
        if (!enterpriseCode.trim() || !employeeId.trim() || !email.trim() || !password.trim()) {
          return setApiError("Enterprise code, employee ID, email and password are required.");
        }
        if (!acceptTerms) return setApiError(TERMS_NEEDED);
        setSubmitting(true);
        finish(await auth.employeeSignup({ enterpriseCode, employeeId, email, password, acceptTerms }));
      }
    } catch (err) {
      setApiError(err?.message ?? "Authentication failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const leavePanel = (message = null) => { clearResetToken(); setPanel(null); setApiError(null); setNotice(message); };
  const passwordChanged = (r) => {
    setMode("signin"); setEmail(r.email ?? ""); setEmployeeId(r.employeeId ?? ""); setPassword(""); setMfaStep(false);
    leavePanel("Your password is changed and every other device is signed out. Sign in with it below.");
  };

  const switchMode = (m) => {
    // On the website only enterprise sign-up lives here; signing in and joining
    // an enterprise happen on the workspace domain.
    if (domainArea() === "site" && m !== "enterprise") {
      window.location.assign(appUrl(m === "employee" ? "/login?mode=employee" : "/login"));
      return;
    }
    // …and creating an enterprise happens on the website.
    if (domainArea() === "app" && m === "enterprise") {
      window.location.assign(siteUrl("/signup"));
      return;
    }
    // Keep the address in step with the form, and the page to return to.
    const q = new URLSearchParams(window.location.search);
    if (m === "employee") q.set("mode", "employee"); else q.delete("mode");
    const qs = q.toString();
    navigate(`${m === "enterprise" ? "/signup" : "/login"}${qs ? `?${qs}` : ""}`, { replace: true });
    setMode(m); setNotice(null); setUseRecovery(false); setAcceptTerms(false); setApiError(null); setMfaStep(false); setMfaCode(""); setVerify(null); setVerifyCode(""); setVerifyNote(null);
  };
  const resendSignup = async () => {
    setApiError(null); setVerifyNote(null);
    try {
      const r = await auth.resendSignupCode(verify.email);
      setVerify(r); setVerifyCode(""); setVerifyNote(`A new code is on its way to ${r.sentTo}.`);
    } catch (e) { setApiError(e?.message ?? "Couldn't send a new code."); }
  };
  const handleKeyDown = (e) => { if (e.key === "Enter") handleSubmit(); };

  // ── Enterprise SSO ─────────────────────────────────────────────────────────
  // Look up the org's identity provider by work-email domain (or the enterprise
  // code already typed), then hand the browser to it. Deliberately says nothing
  // about whether an account exists.
  const startSso = async () => {
    setApiError(null);
    setSsoNote(null);
    setSsoBusy(true);
    try {
      const res = await sso.discover({ email, code: enterpriseCode });
      if (res?.sso && res.tenantId) {
        track("sso_login_started", { protocol: res.protocol });
        window.location.assign(sso.startUrl(res.tenantId, "/overview"));
        return;
      }
      setSsoNote(
        email || enterpriseCode
          ? "No Single Sign-On is configured for that organization. Sign in with your email, password and employee ID instead."
          : "Enter your work email above, then choose “Sign in with SSO”."
      );
    } catch (e) {
      setSsoNote(e?.message || "Couldn't reach the Single Sign-On service.");
    } finally {
      setSsoBusy(false);
    }
  };

  const heading = panel ? {
    forgot: { title: "Get back in", sub: "Enter your work email. We'll send a link to choose a new password, and your employee ID." },
    reset:  { title: "Choose a new password", sub: "This signs you out everywhere else." },
  }[panel] : {
    signin:     { title: "Welcome back", sub: "Sign in with your email, password, and employee ID." },
    enterprise: verify
      ? { title: "Check your email", sub: "Confirm your address to finish creating your enterprise." }
      : { title: "Create your enterprise", sub: "The first account is your organization. You become its admin. We'll email you a code to verify your address." },
    employee:   { title: "Join your enterprise", sub: "Use the enterprise code and employee ID your admin gave you." },
  }[mode];
  const activeIndex = MODES.findIndex((m) => m.id === mode);

  return (
    <div className="relative isolate min-h-screen w-full flex bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Back to the Home page */}
      <button
        onClick={() => (domainArea() === "app" ? window.location.assign(siteUrl("/")) : navigate("/"))}
        className="fixed left-5 top-5 z-50 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/70 px-3 py-2 text-xs font-medium text-slate-600 backdrop-blur transition hover:text-slate-900 dark:border-slate-700/60 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:text-white"
      >
        <ArrowLeft size={14} /> Home
      </button>

      {/* Theme toggle */}
      <button
        onClick={toggleTheme}
        title={theme === "dark" ? "Switch to light" : "Switch to dark"}
        className="fixed right-5 top-5 z-50 flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white/70 text-slate-500 backdrop-blur transition hover:text-slate-800 dark:border-slate-700/60 dark:bg-slate-800/60 dark:text-slate-400 dark:hover:text-slate-100"
      >
        {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
      </button>

      {/* ── LEFT: Brand panel (transparent — the shared ambient shows through) ── */}
      <div className="hidden lg:flex lg:w-[480px] xl:w-[520px] shrink-0 flex-col relative z-10 overflow-hidden border-r border-slate-200/60 dark:border-slate-800/60">
        <div className="relative z-10 flex flex-col h-full px-10 pb-12 pt-20">
          <div className="mb-14 animate-slide-up">
            <AnimatedLogo className="h-10" />
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 ml-1">Enterprise Platform</p>
          </div>
          <div className="mb-10">
            <h1 className="text-3xl xl:text-4xl font-semibold text-slate-900 dark:text-white leading-tight mb-4 animate-slide-up delay-75">
              Run every team<br />from one workspace.
            </h1>
            <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed max-w-xs animate-slide-up delay-150">CRM, marketing, network operations and analytics for one organization, with ExecAI to answer questions and make changes.</p>
          </div>
          <div className="flex flex-col gap-5 mb-auto">
            {features.map(({ icon: Icon, label, desc }) => (
              <div key={label} className="flex items-start gap-4">
                <div className="h-9 w-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 mt-0.5 dark:bg-slate-800/80 dark:border-slate-700/50">
                  <Icon size={16} className="text-slate-500 dark:text-slate-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200 leading-none mb-1">{label}</p>
                  <p className="text-xs text-slate-500">{desc}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-10 pt-8 border-t border-slate-200 dark:border-slate-800/60 animate-fade-in delay-700">
            <div className="flex flex-wrap gap-2">
              {badges.map((b) => (
                <span key={b} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-500 transition-colors hover:border-indigo-400 hover:text-slate-700 dark:bg-slate-800/60 dark:border-slate-700/40 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:border-indigo-500/40">
                  <Shield size={10} className="text-indigo-500 dark:text-indigo-400" />{b}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ── RIGHT: Auth form ── */}
      <div className="relative z-10 flex-1 flex items-center justify-center px-6 py-12 overflow-y-auto">
        <Reveal className="w-full max-w-md">
          <div className="flex items-center justify-between mb-8 lg:hidden">
            <AnimatedLogo className="h-8" />
          </div>

          <div key={`head-${panel ?? mode}`} className="mb-7 animate-slide-up">
            <h2 className="text-2xl font-semibold text-slate-900 dark:text-white mb-1">{heading.title}</h2>
            <p className="text-sm text-slate-500">{heading.sub}</p>
          </div>

          {panel === "forgot" && <ForgotPassword initialEmail={email} onBack={() => leavePanel()} />}
          {panel === "reset" && <NewPassword token={resetToken()} onDone={passwordChanged} onBack={() => leavePanel()} onAskAgain={() => { clearResetToken(); setPanel("forgot"); }} />}

          {!panel && (
          <>
          {/* Mode tabs with a sliding indicator */}
          <div className="relative grid grid-cols-3 bg-slate-100 dark:bg-slate-800/50 rounded-xl p-1 mb-7 border border-slate-200 dark:border-slate-700/40">
            <span
              className="absolute top-1 bottom-1 rounded-lg bg-teal-600 shadow-sm transition-transform duration-300 ease-out"
              style={{ left: "0.25rem", width: "calc((100% - 0.5rem) / 3)", transform: `translateX(${activeIndex * 100}%)` }}
            />
            {MODES.map((m) => (
              <button key={m.id} type="button" onClick={() => switchMode(m.id)}
                className={`relative z-10 py-2 rounded-lg text-xs font-medium transition-colors duration-200 ${mode === m.id ? "text-white" : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"}`}>
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-4">
            {notice && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800 dark:border-teal-500/30 dark:bg-teal-500/10 dark:text-teal-200">{notice}</p>}
            {mode === "enterprise" && verify ? (
            <div key="verify" className="flex flex-col gap-4 stagger">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                We sent a 6-digit code to <span className="font-medium text-slate-900 dark:text-white">{verify.sentTo}</span>. Enter it to confirm the address and create <span className="font-medium text-slate-900 dark:text-white">{company}</span>. Nothing is created until you do.
              </p>
              <InputField label="Verification code" value={verifyCode} onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, "").slice(0, 6))} onKeyDown={handleKeyDown}
                placeholder="123456" autoComplete="one-time-code" hint="The code expires in 15 minutes. Check spam if you don't see it." />
              {verifyNote && <p className="text-xs text-teal-700 dark:text-teal-300">{verifyNote}</p>}
              <div className="flex items-center justify-between text-xs">
                <button type="button" onClick={resendSignup} className="text-indigo-600 hover:text-indigo-500 dark:text-indigo-400">Send a new code</button>
                <button type="button" onClick={() => { setVerify(null); setVerifyCode(""); setApiError(null); setVerifyNote(null); }} className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300">Change details</button>
              </div>
            </div>
            ) : (
            <div key={`fields-${mode}`} className="flex flex-col gap-4 stagger">
              {mode === "enterprise" && (
                <>
                  <InputField label="Company name" value={company} onChange={(e) => setCompany(e.target.value)} onKeyDown={handleKeyDown} placeholder="Acme Corporation" autoComplete="organization" />
                  <div className="grid grid-cols-2 gap-3">
                    <InputField label="First name" value={firstName} onChange={(e) => setFirstName(e.target.value)} onKeyDown={handleKeyDown} placeholder="Jane" />
                    <InputField label="Last name" value={lastName} onChange={(e) => setLastName(e.target.value)} onKeyDown={handleKeyDown} placeholder="Doe" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-400">Plan</label>
                    <div className="grid grid-cols-[1fr_auto] gap-2">
                      <select value={plan} onChange={(e) => setPlan(e.target.value)}
                        className="w-full bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 rounded-lg px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30">
                        {PLANS.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.tagline}</option>)}
                      </select>
                      <div className="inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700/60" aria-label="Billing interval">
                        {[["month", "Monthly"], ["year", "Yearly"]].map(([v, l]) => (
                          <button key={v} type="button" onClick={() => setBillingInterval(v)} aria-pressed={billingInterval === v}
                            className={`rounded-md px-2.5 text-xs font-medium ${billingInterval === v ? "bg-teal-600 text-white" : "text-slate-500 dark:text-slate-400"}`}>{l}</button>
                        ))}
                      </div>
                    </div>
                    {PLANS.find((p) => p.id === plan)?.network && (
                      <div className="flex gap-3 text-xs text-slate-600 dark:text-slate-400">
                        {[["office", "Office network"], ["datacenter", "Datacenter network"]].map(([v, l]) => (
                          <label key={v} className="flex items-center gap-1.5"><input type="radio" name="networkProfile" checked={networkProfile === v} onChange={() => setNetworkProfile(v)} /> {l}</label>
                        ))}
                      </div>
                    )}
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">Free trial first — Paddle checkout won't charge you today. You can change plan later in Billing.</p>
                  </div>
                </>
              )}

              {mode === "employee" && (
                <InputField label="Enterprise code" value={enterpriseCode} onChange={(e) => setEnterpriseCode(e.target.value.toUpperCase())} onKeyDown={handleKeyDown} placeholder="ACME-9F3K" hint="Ask your enterprise admin for this code." />
              )}

              <InputField label="Work email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={handleKeyDown} placeholder="name@company.com" autoComplete="email" />

              {(mode === "signin" || mode === "employee") && (
                <InputField label="Employee ID" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} onKeyDown={handleKeyDown} placeholder="Your Employee ID"
                  hint={mode === "employee" ? "The ID your admin assigned you." : undefined} />
              )}

              <InputField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={handleKeyDown} placeholder="••••••••" autoComplete={mode === "signin" ? "current-password" : "new-password"} />

              {mode === "signin" && !mfaStep && (
                <button type="button" onClick={() => { setPanel("forgot"); setNotice(null); setApiError(null); }} className="-mt-1 self-start text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                  Forgot your password or employee ID?
                </button>
              )}

              {(mode === "enterprise" || mode === "employee") && (
                <label className="flex items-start gap-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  <input type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-teal-600" />
                  <span>
                    I agree to the <a href={siteUrl("/terms")} target="_blank" rel="noopener noreferrer" className={legalLink}>Terms of Service</a>, including{" "}
                    <a href={siteUrl("/terms#arbitration")} target="_blank" rel="noopener noreferrer" className={legalLink}>arbitration and the class action waiver</a>, and have read the{" "}
                    <a href={siteUrl("/privacy")} target="_blank" rel="noopener noreferrer" className={legalLink}>Privacy Policy</a>
                    {mode === "enterprise" ? ". I'm authorized to accept for my organization." : "."}
                  </span>
                </label>
              )}

              {mode === "signin" && mfaStep && (
                <>
                  <InputField
                    label={useRecovery ? "Recovery code" : "Two-factor code"}
                    value={mfaCode}
                    onChange={(e) => setMfaCode(useRecovery ? e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 14) : e.target.value.replace(/\D/g, "").slice(0, 6))}
                    onKeyDown={handleKeyDown}
                    placeholder={useRecovery ? "ABCD-EFGH-JKLM" : "123456"}
                    autoComplete={useRecovery ? "off" : "one-time-code"}
                    hint={useRecovery ? "One of the codes you saved when you turned two-factor on. Each works once." : "Enter the 6-digit code from your authenticator app."}
                  />
                  <button type="button" onClick={() => { setUseRecovery((v) => !v); setMfaCode(""); setApiError(null); }} className="-mt-1 self-start text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                    {useRecovery ? "Use your authenticator app" : "Don't have your phone? Use a recovery code"}
                  </button>
                  {useRecovery && <p className="text-xs text-slate-500">No codes left? Ask an administrator to reset your two-factor.</p>}
                </>
              )}
            </div>
            )}

            {apiError && (
              <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-sm text-red-600 dark:text-red-400 animate-shake">
                <AlertCircle size={15} className="shrink-0 mt-0.5" /><span>{apiError}</span>
              </div>
            )}

            <button type="button" onClick={handleSubmit} disabled={submitting}
              className="group relative mt-1 w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-teal-600 hover:bg-cyan-500 active:bg-cyan-700 text-white text-sm font-semibold transition duration-150 disabled:opacity-50 shadow-lg overflow-hidden">
              <span className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 -skew-x-12 bg-white/25 blur-md -translate-x-full transition-transform duration-700 ease-out group-hover:translate-x-[400%]" />
              {submitting ? <Loader2 size={16} className="animate-spin" /> : (
                <>
                  {mode === "signin" ? (mfaStep ? "Verify code" : "Sign in") : mode === "enterprise" ? (verify ? "Verify & continue to checkout" : "Create enterprise") : "Activate account"}
                  <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" />
                </>
              )}
            </button>

            {/* Enterprise Single Sign-On — resolves the org's IdP from the
                work email domain (or enterprise code), then hands off to it. */}
            {mode === "signin" && !mfaStep && (
              <div className="pt-1">
                <div className="flex items-center gap-3 py-1">
                  <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  <span className="text-[10px] uppercase tracking-widest text-slate-400 dark:text-slate-600">or</span>
                  <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                </div>
                <button
                  type="button"
                  onClick={startSso}
                  disabled={ssoBusy}
                  className="mt-1 w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition disabled:opacity-50"
                >
                  {ssoBusy ? <Loader2 size={15} className="animate-spin" /> : <Shield size={15} className="text-indigo-500" />}
                  {ssoBusy ? "Checking…" : "Sign in with SSO"}
                </button>
                {ssoNote && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{ssoNote}</p>}
              </div>
            )}

            <div className="mt-6 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-600">
              <KeyRound size={12} className="text-slate-400 dark:text-slate-500" />
              {mode === "signin" && <span>Every account signs in with email + password + employee ID.</span>}
              {mode === "enterprise" && <span>Already have an enterprise? <button onClick={() => switchMode("signin")} className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 font-medium">Sign in</button></span>}
              {mode === "employee" && <span>Don't have an ID yet? Ask your admin to add you.</span>}
            </div>
          </div>
          </>
          )}
        </Reveal>
      </div>
    </div>
  );
}
