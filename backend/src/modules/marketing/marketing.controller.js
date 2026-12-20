import * as svc  from "./marketing.service.js";
import * as dash from "./marketing.dashboard.service.js";
import { sendError } from "../../lib/errors.js";
// Company-wide figures are worked out once and shared by everyone in the organization.
import { shared } from "../../lib/cache.js";

const tid = (req) => req.user.tenantId;
const uid = (req) => req.user.userId;

const handle = (fn) => async (req, res) => {
  try {
    res.json(await fn(req, res));
  } catch (err) {
    sendError(res, err);
  }
};

// ── Dashboard ─────────────────────────────────────────────────────────────────
export const getDashboardProfile  = handle((req) => dash.getDashboardProfile(uid(req), tid(req)));
export const getDashboardOverview = handle((req) => dash.getDashboardOverview(tid(req)));
export const getDashboardServiceStats = handle((req) => dash.getServiceStats(tid(req)));

// Todos
export const listDashboardTodos  = handle((req) => dash.listTodos(uid(req), tid(req)));
export const createDashboardTodo = handle((req) => dash.createTodo(uid(req), tid(req), req.body));
export const updateDashboardTodo = handle((req) => dash.updateTodo(req.params.id, tid(req), req.body));
export const deleteDashboardTodo = handle(async (req, res) => {
  await dash.deleteTodo(req.params.id, tid(req));
  res.status(204).end();
});

// Schedule
export const listDashboardSchedule      = handle((req) => dash.listScheduleEvents(uid(req), tid(req)));
export const createDashboardScheduleEvent = handle((req) => dash.createScheduleEvent(uid(req), tid(req), req.body));
export const deleteDashboardScheduleEvent = handle(async (req, res) => {
  await dash.deleteScheduleEvent(req.params.id, uid(req), tid(req));
  res.status(204).end();
});

// Activities
export const listDashboardActivities = handle((req) => dash.listActivities(uid(req), tid(req)));
export const logDashboardActivity    = handle((req) => dash.logActivity(uid(req), tid(req), req.body));

const own = (name) => handle((req) => shared(`marketing.${name}`, tid(req), null, () => svc[name](tid(req))));

// Campaigns
export const listCampaigns  = handle((req) => svc.listCampaigns(tid(req), req.query));
export const getCampaign    = handle((req) => svc.getCampaign(tid(req), req.params.id));
export const createCampaign = handle((req) => svc.createCampaign(tid(req), req.body));
export const updateCampaign = handle((req) => svc.updateCampaign(tid(req), req.params.id, req.body));
export const deleteCampaign = handle((req) => svc.deleteCampaign(tid(req), req.params.id));
export const getCampaignSummary = own("getCampaignSummary");

// Numbers
export const getAttributionSummary = own("getAttributionSummary");
export const getAttributionModels  = own("getAttributionModels");
export const getAttributionLtvCac  = own("getAttributionLtvCac");
export const getMarketingAnalyticsSummary = own("getMarketingAnalyticsSummary");
export const getMarketingAnalyticsTrend   = own("getMarketingAnalyticsTrend");
export const getMarketingChannelPerf      = own("getMarketingChannelPerf");
export const listOrders            = own("listOrders");
export const getCommerceMetrics    = own("getCommerceMetrics");
export const listCommerceAudiences = own("listCommerceAudiences");

// Experiments
const move = (status) => handle((req) => svc.setExperimentStatus(tid(req), req.params.id, status));
export const listExperiments  = handle((req) => svc.listExperiments(tid(req), req.query));
export const getExperiment    = handle((req) => svc.getExperiment(tid(req), req.params.id));
export const createExperiment = handle((req) => svc.createExperiment(tid(req), req.body));
export const updateExperiment = handle((req) => svc.updateExperiment(tid(req), req.params.id, req.body));
export const deleteExperiment = handle((req) => svc.deleteExperiment(tid(req), req.params.id));
export const startExperiment  = move("running");
export const pauseExperiment  = move("paused");
export const finishExperiment = move("completed");

// People
export const listPeople     = own("listPeople");
export const getSignals     = own("getSignals");
export const searchProfiles = handle((req) => svc.searchProfiles(tid(req), req.query));
export const getProfile     = handle((req) => svc.getProfile(tid(req), req.params.id));
export const getCdpMetrics  = own("getCdpMetrics");

// Writing
export const generateAi = handle((req) => svc.generateAi(tid(req), req.body));
