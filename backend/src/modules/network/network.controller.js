import * as svc from "./network.service.js";
import * as collectors from "./network.collectors.js";
import { syncMonitoring as runMonitoringSync } from "./network.monitoring.js";
import * as backups from "./network.backups.js";
import * as watch from "./network.watch.js";
import * as library from "./network.library.js";
import { sendError } from "../../lib/errors.js";
// Company-wide figures are worked out once and shared by everyone in the organization.
import { shared } from "../../lib/cache.js";

const tid = (req) => req.user.tenantId;

const handle = (fn) => async (req, res) => {
  try {
    res.json(await fn(req, res));
  } catch (err) {
    sendError(res, err);
  }
};

// Dashboard
export const getDashboardOverview = handle((req) => shared("network.getDashboardOverview", tid(req), null, () => svc.getDashboardOverview(tid(req))));
export const getDeviceUsage       = handle((req) => shared("network.getDeviceUsage", tid(req), null, () => svc.getDeviceUsage(tid(req))));
export const getStorageStats      = handle((req) => shared("network.getStorageStats", tid(req), null, () => svc.getStorageStats(tid(req))));

// Devices
export const listDevices   = handle((req) => svc.listDevices(tid(req), req.query));
export const getDevice     = handle((req) => svc.getDevice(tid(req), req.params.id));
export const createDevice  = handle((req) => svc.createDevice(tid(req), req.body));
export const updateDevice  = handle((req) => svc.updateDevice(tid(req), req.params.id, req.body));
export const deleteDevice  = handle((req) => svc.deleteDevice(tid(req), req.params.id));

// Alerts
export const listAlerts       = handle((req) => svc.listAlerts(tid(req), req.query));
export const createAlert      = handle((req) => svc.createAlert(tid(req), req.body));
export const acknowledgeAlert = handle((req) => svc.acknowledgeAlert(tid(req), req.params.id));
export const resolveAlert     = handle((req) => svc.resolveAlert(tid(req), req.params.id));

// Traffic
export const getTrafficOverview  = handle((req) => shared("network.getTrafficOverview", tid(req), null, () => svc.getTrafficOverview(tid(req))));
export const getTopTalkers       = handle((req) => svc.getTopTalkers(tid(req)));
export const getTrafficProtocols = handle((req) => svc.getTrafficProtocols(tid(req), req.query));
export const getTrafficConversations = handle((req) => svc.getTrafficConversations(tid(req), req.query));
export const getTrafficAnomalies = handle((req) => svc.getTrafficAnomalies(tid(req)));

// Topology
export const getTopologyRegions = handle((req) => svc.getTopologyRegions(tid(req)));
export const getTopologyNodes   = handle((req) => svc.getTopologyNodes(tid(req)));
export const getTopologyLinks   = handle((req) => svc.getTopologyLinks(tid(req)));

// Incidents
export const listIncidents       = handle((req) => svc.listIncidents(tid(req), req.query));
export const getIncident         = handle((req) => svc.getIncident(tid(req), req.params.id));
export const createIncident      = handle((req) => svc.createIncident(tid(req), req.body));
export const updateIncident      = handle((req) => svc.updateIncident(tid(req), req.params.id, req.body));
export const getIncidentTimeline = handle((req) => svc.getIncidentTimeline(tid(req), req.params.id));
export const resolveIncident     = handle((req) => svc.resolveIncident(tid(req), req.params.id));
export const escalateIncident    = handle((req) => svc.escalateIncident(tid(req), req.params.id));

// Service health

// Capacity
export const getCapacityLinks   = handle((req) => svc.getCapacityLinks(tid(req)));
export const getCapacitySummary = handle((req) => shared("network.getCapacitySummary", tid(req), null, () => svc.getCapacitySummary(tid(req))));

// Automation
export const listAutomationJobs      = handle((req) => svc.listAutomationJobs(tid(req), req.query));
export const listAutomationTemplates = handle((req) => svc.listAutomationTemplates(tid(req)));
export const runAutomationJob        = handle((req) => svc.runAutomationJob(tid(req), req.params.id));
export const createAutomationJob     = handle((req) => svc.createAutomationJob(tid(req), req.body));
export const deleteAutomationJob     = handle((req) => svc.deleteAutomationJob(tid(req), req.params.id));

// Changes
export const listChanges   = handle((req) => svc.listChanges(tid(req), req.query));
export const getChange     = handle((req) => svc.getChange(tid(req), req.params.id));
export const createChange  = handle((req) => svc.createChange(tid(req), req.body));
export const approveChange = handle((req) => svc.approveChange(tid(req), req.params.id));
export const rejectChange  = handle((req) => svc.rejectChange(tid(req), req.params.id));

// Backups
export const listBackups  = handle((req) => svc.listBackups(tid(req), req.query));
export const createBackup = handle((req) => svc.createBackup(tid(req), req.body));

// Docs

// Policies

// Settings
export const getNetworkSettings    = handle((req) => svc.getNetworkSettings(tid(req)));
export const updateNetworkSettings = handle((req) => svc.updateNetworkSettings(tid(req), req.body));
export const listSettingsProfiles  = handle((req) => svc.listSettingsProfiles(tid(req)));
export const getSettingsProfile    = handle((req) => svc.getSettingsProfile(tid(req), req.params.id));
export const updateSettingsProfile = handle((req) => svc.updateSettingsProfile(tid(req), req.params.id, req.body));

// Servers
export const listServers       = handle((req) => svc.listServers(tid(req), req.query));
export const getServer         = handle((req) => svc.getServer(tid(req), req.params.id));
export const createServer      = handle((req) => svc.createServer(tid(req), req.body));
export const updateServer      = handle((req) => svc.updateServer(tid(req), req.params.id, req.body));
export const deleteServer      = handle((req) => svc.deleteServer(tid(req), req.params.id));
export const restartServer     = handle((req) => svc.restartServer(tid(req), req.params.id));
export const syncServerMetrics = handle((req) => svc.syncServerMetrics(tid(req), req.params.id));
export const getServerMetrics  = handle((req) => shared("network.getServerMetrics", tid(req), null, () => svc.getServerMetrics(tid(req))));

// Monitor
export const getMonitorOverview = handle((req) => shared("network.getMonitorOverview", tid(req), null, () => svc.getMonitorOverview(tid(req))));
export const getMonitorMetrics  = handle((req) => shared("network.getMonitorMetrics", tid(req), null, () => svc.getMonitorMetrics(tid(req))));
export const getMonitorEvents   = handle((req) => svc.getMonitorEvents(tid(req)));

// User Restrictions
export const listRestrictions  = handle((req) => svc.listRestrictions(tid(req), req.query));
export const getRestriction    = handle((req) => svc.getRestriction(tid(req), req.params.id));
export const createRestriction = handle((req) => svc.createRestriction(tid(req), req.body));
export const updateRestriction = handle((req) => svc.updateRestriction(tid(req), req.params.id, req.body));
export const deleteRestriction = handle((req) => svc.deleteRestriction(tid(req), req.params.id));
export const toggleRestriction = handle((req) => svc.toggleRestriction(tid(req), req.params.id));

// Firewall
export const listFirewallRules  = handle((req) => svc.listFirewallRules(tid(req), req.query));
export const getFirewallRule    = handle((req) => svc.getFirewallRule(tid(req), req.params.id));
export const createFirewallRule = handle((req) => svc.createFirewallRule(tid(req), req.body));
export const updateFirewallRule = handle((req) => svc.updateFirewallRule(tid(req), req.params.id, req.body));
export const deleteFirewallRule = handle((req) => svc.deleteFirewallRule(tid(req), req.params.id));
export const toggleFirewallRule = handle((req) => svc.toggleFirewallRule(tid(req), req.params.id));
export const getFirewallZones   = handle((req) => svc.getFirewallZones(tid(req)));

// Global sync
export const syncAllNetwork = handle((req) => svc.syncAllNetwork(tid(req)));

// Topology map + collection
export const getTopologyMap  = handle((req) => shared("network.getTopologyMap", tid(req), null, () => svc.getTopologyMap(tid(req))));
export const listCollectors  = handle((req) => collectors.listCollectors(tid(req)));
export const createCollector = handle((req) => collectors.createCollector(tid(req), req.user.userId, req.body ?? {}));
export const revokeCollector = handle((req) => collectors.revokeCollector(tid(req), req.user.userId, req.params.id));
export const syncMonitoring  = handle((req) => runMonitoringSync(tid(req)));
export const listConfigVersions = handle((req) => backups.listVersions(tid(req), req.params.id));
export const getConfigVersion   = handle((req) => backups.getVersion(tid(req), req.params.id, req.user.userId));
export const diffConfigVersion  = handle((req) => backups.diffVersion(tid(req), req.params.id, req.user.userId));

// Watched services, the team's documents and the policy checks
export const listServices  = handle((req) => watch.listServices(tid(req)));
export const createService = handle((req) => watch.createService(tid(req), req.body));
export const updateService = handle((req) => watch.updateService(tid(req), req.params.id, req.body));
export const deleteService = handle((req) => watch.deleteService(tid(req), req.params.id));
export const listDocs      = handle((req) => library.listDocs(tid(req)));
export const createDoc     = handle((req) => library.createDoc(tid(req), req.user.id, req.body));
export const updateDoc     = handle((req) => library.updateDoc(tid(req), req.user.id, req.params.id, req.body));
export const deleteDoc     = handle((req) => library.deleteDoc(tid(req), req.params.id));
export const listPolicies  = handle((req) => library.listPolicies(tid(req)));
