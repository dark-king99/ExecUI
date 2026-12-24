import { Link } from "react-router-dom";
import { linkFor } from "../lib/domains";

/**
 * A real link to one of our own pages: search engines can follow it, and people
 * can open it in a new tab. Pages on the other domain get their full address.
 */
export default function PageLink({ to, children, ...rest }) {
  const href = linkFor(to);
  return href.startsWith("/")
    ? <Link to={href} {...rest}>{children}</Link>
    : <a href={href} {...rest}>{children}</a>;
}
