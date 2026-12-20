/** Small icon button for a table row or a card. Always visible, so it works by touch and keyboard. */
export default function RowBtn({ icon: Icon, label, danger, ...props }) {
  return (
    <button type="button" {...props} title={label} aria-label={label}
      className={`inline-flex items-center justify-center rounded-lg p-1.5 text-slate-400 transition disabled:opacity-40 ${danger ? "hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20" : "hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"}`}>
      <Icon size={15} />
    </button>
  );
}
