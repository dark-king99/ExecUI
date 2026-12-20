import prisma from "../../config/database.js";
import { shared } from "../../lib/cache.js";
import { summary as marketingSummary } from "../marketing/intelligence.service.js";
import { accessFor, DEPT_LABELS, SECTIONS } from "../access/access.policy.js";
import { INDUSTRIES, GENERAL } from "../crm/industries/registry.js";
import { entitlementsFor } from "../billing/plans.config.js";
import * as messaging from "../messaging/messaging.service.js";
import { sendEmail } from "../../lib/email.js";
import { notify } from "../notifications/notifications.service.js";
import { brandingFor, senderFor } from "../settings/settings.service.js";

// Nothing to measure is null ("—" on screen), never 0%: "0% uptime" reads as an outage.
const pct = (n, d) => (d > 0 ? Math.round((n / d) * 100) : null);
const money = (n) => Math.round(n || 0);

// Zero-filled section shapes — used whenever a metric query fails or a section
// isn't computed, so the dashboard degrades gracefully instead of erroring.
const DEFAULT_METRICS = {
  crm:       { openDeals: 0, pipelineValue: 0, wonValue: 0, clients: 0, winRate: null },
  marketing: { activeCampaigns: 0, audiences: 0, conversions: 0, revenue: 0, subscribed: 0, consentPct: null },
  network:   { devices: 0, devicesUp: 0, uptimePct: null, openAlerts: 0, criticalAlerts: 0 },
  services:  { revenue: 0, expenses: 0, netProfit: 0, margin: null, activeProjects: 0, openTasks: 0, completedTasks: 0, taskCompletion: null, sops: 0 },
};

function gaugeStatus(v) {
  if (v == null) return "No data";
  if (v >= 85) return "Excellent";
  if (v >= 70) return "Good";
  if (v >= 50) return "Fair";
  return "Needs attention";
}

// ── Per-section live metrics (tenant-scoped) ──────────────────────────────────
async function crmMetrics(tenantId) {
  const [open, openAgg, wonAgg, lost, clients] = await Promise.all([
    prisma.crmOpportunity.count({ where: { tenantId, status: "active" } }),
    prisma.crmOpportunity.aggregate({ where: { tenantId, status: "active" }, _sum: { value: true } }),
    prisma.crmOpportunity.aggregate({ where: { tenantId, status: "won" }, _sum: { value: true } }),
    prisma.crmOpportunity.count({ where: { tenantId, status: "lost" } }),
    // CRM accounts are contacts; Business Services no longer keeps its own clients.
    prisma.contact.count({ where: { tenantId } }),
  ]);
  const won = await prisma.crmOpportunity.count({ where: { tenantId, status: "won" } });
  return {
    openDeals: open,
    pipelineValue: money(openAgg._sum.value),
    wonValue: money(wonAgg._sum.value),
    clients,
    winRate: pct(won, won + lost),
  };
}

async function marketingMetrics(tenantId) {
  const [active, audiences, results, subscribed, contacts] = await Promise.all([
    prisma.marketingCampaign.count({ where: { tenantId, status: { in: ["active", "running", "live"] } } }),
    prisma.marketingAudience.count({ where: { tenantId } }),
    marketingSummary(tenantId),
    prisma.marketingConsent.count({ where: { tenantId, channel: "email", status: "subscribed" } }),
    prisma.contact.count({ where: { tenantId } }),
  ]);
  return { activeCampaigns: active, audiences, conversions: results.totalConversions, revenue: money(results.totalRevenue), subscribed, consentPct: pct(subscribed, contacts) };
}

async function networkMetrics(tenantId) {
  const [devices, up, openAlerts, critical] = await Promise.all([
    prisma.networkDevice.count({ where: { tenantId } }),
    prisma.networkDevice.count({ where: { tenantId, status: "up" } }),
    prisma.networkAlert.count({ where: { tenantId, status: { not: "resolved" } } }),
    prisma.networkAlert.count({ where: { tenantId, status: { not: "resolved" }, severity: "critical" } }),
  ]);
  return { devices, devicesUp: up, uptimePct: pct(up, devices), openAlerts, criticalAlerts: critical };
}

async function servicesMetrics(tenantId) {
  const [income, expense, projects, doneTasks, totalTasks, sops] = await Promise.all([
    prisma.bizTransaction.aggregate({ where: { tenantId, type: "income" }, _sum: { amount: true } }),
    prisma.bizTransaction.aggregate({ where: { tenantId, type: "expense" }, _sum: { amount: true } }),
    prisma.bizProject.count({ where: { tenantId, status: { in: ["in_progress", "planning", "review"] } } }),
    prisma.bizTask.count({ where: { tenantId, status: "done" } }),
    prisma.bizTask.count({ where: { tenantId } }),
    prisma.bizSOP.count({ where: { tenantId, status: "active" } }),
  ]);
  const revenue = money(income._sum.amount), expenses = money(expense._sum.amount);
  return {
    revenue, expenses, netProfit: revenue - expenses,
    margin: pct(revenue - expenses, revenue),
    activeProjects: projects,
    openTasks: totalTasks - doneTasks,
    completedTasks: doneTasks,
    taskCompletion: pct(doneTasks, totalTasks),
    sops,
  };
}

// ── Department dashboards (gauge + kpi band) ──────────────────────────────────
function buildKpis(deptKey, m) {
  // Every KPI carries a link so the dashboard card drills down into the
  // module view behind the number (the frontend hides links the user's
  // access doesn't cover).
  const k = (key, label, value, unit = "", link = null) => ({ key, label, value, unit, link });
  switch (deptKey) {
    case "sales":
      return [
        k("openDeals", "Open Deals", (m.crm?.openDeals ?? 0), "", "/crm/opportunities"),
        k("pipeline", "Pipeline Value", (m.crm?.pipelineValue ?? 0), "$", "/crm/opportunities"),
        k("clients", "Active Clients", (m.crm?.clients ?? 0), "", "/crm/accounts"),
        k("winRate", "Win Rate", (m.crm?.winRate ?? null), "%", "/crm/analytics"),
      ];
    case "marketing":
      return [
        k("campaigns", "Active Campaigns", (m.marketing?.activeCampaigns ?? 0), "", "/marketing/engagement"),
        k("audiences", "Segments", (m.marketing?.audiences ?? 0), "", "/marketing/datacloud/segments"),
        k("subscribed", "Agreed to Email", (m.marketing?.subscribed ?? 0), "", "/marketing/engagement/email"),
        k("conversions", "Sales from Marketing", (m.marketing?.conversions ?? 0), "", "/marketing/intelligence"),
      ];
    case "it":
      return [
        k("devices", "Managed Devices", (m.network?.devices ?? 0), "", "/network"),
        k("uptime", "Uptime", (m.network?.uptimePct ?? null), "%", "/network"),
        k("alerts", "Open Alerts", (m.network?.openAlerts ?? 0), "", "/network"),
        k("critical", "Critical", (m.network?.criticalAlerts ?? 0), "", "/network"),
      ];
    case "finance":
      return [
        k("revenue", "Revenue", (m.services?.revenue ?? 0), "$", "/services/financial"),
        k("expenses", "Expenses", (m.services?.expenses ?? 0), "$", "/services/financial"),
        k("profit", "Net Profit", (m.services?.netProfit ?? 0), "$", "/services/financial"),
        k("margin", "Margin", (m.services?.margin ?? null), "%", "/services/financial"),
      ];
    case "operations":
      return [
        k("projects", "Active Projects", (m.services?.activeProjects ?? 0), "", "/services/team"),
        k("openTasks", "Open Tasks", (m.services?.openTasks ?? 0), "", "/services/team"),
        k("uptime", "Network Uptime", (m.network?.uptimePct ?? null), "%", "/network"),
        k("sops", "Active SOPs", (m.services?.sops ?? 0), "", "/services/operation"),
      ];
    default: // executive
      return [
        k("won", "Sales Won", m.crm?.wonValue ?? 0, "$", "/crm/opportunities"),
        k("revenue", "Income Recorded", m.services?.revenue ?? 0, "$", "/services/financial"),
        k("openDeals", "Open Deals", m.crm?.openDeals ?? 0, "", "/crm/opportunities"),
        k("campaigns", "Active Campaigns", m.marketing?.activeCampaigns ?? 0, "", "/marketing/engagement"),
        k("uptime", "Network Uptime", m.network?.uptimePct ?? null, "%", "/network"),
        k("clients", "Active Clients", m.crm?.clients ?? 0, "", "/crm/accounts"),
        k("projects", "Active Projects", m.services?.activeProjects ?? 0, "", "/services/team"),
      ];
  }
}

function buildGauge(deptKey, m) {
  let value = null, label = "Department Efficiency";
  switch (deptKey) {
    case "sales":      value = (m.crm?.winRate ?? null);            label = "Sales Efficiency"; break;
    case "marketing":  value = m.marketing?.consentPct ?? null;    label = "Contacts Who Agreed to Email"; break;
    case "it":         value = (m.network?.uptimePct ?? null);       label = "Network Health"; break;
    case "finance":    value = (m.services?.margin ?? null);         label = "Financial Efficiency"; break;
    case "operations": value = (m.services?.taskCompletion ?? null); label = "Operational Efficiency"; break;
    default: {
      const parts = [m.crm?.winRate, m.network?.uptimePct, m.services?.taskCompletion, m.services?.margin].filter((x) => typeof x === "number");
      value = parts.length ? Math.round(parts.reduce((a, b) => a + b, 0) / parts.length) : null;
      label = "Enterprise Efficiency";
    }
  }
  return { value, label, status: gaugeStatus(value) };
}

// ── Cross-cutting panels ──────────────────────────────────────────────────────
async function recentActivity(tenantId) {
  const logs = await prisma.auditLog.findMany({
    where: { tenantId },
    include: { user: { select: { firstName: true, lastName: true } } },
    orderBy: { createdAt: "desc" },
    take: 6,
  });
  return logs.map((l) => ({
    id: l.id,
    user: l.user ? `${l.user.firstName} ${l.user.lastName}`.trim() : "System",
    action: l.action,
    detail: l.detail ?? l.resource ?? null,
    time: l.createdAt,
  }));
}

async function upcomingSchedule(tenantId) {
  const now = new Date();
  const [events, followUps] = await Promise.all([
    prisma.marketingScheduleEvent.findMany({ where: { tenantId, start_time: { gte: now } }, orderBy: { start_time: "asc" }, take: 5 }),
    prisma.crmFollowUp.findMany({ where: { tenantId, status: "scheduled", scheduled_date: { gte: now } }, orderBy: { scheduled_date: "asc" }, take: 5 }),
  ]);
  const merged = [
    ...events.map((e) => ({ id: e.id, title: e.title, type: e.event_type, when: e.start_time })),
    ...followUps.map((f) => ({ id: f.id, title: `${f.follow_up_type} · ${f.customer_name}`, type: f.follow_up_type, when: f.scheduled_date })),
  ].sort((a, b) => new Date(a.when) - new Date(b.when));
  return merged.slice(0, 5);
}

async function taskWorkflow(tenantId) {
  const [tasks, counts] = await Promise.all([
    prisma.bizTask.findMany({ where: { tenantId }, orderBy: { updatedAt: "desc" }, take: 6 }),
    prisma.bizTask.groupBy({ by: ["status"], where: { tenantId }, _count: { _all: true } }),
  ]);
  const byStatus = { todo: 0, in_progress: 0, review: 0, done: 0 };
  counts.forEach((c) => { byStatus[c.status] = c._count._all; });
  return {
    byStatus,
    items: tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, priority: t.priority, due: t.due_date })),
  };
}

async function deptMessages(tenantId, deptKey, privileged) {
  const where = privileged
    ? { tenantId }                                                           // execs/admins see all
    : { tenantId, OR: [{ toDept: null }, { toDept: deptKey }, { fromDept: deptKey }] };
  const rows = await prisma.deptMessage.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 8,
  });
  return rows.map((r) => ({
    id: r.id, authorName: r.authorName, fromDept: r.fromDept, toDept: r.toDept, body: r.body, time: r.createdAt,
  }));
}

// ── Public API ────────────────────────────────────────────────────────────────
export async function getDashboard(userId, tenantId) {
  const [user, tenant] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, include: { role: true } }),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { industry: true, plan: true, planSolutions: true } }),
  ]);
  const access = accessFor({ role: user?.role?.name, department: user?.department });

  // Each section/panel is resolved defensively: a single failing query yields
  // safe, zero-filled defaults so the dashboard NEVER 500s or blanks because
  // of one bad query. Every section is always a valid object (never null), so
  // downstream KPI/gauge builders can't trip over a missing section.
  const safe = (p, fallback) => p.catch((e) => { console.error("overview section failed:", e.message); return fallback; });

  const want = new Set(access.privileged ? SECTIONS : access.sections);
  const [crm, marketing, network, services] = await Promise.all([
    want.has("crm")       ? safe(shared("overview.crm", tenantId, null, () => crmMetrics(tenantId)), DEFAULT_METRICS.crm)            : Promise.resolve(DEFAULT_METRICS.crm),
    want.has("marketing") ? safe(shared("overview.marketing", tenantId, null, () => marketingMetrics(tenantId)), DEFAULT_METRICS.marketing): Promise.resolve(DEFAULT_METRICS.marketing),
    want.has("network")   ? safe(shared("overview.network", tenantId, null, () => networkMetrics(tenantId)), DEFAULT_METRICS.network)    : Promise.resolve(DEFAULT_METRICS.network),
    want.has("services")  ? safe(shared("overview.services", tenantId, null, () => servicesMetrics(tenantId)), DEFAULT_METRICS.services)  : Promise.resolve(DEFAULT_METRICS.services),
  ]);
  const m = { crm, marketing, network, services };

  const [activity, schedule, tasks, messages] = await Promise.all([
    safe(shared("overview.recentActivity", tenantId, null, () => recentActivity(tenantId)), []),
    safe(shared("overview.upcomingSchedule", tenantId, null, () => upcomingSchedule(tenantId)), []),
    safe(shared("overview.taskWorkflow", tenantId, null, () => taskWorkflow(tenantId)), { byStatus: { todo: 0, in_progress: 0, review: 0, done: 0 }, items: [] }),
    safe(shared("overview.messages", tenantId, [access.dept, access.privileged], () => deptMessages(tenantId, access.dept, access.privileged)), []),
  ]);

  return {
    identity: {
      name: `${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim() || user?.email,
      firstName: user?.firstName ?? null,
      email: user?.email ?? null,
      role: user?.role?.name ?? null,
      department: access.label,
      deptKey: access.dept,
      avatarUrl: user?.avatarUrl ?? null,
      employeeId: user?.employeeId ?? null,
    },
    access: { sections: access.sections, slices: access.slices, privileged: access.privileged, deptKey: access.dept, label: access.label },
    organization: {
      industry: tenant?.industry || GENERAL,
      industryName: INDUSTRIES[tenant?.industry]?.name || "General",
      industrySet: !!tenant?.industry && tenant.industry !== GENERAL,
      plan: tenant?.plan || null,
      planIncludesIndustry: entitlementsFor(tenant?.plan || "executive", tenant?.planSolutions || []).industry,
    },
    gauge: buildGauge(access.dept, m),
    kpis: buildKpis(access.dept, m),
    metrics: m,
    activity,
    schedule,
    tasks,
    messages,
  };
}

// Posting from the Executive Overview shares the messaging path so recipients
// get in-app notifications (the message stays in the app — never emailed).
export async function postMessage(userId, tenantId, { body, toDept }) {
  return messaging.sendDept(tenantId, userId, { body, toDept });
}

// Email the requester a snapshot of their own dashboard (Resend; recorded as
// "skipped" in the EmailLog when no key is configured). Cross-module workflow:
// Executive Overview KPIs → email.
export async function emailReport(userId, tenantId) {
  const [user, data] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { email: true, firstName: true } }),
    getDashboard(userId, tenantId),
  ]);
  const fmt = (kpi) =>
    kpi.value == null ? "—"
    : kpi.unit === "$" ? `$${Number(kpi.value ?? 0).toLocaleString()}`
    : kpi.unit === "%" ? `${kpi.value ?? 0}%`
    : String(kpi.value ?? 0);

  const rows = data.kpis.map((kpi) => `
    <tr>
      <td style="padding:8px 14px;border-bottom:1px solid #e2e8f0;color:#475569">${kpi.label}</td>
      <td style="padding:8px 14px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;color:#0f172a">${fmt(kpi)}</td>
    </tr>`).join("");

  const today = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  const brand = await brandingFor(tenantId);
  const result = await sendEmail({
    tenantId, userId, to: user.email, context: "overview:report",
    from: senderFor(brand),
    subject: `Your ${data.gauge.label} report — ${today}`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto">
      <h2 style="color:#0f172a">Executive Overview — ${today}</h2>
      <p style="color:#475569">Hi ${user.firstName ?? ""}, here's the current snapshot for your scope
        (${data.identity.department ?? "Enterprise"}).</p>
      <p style="font-size:15px;color:#334155"><b>${data.gauge.label}:</b> ${data.gauge.value ?? "—"} · ${String(data.gauge.status ?? "").toUpperCase()}</p>
      <table style="border-collapse:collapse;width:100%;background:#f8fafc;border-radius:8px">${rows}</table>
      <p style="color:#94a3b8;font-size:12px;margin-top:16px">Sent from your ${brand.productName} Executive Overview.</p>
    </div>`,
  });

  // Always deliver a real in-app copy to the requester's bell, so "email report"
  // is a genuine operation even when no mail provider is configured.
  const topKpis = data.kpis.slice(0, 3).map((k) => `${k.label}: ${fmt(k)}`).join(" · ");
  await notify({
    tenantId, userId, type: "system", actorName: brand.productName,
    title: `${data.gauge.label} report — ${today}`,
    body: `${data.gauge.label}: ${data.gauge.value ?? "—"}${topKpis ? " · " + topKpis : ""}`,
    link: "/overview",
  }).catch(() => {});

  return { emailed: !!result.sent, skipped: !!result.skipped, notified: true, to: user.email };
}

export const DEPARTMENTS = DEPT_LABELS;
