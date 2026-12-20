/**
 * Is this sign-in still good, right now?
 *
 * A signed token only proves who someone was when they signed in. Before each
 * request we also check that the account is still active and the session hasn't
 * been ended, and take the role and department from the database instead of the
 * token. Suspending someone, ending a session or changing a role therefore takes
 * effect on their next request, not when their token runs out.
 *
 * The answer is cached until the User, Role or UserSession tables change for
 * that organization, so it rarely costs a query.
 */
import prisma from "../config/database.js";
import { shared } from "./cache.js";
import { runUnscoped } from "./tenantContext.js";

/** Returns the token's claims with the current role and department, or null. */
export async function liveSession(claims) {
  const { userId, tenantId, sessionId } = claims ?? {};
  if (!userId || !tenantId) return null;
  const now = await runUnscoped(() => shared("live-session", tenantId, { userId, sessionId: sessionId ?? null }, async () => {
    const [user, session] = await Promise.all([
      prisma.user.findFirst({
        where: { id: userId, tenantId },
        select: { isActive: true, department: true, role: { select: { name: true } } },
      }),
      sessionId ? prisma.userSession.findFirst({ where: { id: sessionId, userId }, select: { isActive: true } }) : null,
    ]);
    if (!user?.isActive) return null;
    // Sign-in always names a session. A token without one predates that rule and
    // runs out within a day; the account check above still applies to it.
    if (sessionId && !session?.isActive) return null;
    return { role: user.role?.name ?? null, department: user.department ?? null };
  }));
  return now ? { ...claims, ...now } : null;
}
