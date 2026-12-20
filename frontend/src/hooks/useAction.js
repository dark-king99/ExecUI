/**
 * useAction — run a write from a button: busy while it runs, a message either
 * way. Resolves to the result, or null when it failed (already reported).
 *
 *   const { run, busy } = useAction();
 *   if (await run(() => crm.deals.delete(id), "Deal deleted")) onClose();
 */
import { useCallback, useState } from "react";
import { useToast } from "../components/ui/Toast";

export default function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn, done) => {
    setBusy(true);
    try {
      const result = await fn();
      const message = typeof done === "function" ? done(result) : done;
      if (message) toast({ message, type: "success" });
      return result ?? true;
    } catch (e) {
      toast({ message: e?.message ?? "That didn't work. Please try again.", type: "error" });
      return null;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { run, busy };
}
