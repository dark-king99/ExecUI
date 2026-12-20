import { useState } from "react";
import { Bell, AlertCircle } from "lucide-react";
import PageHeader from "../../components/ui/PageHeader";
import { Card, CardBody, CardHeader } from "../../components/ui/Card";
import useAction from "../../hooks/useAction";
import { useApi } from "../../hooks/useApi";
import { account } from "../../services/api";

function Toggle({ on, disabled, label, onChange }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onChange}
      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${on ? "bg-teal-600" : "bg-slate-300 dark:bg-slate-600"}`}>
      <span className="inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform" style={{ transform: on ? "translateX(18px)" : "translateX(3px)" }} />
    </button>
  );
}

export default function Notifications() {
  const { run } = useAction();
  const { data, loading, error, setData } = useApi(() => account.notifications.preferences(), []);
  const [saving, setSaving] = useState(null);
  const categories = data?.categories ?? [];

  // Each switch saves as it's flipped, and flips back if that fails.
  const flip = async (c, channel) => {
    const before = data;
    const next = { categories: categories.map((x) => (x.id === c.id ? { ...x, [channel]: !x[channel] } : x)) };
    setData(next); setSaving(`${c.id}:${channel}`);
    const saved = await run(() => account.notifications.updatePreferences(next), "Saved");
    setData(saved?.categories ? saved : saved ? next : before);
    setSaving(null);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Notifications" subtitle="Choose what reaches you in the app and what is also emailed to you" />
      {error && (
        <div className="flex items-center gap-3 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-400 text-sm"><AlertCircle size={16} /> {error}</div>
      )}
      <Card>
        <CardHeader title="What you hear about" subtitle="Changes are saved straight away" icon={Bell} />
        <CardBody>
          {loading && !data ? (
            <div className="space-y-3 animate-pulse">{[1, 2, 3, 4].map((i) => <div key={i} className="h-12 bg-slate-100 dark:bg-slate-800 rounded" />)}</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="pb-3">About</th><th className="w-24 pb-3 text-center">In the app</th><th className="w-24 pb-3 text-center">Email</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {categories.map((c) => (
                  <tr key={c.id}>
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-900 dark:text-white">{c.label}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{c.detail}{c.inAppLocked && " Always shown in the app."}</div>
                    </td>
                    <td className="py-3 text-center"><Toggle label={`${c.label} in the app`} on={c.inApp} disabled={c.inAppLocked || !!saving} onChange={() => flip(c, "inApp")} /></td>
                    <td className="py-3 text-center"><Toggle label={`${c.label} by email`} on={c.email} disabled={!!saving} onChange={() => flip(c, "email")} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
