/**
 * Background for the sign-in and public pages: one flat, quiet tone that
 * follows the theme. It used to be an animated scene; a plain surface reads as
 * more trustworthy on a login screen and costs nothing to render.
 *
 * Props are kept for existing callers (`showModules`, `theme` are ignored).
 */
// eslint-disable-next-line no-unused-vars
export default function ExecUIBackground({ theme, showModules, className = "", style }) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute inset-0 bg-slate-50 dark:bg-slate-950 ${className}`}
      style={style}
    />
  );
}
