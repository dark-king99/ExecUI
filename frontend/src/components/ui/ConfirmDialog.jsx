/** Ask before something that can't be undone. `onConfirm` may return a promise. */
import { useState } from "react";
import Modal from "./Modal";

export default function ConfirmDialog({ title, children, confirmLabel = "Delete", onConfirm, onClose }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await onConfirm(); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} footer={
      <>
        <button type="button" onClick={onClose} className="text-sm px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition">Cancel</button>
        <button type="button" onClick={go} disabled={busy} className="text-sm px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white transition">{busy ? "Working…" : confirmLabel}</button>
      </>
    }>
      <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2">{children}</div>
    </Modal>
  );
}
