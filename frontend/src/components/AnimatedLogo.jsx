/**
 * The ExecUI wordmark. The name is historical: the logo no longer animates.
 * Set the size via `className` height (e.g. "h-8"); width follows the aspect.
 */
export default function AnimatedLogo({ src = "/execui-logo.png", alt = "ExecUI", className = "h-8" }) {
  return (
    <span className={`relative inline-block align-middle ${className}`}>
      <img src={src} alt={alt} draggable="false" className="block h-full w-auto select-none" />
    </span>
  );
}
