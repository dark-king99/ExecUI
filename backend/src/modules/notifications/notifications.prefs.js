/**
 * What each person wants to hear about, and how.
 *
 * Every notification has a type; types are grouped into the categories a person
 * can switch on or off, separately for the bell in the app and for email. The
 * defaults are the bell on and email off, except approvals, where someone else
 * is waiting. Account and billing notices always reach the bell.
 */
import prisma from "../../config/database.js";

export const CATEGORIES = [
  { id: "approvals", label: "Approvals", detail: "Requests waiting for you, and decisions on yours", types: ["approval"], email: true },
  { id: "tasks", label: "Tasks and deals", detail: "Work assigned to you and changes to your deals", types: ["task"] },
  { id: "messages", label: "Messages", detail: "Direct and department messages", types: ["message", "dept_message", "email"] },
  { id: "support", label: "Support tickets", detail: "Tickets assigned to you, replies and overdue tickets", types: ["ticket"] },
  { id: "documents", label: "Contracts and signatures", detail: "Renewals, expiries and signed documents", types: ["contract", "signature"] },
  { id: "hr", label: "Leave, time and pay", detail: "Leave decisions, timesheets and payslips", types: ["leave", "timesheet", "payroll"] },
  { id: "system", label: "Account and billing", detail: "Plan, billing and automation notices", types: ["system"], locked: true },
];
const BY_TYPE = new Map(CATEGORIES.flatMap((c) => c.types.map((t) => [t, c])));
const categoryOf = (type) => BY_TYPE.get(type) ?? CATEGORIES.find((c) => c.id === "system");

const resolve = (category, choices) => {
  const own = choices?.[category.id] ?? {};
  return {
    inApp: category.locked ? true : own.inApp ?? true,
    email: own.email ?? !!category.email,
  };
};

export async function getPrefs(tenantId, userId) {
  const row = await prisma.notificationPref.findUnique({ where: { userId } });
  return {
    categories: CATEGORIES.map(({ id, label, detail, locked }) => ({
      id, label, detail, inAppLocked: !!locked, ...resolve(CATEGORIES.find((c) => c.id === id), row?.choices),
    })),
  };
}

export async function savePrefs(tenantId, userId, body = {}) {
  const row = await prisma.notificationPref.findUnique({ where: { userId } });
  const choices = { ...(row?.choices ?? {}) };
  for (const item of Array.isArray(body?.categories) ? body.categories : []) {
    const category = CATEGORIES.find((c) => c.id === item?.id);
    if (!category) continue;
    const now = resolve(category, choices);
    choices[category.id] = {
      inApp: typeof item.inApp === "boolean" ? item.inApp : now.inApp,
      email: typeof item.email === "boolean" ? item.email : now.email,
    };
  }
  await prisma.notificationPref.upsert({
    where: { userId }, create: { userId, tenantId, choices }, update: { choices },
  });
  return getPrefs(tenantId, userId);
}

/** Split recipients by where this notification should reach them. */
export async function routeFor(tenantId, userIds, type) {
  const category = categoryOf(type);
  const rows = await prisma.notificationPref.findMany({ where: { tenantId, userId: { in: userIds } }, select: { userId: true, choices: true } });
  const choices = new Map(rows.map((r) => [r.userId, r.choices]));
  const want = userIds.map((id) => ({ id, ...resolve(category, choices.get(id)) }));
  return { inApp: want.filter((w) => w.inApp).map((w) => w.id), email: want.filter((w) => w.email).map((w) => w.id) };
}
