import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody, DialogFooter } from "./dialog";

/**
 * The app's popup. Render it while it should be open. Escape, the close button
 * and a click outside all call onClose; pass dismissOnOutside={false} for a long
 * form that a stray click should not throw away.
 */
export default function Modal({ title, description, onClose, children, footer, dismissOnOutside = true }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        {...(description ? {} : { "aria-describedby": undefined })}
        onClick={(e) => e.stopPropagation()}
        onInteractOutside={(e) => { if (!dismissOnOutside) e.preventDefault(); }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <DialogBody>{children}</DialogBody>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}
