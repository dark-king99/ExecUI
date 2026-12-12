// `id` and the remaining props pass through, so a card can be the target of a
// deep link (scrolled to and highlighted) without every caller wrapping it in an
// extra div to hang an anchor off.
export function Card({ children, className = "", ...rest }) {
  return (
    <div {...rest} className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm ${className}`}>
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, icon: Icon, actions }) {
  return (
    <div className="flex items-start justify-between p-5 border-b border-slate-200 dark:border-slate-800">
      <div className="flex items-center gap-3">
        {Icon && (
          <div className="h-9 w-9 rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800 flex items-center justify-center">
            <Icon size={17} className="text-slate-500 dark:text-slate-400" />
          </div>
        )}
        <div>
          <h3 className="font-semibold text-slate-900 dark:text-white text-sm">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ children, className = "" }) {
  return <div className={`p-5 ${className}`}>{children}</div>;
}

// `color` is accepted for older callers and ignored: stat cards are neutral.
// eslint-disable-next-line no-unused-vars
export function Stat({ label, value, delta, icon: Icon, color }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-sm">
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</span>
        {Icon && (
          <div className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 dark:text-slate-500">
            <Icon size={16} />
          </div>
        )}
      </div>
      <div className="text-2xl font-bold text-slate-900 dark:text-white">{value}</div>
      {delta !== undefined && (
        <div className={`text-xs mt-1 font-medium ${delta >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
          {delta >= 0 ? "+" : ""}{delta}% vs last period
        </div>
      )}
    </div>
  );
}
