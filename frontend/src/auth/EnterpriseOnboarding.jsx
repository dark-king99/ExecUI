import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { account, setToken } from "../services/api";

export const ENTERPRISE_ONBOARDING_KEY = "execui-enterprise-onboarding";

function readOnboarding() {
  try {
    const value = JSON.parse(sessionStorage.getItem(ENTERPRISE_ONBOARDING_KEY) || "null");
    return value?.token && value?.user ? value : null;
  } catch {
    return null;
  }
}

export default function EnterpriseOnboarding() {
  const navigate = useNavigate();
  const [onboarding] = useState(readOnboarding);
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!onboarding) {
      navigate("/signup", { replace: true });
      return;
    }
    setToken(onboarding.token);
    let cancelled = false;
    account.billing.plans()
      .then((data) => { if (!cancelled) setCatalog(data); })
      .catch((loadError) => { if (!cancelled) setError(loadError.message || "Could not load plans."); });
    return () => { cancelled = true; };
  }, [navigate, onboarding]);

  const choosePlan = (planId, interval, networkProfile) => {
    const query = new URLSearchParams({ plan: planId, interval, ...(networkProfile ? { network: networkProfile } : {}) });
    navigate(`/checkout?${query.toString()}`, { replace: true });
  };

  if (!onboarding) return null;

  const plans = catalog?.plans ?? [];
  const dodoConfigured = catalog?.provider?.id === "dodo" && catalog?.provider?.configured;

  return (
    <main className="min-h-screen bg-slate-950 px-5 py-10 text-white">
      <section className="mx-auto max-w-6xl">
        <p className="text-sm text-cyan-400">Your enterprise workspace is ready</p>
        <h1 className="mt-2 text-3xl font-bold">Choose an ExecUI subscription</h1>
        <p className="mt-2 max-w-2xl text-slate-300">Dodo Payments securely processes the selected plan. ExecUI keeps the customer and billing experience in its own application.</p>
        {error && <p className="mt-5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-200" role="alert">{error}</p>}
        {!dodoConfigured && <p className="mt-5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-200">Dodo billing is not configured. The workspace remains protected until a valid test or live provider configuration is active.</p>}
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => (
            <article key={plan.id} className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
              <h2 className="font-semibold">{plan.name}</h2>
              <p className="mt-2 text-sm text-slate-400">{plan.description}</p>
              <div className="mt-5 flex gap-2">
                {["month", "year"].map((interval) => (
                  <button
                    key={interval}
                    type="button"
                    disabled={!dodoConfigured}
                    onClick={() => choosePlan(
                      plan.id.startsWith("executive") ? "executive" : plan.id,
                      interval,
                      plan.id === "executive_big_office" ? "datacenter" : plan.id === "executive_office" ? "office" : undefined,
                    )}
                    className="flex-1 rounded-lg border border-cyan-400/30 px-3 py-2 text-sm font-medium hover:bg-cyan-400/10 disabled:opacity-40"
                  >
                    {interval === "month" ? "Monthly" : "Yearly"} · {plan.prices[interval].formatted}
                  </button>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
