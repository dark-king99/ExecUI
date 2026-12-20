import { useState } from "react";
import PageHeader from "../../components/ui/PageHeader";
import { Card, CardBody, CardHeader } from "../../components/ui/Card";
import StatusBadge from "../../components/ui/StatusBadge";
import { useToast } from "../../components/ui/Toast";
import { ShieldCheck, Smartphone, Globe, LogOut, Loader2, AlertCircle, Copy, Download } from "lucide-react";
import { useApi, useMutation } from "../../hooks/useApi";
import { account } from "../../services/api";

/** Shown once, right after they're made. */
function RecoveryCodes({ codes, onDone }) {
  const toast = useToast();
  const text = codes.join("\n");
  const download = () => {
    const url = URL.createObjectURL(new Blob([`ExecUI recovery codes\nEach works once, in place of your authenticator code.\n\n${text}\n`], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "execui-recovery-codes.txt" });
    a.click();
    URL.revokeObjectURL(url);
  };
  const small = "inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800";
  return (
    <div className="mt-4 space-y-3 rounded-xl border border-amber-300 p-4 dark:border-amber-700/60">
      <div>
        <p className="text-sm font-medium text-slate-900 dark:text-white">Save your recovery codes now</p>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">If you lose your phone, one of these signs you in instead. Each works once. They won&apos;t be shown again.</p>
      </div>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm text-slate-900 dark:text-slate-100">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={small} onClick={() => navigator.clipboard.writeText(text).then(() => toast({ message: "Copied", type: "success" }), () => toast({ message: "Couldn't copy. Download them instead.", type: "error" }))}><Copy size={13} /> Copy</button>
        <button type="button" className={small} onClick={download}><Download size={13} /> Download</button>
        <button type="button" onClick={onDone} className="ml-auto rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700">I&apos;ve saved them</button>
      </div>
    </div>
  );
}

export default function Security() {
  const toast = useToast();
  const [passwords, setPasswords] = useState({ current: "", next: "", confirm: "" });

  const { data: security, loading: secLoading, error: secError, refetch: refetchSec } = useApi(
    () => account.security.get(), [], {}
  );
  const { data: sessions, loading: sessionsLoading, error: sessionsError, refetch: refetchSessions } = useApi(
    () => account.security.sessions.list(), [], { pollingInterval: 60000 }
  );

  const mfaEnabled = security?.mfa?.enabled ?? false;

  const { mutate: changePassword, loading: changingPw } = useMutation(
    (data) => account.security.changePassword(data),
    {
      onSuccess: () => {
        toast({ message: "Password updated", type: "success" });
        setPasswords({ current: "", next: "", confirm: "" });
      },
      onError: (err) => toast({ message: err?.message ?? "Failed to update password", type: "error" }),
    }
  );

  // TOTP enrollment: enable → server issues a secret → user confirms a code
  // from their authenticator app → 2FA becomes active.
  const [enrollment, setEnrollment] = useState(null); // { secret, otpauthUri }
  const [mfaCode, setMfaCode] = useState("");
  const [codes, setCodes] = useState(null);       // new recovery codes, shown once
  const [renewing, setRenewing] = useState(false); // asking for a code before making new ones

  const { mutate: startEnroll, loading: startingEnroll } = useMutation(
    () => account.security.mfa.enable(),
    {
      onSuccess: (data) => setEnrollment({ secret: data.secret, otpauthUri: data.otpauthUri }),
      onError: (err) => toast({ message: err?.message ?? "Could not start 2FA setup", type: "error" }),
    }
  );

  const { mutate: verifyEnroll, loading: verifying } = useMutation(
    () => account.security.mfa.verify({ code: mfaCode }),
    {
      onSuccess: (r) => {
        toast({ message: "Two-factor authentication enabled", type: "success" });
        setCodes(r?.recoveryCodes ?? null);
        setEnrollment(null); setMfaCode(""); refetchSec();
      },
      onError: (err) => toast({ message: err?.message ?? "Invalid code", type: "error" }),
    }
  );

  const { mutate: disableMfa, loading: disablingMfa } = useMutation(
    () => account.security.mfa.disable(mfaCode),
    {
      onSuccess: () => { toast({ message: "2FA disabled", type: "warning" }); setTurningOff(false); setMfaCode(""); refetchSec(); },
      onError: (err) => toast({ message: err?.message ?? "Failed to disable 2FA", type: "error" }),
    }
  );

  const { mutate: renewCodes, loading: renewingCodes } = useMutation(
    () => account.security.mfa.recoveryCodes(mfaCode),
    {
      onSuccess: (r) => { setCodes(r.recoveryCodes); setRenewing(false); setMfaCode(""); refetchSec(); },
      onError: (err) => toast({ message: err?.message ?? "Couldn't make new codes", type: "error" }),
    }
  );

  // Turning it off needs a current code too.
  const [turningOff, setTurningOff] = useState(false);
  const togglingMfa = startingEnroll || disablingMfa;
  const toggleMfa = () => { setMfaCode(""); setRenewing(false); if (mfaEnabled) setTurningOff((v) => !v); else startEnroll(); };

  const { mutate: revokeSession } = useMutation(
    (id) => account.security.sessions.revoke(id),
    {
      onSuccess: () => { toast({ message: "Session revoked", type: "warning" }); refetchSessions(); },
      onError: (err) => toast({ message: err?.message ?? "Failed to revoke session", type: "error" }),
    }
  );

  const handlePasswordSubmit = () => {
    if (!passwords.current || !passwords.next) return;
    if (passwords.next !== passwords.confirm) {
      toast({ message: "Passwords do not match", type: "error" }); return;
    }
    changePassword({ currentPassword: passwords.current, newPassword: passwords.next });
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Security" subtitle="Manage authentication, sessions and device security" />

      <Card>
        <CardHeader title="Password" icon={ShieldCheck} />
        <CardBody className="space-y-4">
          {[
            { label: "Current Password", field: "current" },
            { label: "New Password",     field: "next" },
            { label: "Confirm New Password", field: "confirm" },
          ].map(({ label, field }) => (
            <div key={field}>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">{label}</label>
              <input
                type="password"
                value={passwords[field]}
                onChange={e => setPasswords(p => ({ ...p, [field]: e.target.value }))}
                placeholder="••••••••"
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          ))}
          <button
            onClick={handlePasswordSubmit}
            disabled={changingPw}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm px-4 py-2 rounded-lg transition"
          >
            {changingPw && <Loader2 size={14} className="animate-spin" />}
            Update Password
          </button>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Two-Factor Authentication" icon={Smartphone} />
        <CardBody>
          {secError && (
            <div className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400 mb-3">
              <AlertCircle size={15} /> {secError}
            </div>
          )}
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">Authenticator App</p>
              <p className="text-xs text-slate-500 mt-0.5">Use an authenticator app for 2FA codes</p>
            </div>
            <div className="flex items-center gap-3">
              {!secLoading && <StatusBadge label={mfaEnabled ? "Enabled" : "Disabled"} variant={mfaEnabled ? "success" : "neutral"} dot />}
              <button
                onClick={() => toggleMfa()}
                disabled={togglingMfa || secLoading}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-60 ${mfaEnabled ? "bg-indigo-600" : "bg-slate-300 dark:bg-slate-600"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${mfaEnabled ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </div>
          </div>

          {codes && <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />}

          {mfaEnabled && !codes && !turningOff && (
            <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">Recovery codes</p>
                  <p className={`mt-0.5 text-xs ${(security?.mfa?.recoveryCodesLeft ?? 0) < 3 ? "text-amber-700 dark:text-amber-400" : "text-slate-500"}`}>
                    {security?.mfa?.recoveryCodesLeft ? `${security.mfa.recoveryCodesLeft} left. Each signs you in once without your phone.` : "You have none. Without them, losing your phone means asking an administrator to let you in."}
                  </p>
                </div>
                {!renewing && <button type="button" onClick={() => { setMfaCode(""); setRenewing(true); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">Make new codes</button>}
              </div>
              {renewing && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input aria-label="Current authenticator code" value={mfaCode} onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="6-digit code" inputMode="numeric" autoComplete="one-time-code"
                    className="w-36 px-3 py-2 text-sm font-mono tracking-widest border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                  <button type="button" onClick={() => renewCodes().catch(() => {})} disabled={renewingCodes || mfaCode.length !== 6} className="rounded-lg bg-teal-600 px-4 py-2 text-sm text-white hover:bg-teal-700 disabled:opacity-60">Replace my codes</button>
                  <button type="button" onClick={() => setRenewing(false)} className="text-sm text-slate-500 hover:underline">Cancel</button>
                  <p className="w-full text-xs text-slate-500">Your old codes stop working.</p>
                </div>
              )}
            </div>
          )}

          {turningOff && mfaEnabled && (
            <div className="mt-4 space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
              <label htmlFor="mfa-off-code" className="block text-sm font-medium text-slate-900 dark:text-white">Enter the code from your authenticator app, or a recovery code, to turn this off</label>
              <div className="flex items-center gap-2">
                <input
                  id="mfa-off-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 14))}
                  placeholder="Code"
                  autoComplete="one-time-code"
                  className="w-36 px-3 py-2 text-sm font-mono tracking-widest border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  onClick={() => disableMfa()}
                  disabled={disablingMfa || ![6, 12].includes(mfaCode.replace(/-/g, "").length)}
                  className="rounded-lg bg-red-600 px-4 py-2 text-sm text-white transition hover:bg-red-700 disabled:opacity-60"
                >
                  Turn off
                </button>
                <button onClick={() => { setTurningOff(false); setMfaCode(""); }} className="text-sm text-slate-500 hover:underline">Cancel</button>
              </div>
            </div>
          )}

          {enrollment && !mfaEnabled && (
            <div className="mt-4 p-4 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-900/15 space-y-3">
              <p className="text-sm font-medium text-slate-900 dark:text-white">Finish setting up your authenticator</p>
              <ol className="text-xs text-slate-600 dark:text-slate-400 list-decimal ml-4 space-y-1">
                <li>Open Google Authenticator, Authy or 1Password and add a new account.</li>
                <li>Enter this setup key (or paste the otpauth link):</li>
              </ol>
              <div className="font-mono text-sm tracking-wider break-all bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-slate-900 dark:text-slate-100 select-all">
                {enrollment.secret}
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="6-digit code"
                  inputMode="numeric"
                  className="w-36 px-3 py-2 text-sm font-mono tracking-widest border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  onClick={() => verifyEnroll()}
                  disabled={verifying || mfaCode.length !== 6}
                  className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm px-4 py-2 rounded-lg transition"
                >
                  {verifying && <Loader2 size={14} className="animate-spin" />} Verify & enable
                </button>
                <button
                  onClick={() => { setEnrollment(null); setMfaCode(""); }}
                  className="text-sm text-slate-500 hover:underline"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {security?.sso !== undefined && (
            <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">SSO / SAML</p>
                <p className="text-xs text-slate-500 mt-0.5">Set by your administrator for the whole organization</p>
              </div>
              <StatusBadge label={security.ssoRequired ? "Required" : security.sso?.enabled ? "Available" : "Not set up"} variant={security.sso?.enabled ? "success" : "neutral"} dot />
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Active Sessions" icon={Globe} />
        <CardBody className="space-y-3">
          {sessionsError && (
            <div className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400">
              <AlertCircle size={15} /> {sessionsError}
            </div>
          )}

          {sessionsLoading && !sessions && (
            <div className="space-y-2 animate-pulse">
              {[1, 2, 3].map(i => <div key={i} className="h-14 bg-slate-100 dark:bg-slate-700 rounded-xl" />)}
            </div>
          )}

          {!sessionsLoading && !sessionsError && sessions?.length === 0 && (
            <p className="text-sm text-slate-500 text-center py-4">No active sessions found.</p>
          )}

          {sessions?.map((s, i) => (
            <div key={s.id ?? i} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-slate-900 dark:text-white">{s.device}</p>
                  {s.current && <StatusBadge label="Current" variant="success" dot />}
                </div>
                <p className="text-xs text-slate-400 mt-0.5">{s.location} · {s.lastActive}</p>
              </div>
              {!s.current && (
                <button
                  onClick={() => revokeSession(s.id)}
                  className="flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400 hover:underline"
                >
                  <LogOut size={13} /> Revoke
                </button>
              )}
            </div>
          ))}
        </CardBody>
      </Card>
    </div>
  );
}
