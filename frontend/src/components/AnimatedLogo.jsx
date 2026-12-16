/**
 * The ExecUI wordmark, with lighter colours in dark mode. The name is
 * historical: the logo no longer animates.
 * Set the size via `className` height (e.g. "h-8"); width follows the aspect.
 */
export default function AnimatedLogo({ alt = "ExecUI", className = "h-8" }) {
  return (
    <span className={`relative inline-block align-middle ${className}`}>
      <img src="/execui-logo.png" alt={alt} draggable="false" className="block h-full w-auto select-none dark:hidden" />
      <img src="/execui-logo-dark.png" alt={alt} draggable="false" className="hidden h-full w-auto select-none dark:block" />
    </span>
  );
}
