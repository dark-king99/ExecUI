/**
 * Arrival point on the workspace domain (app.executiveui.com) from the website.
 *
 * The site sends the browser here with a one-time code; this page trades it
 * for a session on this domain and continues — to checkout for a brand-new
 * enterprise, or into the workspace. The code is removed from the address bar
 * straight away and works once.
 */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { auth, setToken } from "../services/api";
import { ENTERPRISE_ONBOARDING_KEY } from "./EnterpriseOnboarding";
import { safeNext, siteUrl } from "../lib/domains";

// A code redeems once; React's development double-render must not try twice.
let started = false;

export default function HandoffLanding() {
  const [error, setError] = useState("");

  useEffect(() => {
    if (started) return;
    started = true;
    const q = new URLSearchParams(window.location.search);
    const code = q.get("code");
    const next = safeNext(q.get("next"), "/home");
    window.history.replaceState(null, "", "/auth/handoff"); // never leave the code in history
    if (!code) { setError("This sign-in link is incomplete."); return; }

    auth.redeemHandoff(code).then((res) => {
      setToken(res.token);
      if (next.startsWith("/onboarding")) {
        // A new enterprise continuing to checkout with the plan chosen at sign-up.
        sessionStorage.setItem(ENTERPRISE_ONBOARDING_KEY, JSON.stringify({
          token: res.token, user: res.user,
          enterpriseCode: res.enterpriseCode ?? res.user?.enterpriseCode, employeeId: res.user?.employeeId,
          selectedPlan: q.get("plan") || "starter",
          billingInterval: q.get("interval") === "year" ? "year" : "month",
          networkProfile: q.get("network") === "datacenter" ? "datacenter" : "office",
        }));
        window.location.replace(next);
        return;
      }
      // Stored before the reload so the workspace starts signed in.
      localStorage.setItem("user", JSON.stringify({ ...res.user, token: res.token }));
      window.location.replace(next);
    }).catch((e) => setError(e?.message || "This sign-in link has expired."));
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6 dark:bg-slate-950">
      <section className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {error ? (
          <>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-white">Couldn't sign you in</h1>
            <p className="mt-2 text-sm text-rose-600 dark:text-rose-400" role="alert">{error}</p>
            <div className="mt-5 flex justify-center gap-3 text-sm">
              <a href="/login" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">Sign in</a>
              <a href={siteUrl("/")} className="text-slate-500 hover:underline">Back to the website</a>
            </div>
          </>
        ) : (
          <>
            <Loader2 size={32} className="mx-auto animate-spin text-teal-600" />
            <p className="mt-3 text-sm text-slate-500" role="status">Opening your workspace…</p>
          </>
        )}
      </section>
    </main>
  );
}
