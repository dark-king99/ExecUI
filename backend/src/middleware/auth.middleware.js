import jwt from "jsonwebtoken";
import { runWithTenant } from "../lib/tenantContext.js";
import { withAnalyticsContext } from "../lib/analytics.js";
import { liveSession } from "../lib/liveSession.js";

/**
 * Verify the bearer token, check the account and session are still good
 * (lib/liveSession.js), attach req.user, and enter the tenant context for
 * the rest of the request. Running the downstream chain inside
 * runWithTenant(...) means every DB query the request makes is automatically
 * scoped to the caller's tenant (see config/database.js) — cross-tenant access
 * is impossible even if a handler forgets to filter.
 */
export const authenticate = async (req, res, next) => {
  if (req.user) return next();
  let decoded;
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "No token provided" });
    }
    const token = authHeader.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "No token provided" });
    }

    decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (!decoded?.tenantId) {
      return res.status(401).json({ message: "Malformed token: no tenant" });
    }
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  let user;
  try {
    user = await liveSession(decoded);
  } catch (error) {
    return next(error); // the database is unreachable: not a reason to sign anyone out
  }
  if (!user) return res.status(401).json({ message: "Your session has ended. Please sign in again." });
  req.user = user;

  // Everything downstream inherits the tenant boundary.
  const sessionId = req.headers["x-posthog-session-id"];
  return withAnalyticsContext(
    { sessionId: Array.isArray(sessionId) ? sessionId[0] : sessionId },
    () => runWithTenant({ tenantId: user.tenantId, userId: user.userId, role: user.role }, () => next()),
  );
};
