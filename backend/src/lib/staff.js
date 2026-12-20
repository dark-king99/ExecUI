/**
 * SUL TECH's own accounts: the platform operator role, plus the addresses in
 * STAFF_EMAILS. Being staff grants nothing. It only decides whose browser
 * sessions are recorded (frontend/src/lib/analytics.js).
 */
const emails = () => new Set(String(process.env.STAFF_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));

export const isStaff = (user) =>
  user?.role?.name === "system_admin" || emails().has(String(user?.email ?? "").toLowerCase());
