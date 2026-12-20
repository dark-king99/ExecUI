import express from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import * as c from "./network.controller.js";
import { requirePermission } from "../../middleware/permission.middleware.js";
import connectivityRouter from "./connectivity/connectivity.routes.js";

const router = express.Router();
const auth = authenticate;
// Collectors, settings and the monitoring connection: admins, or a role granted this.
const manage = requirePermission("network.settings.manage");

// ── Connectivity + profile (small-office layer — routes below unchanged) ──────
router.use("/", connectivityRouter);

// ── Dashboard ─────────────────────────────────────────────────────────────────
router.get("/dashboard/overview",      auth, c.getDashboardOverview);
router.get("/dashboard/device-usage",  auth, c.getDeviceUsage);
router.get("/dashboard/storage",       auth, c.getStorageStats);

// ── Devices ───────────────────────────────────────────────────────────────────
router.get("/devices",       auth, c.listDevices);
router.post("/devices",      auth, c.createDevice);
router.get("/devices/:id",   auth, c.getDevice);
router.put("/devices/:id",   auth, c.updateDevice);
router.delete("/devices/:id", auth, c.deleteDevice);

// ── Alerts ────────────────────────────────────────────────────────────────────
router.get("/alerts",                   auth, c.listAlerts);
router.post("/alerts",                  auth, c.createAlert);
router.post("/alerts/:id/acknowledge",  auth, c.acknowledgeAlert);
router.post("/alerts/:id/resolve",      auth, c.resolveAlert);

// ── Traffic ───────────────────────────────────────────────────────────────────
router.get("/traffic/overview",    auth, c.getTrafficOverview);
router.get("/traffic/top-talkers", auth, c.getTopTalkers);
router.get("/traffic/protocols",   auth, c.getTrafficProtocols);
router.get("/traffic/conversations", auth, c.getTrafficConversations);
router.get("/traffic/anomalies",   auth, c.getTrafficAnomalies);

// ── Topology ──────────────────────────────────────────────────────────────────
router.get("/topology/regions", auth, c.getTopologyRegions);
router.get("/topology/nodes",   auth, c.getTopologyNodes);
router.get("/topology/links",   auth, c.getTopologyLinks);
router.get("/topology/map",     auth, c.getTopologyMap);

// ── Collection: on-site collectors + an existing monitoring tool ─────────────
router.get("/collectors",              auth, c.listCollectors);
router.post("/collectors",             auth, manage, c.createCollector);
router.post("/collectors/:id/revoke",  auth, manage, c.revokeCollector);
router.post("/monitoring/sync",        auth, manage, c.syncMonitoring);
// Configuration backups hold secrets: same permission as managing collection.
router.get("/devices/:id/configs",      auth, manage, c.listConfigVersions);
router.get("/configs/:id",              auth, manage, c.getConfigVersion);
router.get("/configs/:id/diff",         auth, manage, c.diffConfigVersion);

// ── Incidents ─────────────────────────────────────────────────────────────────
router.get("/incidents",                  auth, c.listIncidents);
router.post("/incidents",                 auth, c.createIncident);
router.get("/incidents/:id",              auth, c.getIncident);
router.put("/incidents/:id",              auth, c.updateIncident);
router.get("/incidents/:id/timeline",     auth, c.getIncidentTimeline);
router.post("/incidents/:id/resolve",     auth, c.resolveIncident);
router.post("/incidents/:id/escalate",    auth, c.escalateIncident);

// ── Service health ────────────────────────────────────────────────────────────
router.get("/service-health",        auth, c.listServices);
router.post("/service-health",       auth, manage, c.createService);
router.put("/service-health/:id",    auth, manage, c.updateService);
router.delete("/service-health/:id", auth, manage, c.deleteService);

// ── Capacity ──────────────────────────────────────────────────────────────────
router.get("/capacity/links",   auth, c.getCapacityLinks);
router.get("/capacity/summary", auth, c.getCapacitySummary);

// ── Automation ────────────────────────────────────────────────────────────────
router.get("/automation/jobs",           auth, c.listAutomationJobs);
router.get("/automation/templates",      auth, c.listAutomationTemplates);
router.post("/automation/jobs/:id/run",  auth, c.runAutomationJob);
router.post("/automation/jobs",          auth, c.createAutomationJob);
router.delete("/automation/jobs/:id",    auth, c.deleteAutomationJob);

// ── Changes ───────────────────────────────────────────────────────────────────
router.get("/changes",                  auth, c.listChanges);
router.post("/changes",                 auth, c.createChange);
router.get("/changes/:id",              auth, c.getChange);
router.post("/changes/:id/approve",     auth, c.approveChange);
router.post("/changes/:id/reject",      auth, c.rejectChange);

// ── Backups ───────────────────────────────────────────────────────────────────
router.get("/backups",   auth, c.listBackups);
router.post("/backups",  auth, c.createBackup);

// ── Docs ──────────────────────────────────────────────────────────────────────
router.get("/docs",      auth, c.listDocs);
router.post("/docs",        auth, c.createDoc);
router.put("/docs/:id",     auth, c.updateDoc);
router.delete("/docs/:id",  auth, c.deleteDoc);

// ── Policies ──────────────────────────────────────────────────────────────────
router.get("/policies",            auth, c.listPolicies);

// ── Settings ──────────────────────────────────────────────────────────────────
router.get("/settings/profiles",       auth, c.listSettingsProfiles);
router.get("/settings/profiles/:id",   auth, c.getSettingsProfile);
router.put("/settings/profiles/:id",   auth, manage, c.updateSettingsProfile);
router.get("/settings",                auth, c.getNetworkSettings);
router.put("/settings",                auth, manage, c.updateNetworkSettings);

// ── Servers ───────────────────────────────────────────────────────────────────
router.get("/servers",              auth, c.listServers);
router.post("/servers",             auth, c.createServer);
router.get("/servers/metrics",      auth, c.getServerMetrics);
router.get("/servers/:id",          auth, c.getServer);
router.put("/servers/:id",          auth, c.updateServer);
router.delete("/servers/:id",       auth, c.deleteServer);
router.post("/servers/:id/restart", auth, c.restartServer);
router.post("/servers/:id/sync",    auth, c.syncServerMetrics);

// ── Visual Monitor ────────────────────────────────────────────────────────────
router.get("/monitor/overview", auth, c.getMonitorOverview);
router.get("/monitor/metrics",  auth, c.getMonitorMetrics);
router.get("/monitor/events",   auth, c.getMonitorEvents);

// ── User Restrictions ─────────────────────────────────────────────────────────
router.get("/restrictions",              auth, c.listRestrictions);
router.post("/restrictions",             auth, c.createRestriction);
router.get("/restrictions/:id",          auth, c.getRestriction);
router.put("/restrictions/:id",          auth, c.updateRestriction);
router.delete("/restrictions/:id",       auth, c.deleteRestriction);
router.post("/restrictions/:id/toggle",  auth, c.toggleRestriction);

// ── Firewall ──────────────────────────────────────────────────────────────────
router.get("/firewall/zones",             auth, c.getFirewallZones);
router.get("/firewall/rules",             auth, c.listFirewallRules);
router.post("/firewall/rules",            auth, c.createFirewallRule);
router.get("/firewall/rules/:id",         auth, c.getFirewallRule);
router.put("/firewall/rules/:id",         auth, c.updateFirewallRule);
router.delete("/firewall/rules/:id",      auth, c.deleteFirewallRule);
router.post("/firewall/rules/:id/toggle", auth, c.toggleFirewallRule);

// ── Global Sync ───────────────────────────────────────────────────────────────
router.post("/sync", auth, c.syncAllNetwork);

export default router;
