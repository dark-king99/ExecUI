/** Getting back in: ask for the email, then choose the new password. */
import { useState } from "react";
import { AlertCircle, ArrowLeft, Loader2, MailCheck } from "lucide-react";
import { auth } from "../services/api";
import InputField from "./InputField";

const button = "mt-1 w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold transition disabled:opacity-50";

function Problem({ children }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-sm text-red-600 dark:text-red-400">
      <AlertCircle size={15} className="shrink-0 mt-0.5" /><span>{children}</span>
    </div>
  );
}
function Back({ onClick }) {
  return <button type="button" onClick={onClick} className="mt-2 inline-flex items-center gap-1.5 self-start text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"><ArrowLeft size={13} /> Back to sign in</button>;
}

export function ForgotPassword({ initialEmail = "", onBack }) {
  const [email, setEmail] = useState(initialEmail);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const send = async (e) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter your work email.");
    setBusy(true); setError(null);
    try { await auth.forgotPassword(email.trim()); setSent(true); }
    catch (err) { setError(err?.message ?? "We couldn't send that. Please try again."); }
    finally { setBusy(false); }
  };

  if (sent) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
          <MailCheck size={18} className="mt-0.5 shrink-0 text-teal-600 dark:text-teal-400" />
          <div className="space-y-2">
            <p>If <strong>{email.trim()}</strong> has an ExecUI account, an email is on its way with your employee ID and a link to choose a new password.</p>
            <p className="text-slate-500 dark:text-slate-400">The link works once and expires in 30 minutes. If nothing arrives, check spam, then ask your administrator which address you were added with.</p>
          </div>
        </div>
        <Back onClick={onBack} />
      </div>
    );
  }
  return (
    <form onSubmit={send} className="flex flex-col gap-4" noValidate>
      <InputField label="Work email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" autoComplete="email" />
      {error && <Problem>{error}</Problem>}
      <button type="submit" disabled={busy} className={button}>{busy ? <Loader2 size={16} className="animate-spin" /> : "Email me"}</button>
      <Back onClick={onBack} />
    </form>
  );
}

export function NewPassword({ token, onDone, onBack, onAskAgain }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [expired, setExpired] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== again) return setError("The two passwords don't match.");
    setBusy(true); setError(null);
    try { onDone(await auth.resetPassword(token, password)); }
    catch (err) { setError(err?.message ?? "That didn't work. Please try again."); setExpired(err?.status === 410); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-4" noValidate>
      <InputField label="New password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" hint="At least 8 characters." />
      <InputField label="New password again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />
      {error && <Problem>{error}</Problem>}
      {expired
        ? <button type="button" onClick={onAskAgain} className={button}>Send me a new link</button>
        : <button type="submit" disabled={busy} className={button}>{busy ? <Loader2 size={16} className="animate-spin" /> : "Change password"}</button>}
      <Back onClick={onBack} />
    </form>
  );
}
