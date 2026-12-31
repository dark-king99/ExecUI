import { useEffect, useMemo, useState } from "react";
import { account } from "../../services/api";

const EMPTY_ADDRESS = {
  country: "",
  city: "",
  state: "",
  street: "",
  zipcode: "",
};

export default function Checkout() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const requestedPlan = params.get("plan") || "starter";
  const requestedInterval = params.get("interval") === "year" ? "year" : "month";
  const requestedNetworkProfile = params.get("network") === "datacenter" ? "datacenter" : "office";

  const [plans, setPlans] = useState([]);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [customerInfo, setCustomerInfo] = useState({ email: "", name: "", phone: "" });
  const [billingAddress, setBillingAddress] = useState(EMPTY_ADDRESS);

  useEffect(() => {
    let cancelled = false;
    Promise.all([account.billing.plans(), account.profile.get()])
      .then(([catalog, profileData]) => {
        if (cancelled) return;
        setPlans(catalog.plans ?? []);
        setProfile(profileData);
        setCustomerInfo({
          email: profileData.email ?? "",
          name: [profileData.firstName, profileData.lastName].filter(Boolean).join(" ") || "",
          phone: profileData.phone ?? "",
        });
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message || "Unable to load checkout.");
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const plan = plans.find((item) => {
    if (item.id === "executive_office" && requestedPlan === "executive") return requestedNetworkProfile === "office";
    if (item.id === "executive_big_office" && requestedPlan === "executive") return requestedNetworkProfile === "datacenter";
    return item.id === requestedPlan;
  }) ?? null;
  const price = plan?.prices?.[requestedInterval];

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (!plan || !price) return setError("The selected plan is unavailable.");
    if (!customerInfo.email || !customerInfo.name) return setError("Enter the business customer name and email.");
    if (!billingAddress.country || !billingAddress.city || !billingAddress.street || !billingAddress.zipcode) {
      return setError("Complete the billing address.");
    }

    setSubmitting(true);
    try {
      const response = await account.billing.select({
        plan: requestedPlan,
        networkProfile: requestedNetworkProfile,
        billingInterval: requestedInterval,
        customerInfo,
        billingAddress,
      });
      if (!response.checkoutUrl) throw new Error("Dodo did not return a checkout session.");
      sessionStorage.setItem("execui-dodo-checkout", JSON.stringify({
        plan: requestedPlan,
        interval: requestedInterval,
        sessionId: response.sessionId,
      }));
      window.location.assign(response.checkoutUrl);
    } catch (submitError) {
      setError(submitError.message || "Unable to start checkout.");
      setSubmitting(false);
    }
  };

  if (loading) {
    return <main className="min-h-screen flex items-center justify-center"><p>Loading secure checkout…</p></main>;
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900 dark:bg-slate-950 dark:text-white">
      <form onSubmit={submit} className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[1.4fr_.8fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-2xl font-bold">Complete subscription checkout</h1>
          <p className="mt-1 text-sm text-slate-500">Payment is secured by Dodo Payments. ExecUI manages your subscription and billing.</p>

          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium sm:col-span-2">Business customer name
              <input className="mt-1 w-full rounded-lg border px-3 py-2" value={customerInfo.name} onChange={(e) => setCustomerInfo({ ...customerInfo, name: e.target.value })} required />
            </label>
            <label className="text-sm font-medium">Business email
              <input type="email" className="mt-1 w-full rounded-lg border px-3 py-2" value={customerInfo.email} onChange={(e) => setCustomerInfo({ ...customerInfo, email: e.target.value })} required />
            </label>
            <label className="text-sm font-medium">Phone number
              <input type="tel" className="mt-1 w-full rounded-lg border px-3 py-2" value={customerInfo.phone} onChange={(e) => setCustomerInfo({ ...customerInfo, phone: e.target.value })} />
            </label>
            <label className="text-sm font-medium">Country
              <input className="mt-1 w-full rounded-lg border px-3 py-2 uppercase" maxLength={2} placeholder="US" value={billingAddress.country} onChange={(e) => setBillingAddress({ ...billingAddress, country: e.target.value.toUpperCase() })} required />
            </label>
            <label className="text-sm font-medium">City
              <input className="mt-1 w-full rounded-lg border px-3 py-2" value={billingAddress.city} onChange={(e) => setBillingAddress({ ...billingAddress, city: e.target.value })} required />
            </label>
            <label className="text-sm font-medium">State / province
              <input className="mt-1 w-full rounded-lg border px-3 py-2" value={billingAddress.state} onChange={(e) => setBillingAddress({ ...billingAddress, state: e.target.value })} />
            </label>
            <label className="text-sm font-medium">Postal code
              <input className="mt-1 w-full rounded-lg border px-3 py-2" value={billingAddress.zipcode} onChange={(e) => setBillingAddress({ ...billingAddress, zipcode: e.target.value })} required />
            </label>
            <label className="text-sm font-medium sm:col-span-2">Street address
              <input className="mt-1 w-full rounded-lg border px-3 py-2" value={billingAddress.street} onChange={(e) => setBillingAddress({ ...billingAddress, street: e.target.value })} required />
            </label>
          </div>
          {error && <p className="mt-5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">{error}</p>}
          <button type="submit" disabled={submitting || !plan} className="mt-6 w-full rounded-lg bg-cyan-800 px-4 py-3 font-semibold text-white disabled:opacity-50">
            {submitting ? "Creating secure checkout…" : "Continue to Dodo secure payment"}
          </button>
        </section>

        <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Order summary</p>
          <h2 className="mt-3 text-xl font-bold">{plan?.name ?? "Plan unavailable"}</h2>
          {plan?.description && <p className="mt-2 text-sm text-slate-500">{plan.description}</p>}
          <div className="mt-6 flex items-end justify-between border-t pt-5">
            <span>{requestedInterval === "year" ? "Annual billing" : "Monthly billing"}</span>
            <strong className="text-2xl">{price?.formatted ?? "Unavailable"}</strong>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Currency: USD · Billing: {requestedInterval === "year" ? "every 12 months" : "every month"}
          </p>
          {profile?.tenant?.name && <p className="mt-5 text-xs text-slate-500">Organization: {profile.tenant.name}</p>}
          <div className="mt-5 space-y-2 text-xs text-slate-500">
            <a className="block underline" href="/terms">Terms &amp; Conditions</a>
            <a className="block underline" href="/privacy">Privacy Policy</a>
            <a className="block underline" href="/refund-policy">Refund Policy</a>
          </div>
        </aside>
      </form>
    </main>
  );
}
