import { NavLink } from "react-router-dom";
import { Stat } from "../../../components/ui/Card";
import { SkeletonCard, SkeletonTable } from "../../../components/ui/Skeleton";
import { AlertCircle } from "lucide-react";
import { SOLUTIONS, getSolutionByPath, colorOf } from "../solutions.config";

const SOLUTIONS_BY_ID = Object.fromEntries(SOLUTIONS.map((s) => [s.id, s]));

/**
 * SolutionShell — the chrome every solution page renders inside.
 * Shows the solution identity, a tab strip for its sibling pages, and a
 * page header (title / subtitle / actions). Modelled on a Salesforce
 * Marketing app: one solution, many tabs.
 */
export function SolutionShell({ solutionId, title, subtitle, actions, children }) {
  const solution = SOLUTIONS_BY_ID[solutionId];
  if (!solution) return <div className="space-y-6">{children}</div>;
  const c = colorOf(solution.color);
  const Icon = solution.icon;

  return (
    <div className="space-y-6">
      {/* Solution identity + tab strip */}
      <div className="-mt-1">
        <div className="flex items-center gap-3 mb-3">
          <div className="h-9 w-9 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 flex items-center justify-center">
            <Icon size={17} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">{solution.name}</h2>
              <span className={`hidden sm:inline text-[10px] font-medium px-1.5 py-0.5 rounded ${c.chip}`}>Marketing</span>
            </div>
            <p className="text-xs text-slate-400 dark:text-slate-500 truncate">{solution.tagline}</p>
          </div>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800 -mx-1 px-1">
          {solution.pages.map((p) => {
            const PageIcon = p.icon;
            return (
              <NavLink
                key={p.id}
                to={p.path}
                end={p.path === solution.pages[0].path}
                className={({ isActive }) =>
                  `flex items-center gap-1.5 px-3 py-2 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition ${
                    isActive
                      ? `${c.text} border-current`
                      : "text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-800 dark:hover:text-slate-200"
                  }`
                }
              >
                <PageIcon size={14} />
                {p.label}
              </NavLink>
            );
          })}
        </div>
      </div>

      {/* Page header */}
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-4 sm:flex-nowrap">
          <div>
            {title && <h1 className="text-xl font-semibold text-slate-900 dark:text-white">{title}</h1>}
            {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}

      {children}
    </div>
  );
}

/** Grid of KPI stat cards. items: [{ label, value, delta?, icon?, color? }] */
export function MetricGrid({ items, cols = 4, loading }) {
  const colClass = { 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-4", 5: "md:grid-cols-5" }[cols] ?? "md:grid-cols-4";
  if (loading) {
    return <div className={`grid grid-cols-2 ${colClass} gap-4`}>{Array.from({ length: cols }).map((_, i) => <SkeletonCard key={i} />)}</div>;
  }
  return (
    <div className={`grid grid-cols-2 ${colClass} gap-4`}>
      {items.map((m) => <Stat key={m.label} label={m.label} value={m.value} delta={m.delta} icon={m.icon} color={m.color} />)}
    </div>
  );
}

/** Generic section card with header. */
export function Section({ title, subtitle, icon: Icon, actions, children, className = "", pad = true }) {
  return (
    <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm ${className}`}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            {Icon && <Icon size={16} className="text-slate-400 shrink-0" />}
            <div className="min-w-0">
              {title && <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">{title}</h3>}
              {subtitle && <p className="text-xs text-slate-400 dark:text-slate-500 truncate">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      <div className={pad ? "p-5" : ""}>{children}</div>
    </div>
  );
}

/** Horizontal bar list. items: [{ label, value, sub?, max? }] */
export function BarList({ items, color = "violet", format = (v) => v }) {
  if (!items.length) return <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">Nothing recorded yet.</p>;
  const max = Math.max(...items.map((i) => i.max ?? i.value ?? 0), 1);
  const c = colorOf(color);
  return (
    <div className="space-y-3">
      {items.map((it) => (
        <div key={it.label}>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-slate-600 dark:text-slate-300 font-medium truncate">{it.label}</span>
            <span className="text-slate-500 dark:text-slate-400 shrink-0 ml-2">{format(it.value)}{it.sub && <span className="text-slate-400 ml-1.5">{it.sub}</span>}</span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div className={`h-full rounded-full ${c.bg}`} style={{ width: `${it.value > 0 ? Math.max(2, (it.value / max) * 100) : 0}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ErrorNote({ error }) {
  if (!error) return null;
  return (
    <div className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
      <AlertCircle size={15} /> {error}
    </div>
  );
}

export function Loading({ table = false, rows = 6 }) {
  if (table) return <div className="p-1"><SkeletonTable rows={rows} /></div>;
  return <div className="grid grid-cols-1 md:grid-cols-3 gap-4">{Array.from({ length: rows }).map((_, i) => <SkeletonCard key={i} />)}</div>;
}

/** One line for "nothing here", with what to do about it. */
export function Empty({ children }) {
  return <p className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">{children}</p>;
}

/** Filter buttons with counts. items: [{ id, label, count? }] */
export function Filters({ items, value, onChange }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {items.map((f) => (
        <button key={f.id} type="button" aria-pressed={value === f.id} onClick={() => onChange(f.id)}
          className={`text-sm px-3 py-1.5 rounded-lg transition ${value === f.id ? "bg-indigo-600 text-white" : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"}`}>
          {f.label} {f.count != null && <span className="opacity-60">{f.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** A plain table. columns: [label]; rows are <tr> children. */
export function Table({ columns, children }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-100 dark:border-slate-800">
            {columns.map((h, i) => <th key={h || i} scope="col" className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h || <span className="sr-only">Actions</span>}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{children}</tbody>
      </table>
    </div>
  );
}
export const rowCls = "hover:bg-slate-50 dark:hover:bg-slate-800/40 transition";
export const cell = "px-5 py-3 text-slate-700 dark:text-slate-300";

/** Small inline pill for taxonomy/labels. */
export function Pill({ children, color = "slate" }) {
  const map = {
    slate: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
    violet: "bg-violet-50 text-violet-600 dark:bg-violet-900/30 dark:text-violet-400",
    sky: "bg-sky-50 text-sky-600 dark:bg-sky-900/30 dark:text-sky-400",
    emerald: "bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400",
    amber: "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
    rose: "bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400",
  };
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${map[color] ?? map.slate}`}>{children}</span>;
}

export { default as Modal } from "../../../components/ui/Modal";
export { default as RowBtn } from "../../../components/ui/RowBtn";

const fieldCls = "w-full text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40";

export function Field({ label, children }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">{label}</span>
      {children}
    </label>
  );
}
export function TextArea(props) { return <textarea rows={4} {...props} className={`${fieldCls} resize-y`} />; }
export function TextInput(props) { return <input {...props} className={fieldCls} />; }
export function SelectInput({ children, ...props }) { return <select {...props} className={fieldCls}>{children}</select>; }

export function PrimaryBtn({ children, color = "violet", ...props }) {
  const c = colorOf(color);
  return <button {...props} className={`text-sm px-4 py-2 rounded-lg ${c.bg} hover:opacity-90 disabled:opacity-60 text-white transition flex items-center gap-1.5`}>{children}</button>;
}
export function GhostBtn({ children, ...props }) {
  return <button {...props} className="text-sm px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition flex items-center gap-1.5">{children}</button>;
}

export const fmtMoney = (v) => {
  if (v == null || isNaN(v)) return "—";
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (Math.abs(v) >= 1_000) return `$${(v / 1_000).toFixed(Math.abs(v) < 10_000 ? 1 : 0)}k`; // $1.5k, not $2k
  return `$${Math.round(v)}`;
};
export const fmtNum = (v) => (v == null || isNaN(v) ? "—" : Number(v).toLocaleString());

export { getSolutionByPath };
