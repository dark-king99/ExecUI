import * as svc from "./crm.service.js";
import * as plays from "./crm.plays.service.js";
import * as targets from "./crm.targets.service.js";
import * as dash from "./crm.dashboard.service.js";
import { capture } from "../../lib/analytics.js";
import { sendError } from "../../lib/errors.js";
// Company-wide figures are worked out once and shared by everyone in the organization.
import { shared } from "../../lib/cache.js";

const tid  = (req) => req.user.tenantId;
const uid  = (req) => req.user.userId;

const handle = (fn) => async (req, res) => {
  try {
    res.json(await fn(req, res));
  } catch (err) {
    sendError(res, err);
  }
};

const captureAction = (event, fn) => handle(async (req) => {
  const result = await fn(req);
  await capture(event, { area: "crm" });
  return result;
});

// ── Dashboard ─────────────────────────────────────────────────────────────────
export const getDashboardProfile  = handle((req) => dash.getDashboardProfile(uid(req), tid(req)));
export const getDashboardOverview = handle((req) => dash.getDashboardOverview(uid(req), tid(req)));

// Dashboard Tasks (separate from generic CRM tasks)
export const listDashboardTasks   = handle((req) => dash.listDashboardTasks(uid(req), tid(req), req.query));
export const createDashboardTask  = handle((req) => dash.createDashboardTask(uid(req), tid(req), req.body));
export const updateDashboardTask  = handle((req) => dash.updateDashboardTask(tid(req), req.params.id, req.body));

// Dashboard Tickets
export const listDashboardTickets  = handle((req) => dash.listDashboardTickets(tid(req), req.query));
export const createDashboardTicket = handle((req) => dash.createDashboardTicket(tid(req), req.body));
export const updateDashboardTicket = handle((req) => dash.updateDashboardTicket(tid(req), req.params.id, req.body));

// Dashboard Follow-ups
export const listDashboardFollowUps  = handle((req) => dash.listDashboardFollowUps(uid(req), tid(req), req.query));
export const createDashboardFollowUp = handle((req) => dash.createDashboardFollowUp(uid(req), tid(req), req.body));

// Dashboard Opportunities
export const listDashboardOpportunities  = handle((req) => dash.listDashboardOpportunities(tid(req), req.query));
export const createDashboardOpportunity  = handle((req) => dash.createDashboardOpportunity(uid(req), tid(req), req.body));
export const updateDashboardOpportunity  = handle((req) => dash.updateDashboardOpportunity(tid(req), req.params.id, req.body));

// Service Usage
export const listRecentServices = handle((req) => dash.listRecentServices(uid(req), tid(req), Number(req.query.limit) || 4));
export const trackService       = handle((req) => dash.trackService(uid(req), tid(req), req.body));

// Customers
export const listCustomers   = handle((req) => svc.listCustomers(tid(req), req.query));
export const getCustomer     = handle((req) => svc.getCustomer(tid(req), req.params.id));
export const createCustomer  = captureAction("customer_created", (req) => svc.createCustomer(tid(req), req.body));
export const updateCustomer  = handle((req) => svc.updateCustomer(tid(req), req.params.id, req.body));
export const deleteCustomer  = handle(async (req, res) => { await svc.deleteCustomer(tid(req), req.params.id); res.status(204).end(); });

// Deals
export const listDeals       = handle((req) => svc.listDeals(tid(req), req.query));
export const getDeal         = handle((req) => svc.getDeal(tid(req), req.params.id));
export const createDeal      = captureAction("deal_created", (req) => svc.createDeal(tid(req), { ...req.body, ownerId: req.body.ownerId ?? req.user.userId }, uid(req)));
export const updateDeal      = handle((req) => svc.updateDeal(tid(req), req.params.id, req.body, uid(req)));
export const deleteDeal      = handle((req) => svc.deleteDeal(tid(req), req.params.id, uid(req)));
export const getDealTimeline = handle((req) => svc.getDealTimeline(tid(req), req.params.id));
export const getDealTasks    = handle((req) => svc.getDealTasks(tid(req), req.params.id));
export const createDealTask  = handle((req) => svc.createDealTask(tid(req), req.params.id, req.body, uid(req)));
export const updateDealTask  = handle((req) => svc.updateDealTask(tid(req), req.params.dealId, req.params.taskId, req.body));
export const getDealAudit    = handle((req) => svc.getDealAudit(tid(req), req.params.id));

// Leads
export const listLeads       = handle((req) => svc.listLeads(tid(req), req.query));
export const getLead         = handle((req) => svc.getLead(tid(req), req.params.id));
export const createLead      = handle((req) => svc.createLead(tid(req), { ...req.body, ownerId: req.body.ownerId ?? req.user.userId }));
export const convertLead     = captureAction("lead_converted", (req) => svc.convertLead(tid(req), req.params.id, uid(req)));
export const updateLead      = handle((req) => svc.updateLead(tid(req), req.params.id, req.body, uid(req)));
export const getScoringRules = handle(() => svc.getScoringRules());
export const getLeadActivity = handle((req) => svc.getLeadActivity(tid(req), req.query));

// Tasks
export const listTasks       = handle((req) => svc.listTasks(tid(req), req.query));
export const createTask      = handle((req) => svc.createTask(tid(req), req.body, uid(req)));
export const updateTask      = handle((req) => svc.updateTask(tid(req), req.params.id, req.body, uid(req)));
export const deleteTask      = handle((req) => svc.deleteTask(tid(req), req.params.id));
export const completeTask    = captureAction("task_completed", (req) => svc.completeTask(tid(req), req.params.id));

// Sequences
export const listSequences   = handle((req) => plays.listSequences(tid(req)));
export const createSequence  = handle((req) => plays.createSequence(tid(req), req.body));
export const updateSequence  = handle((req) => plays.updateSequence(tid(req), req.params.id, req.body));
export const deleteSequence  = handle((req) => plays.deleteSequence(tid(req), req.params.id));
export const enrollSequence  = captureAction("cadence_enrolled", (req) => plays.enroll(tid(req), uid(req), req.params.id, req.body?.opportunityId));

// Forecast
export const getForecastSummary    = handle((req) => shared("crm.getForecastSummary", tid(req), null, () => svc.getForecastSummary(tid(req))));
export const getForecastByRep      = handle((req) => shared("crm.getForecastByRep", tid(req), null, () => svc.getForecastByRep(tid(req))));
export const getForecastCategories = handle((req) => shared("crm.getForecastCategories", tid(req), null, () => svc.getForecastCategories(tid(req))));

export const getSalesTargets = handle((req) => targets.targets(tid(req)));
export const setSalesTargets = handle((req) => targets.setTargets(tid(req), uid(req), req.body));

// Pipeline
export const getPipelineSummary = handle((req) => svc.getPipelineSummary(tid(req), req.query));
export const getPipelineOwners  = handle((req) => shared("crm.getPipelineOwners", tid(req), null, () => svc.getPipelineOwners(tid(req))));

// AI
export const aiChat      = handle((req) => svc.aiChat(tid(req), req.body, uid(req), { role: req.user.role, access: req.access }));
export const aiSummaries = handle((req) => svc.aiSummaries(tid(req)));
export const aiAction    = handle((req) => svc.aiAction(tid(req), req.body, uid(req)));

// Accounts
export const listAccounts       = handle((req) => svc.listAccounts(tid(req), req.query));
export const getAccount         = handle((req) => svc.getAccount(tid(req), req.params.id));
export const getAccountDeals    = handle((req) => svc.getAccountDeals(tid(req), req.params.id));
export const getAccountTimeline = handle((req) => svc.getAccountTimeline(tid(req), req.params.id));
export const addAccountNote     = handle((req) => svc.addAccountNote(tid(req), req.params.id, req.body, uid(req)));

// Resolutions
export const listResolutions = handle((req) => svc.listResolutions(tid(req), uid(req)));
export const voteResolution  = handle((req) => svc.voteResolution(tid(req), req.params.id, uid(req), req.body?.vote));
export const createResolution = handle((req) => svc.createResolution(tid(req), req.body, uid(req)));
export const deleteResolution = handle((req) => svc.deleteResolution(tid(req), req.params.id, req.user));

// CRM Analytics
export const getCrmAnalyticsSummary  = handle((req) => shared("crm.getCrmAnalyticsSummary", tid(req), null, () => svc.getCrmAnalyticsSummary(tid(req))));
export const getCrmAnalyticsFunnel   = handle((req) => shared("crm.getCrmAnalyticsFunnel", tid(req), null, () => svc.getCrmAnalyticsFunnel(tid(req))));
export const getCrmAnalyticsVelocity = handle((req) => shared("crm.getCrmAnalyticsVelocity", tid(req), null, () => svc.getCrmAnalyticsVelocity(tid(req))));
export const getCrmAnalyticsWinLoss  = handle((req) => shared("crm.getCrmAnalyticsWinLoss", tid(req), null, () => svc.getCrmAnalyticsWinLoss(tid(req))));

// Opportunities
export const getOpportunitiesSummary = handle((req) => shared("crm.getOpportunitiesSummary", tid(req), null, () => svc.getOpportunitiesSummary(tid(req))));
export const listOpportunities       = handle((req) => svc.listOpportunities(tid(req), req.query));
export const createOpportunity       = handle((req) => svc.createOpportunity(tid(req), { ...req.body, ownerId: req.body.ownerId ?? req.user.userId }));

// Renewals
export const listRenewals       = handle((req) => svc.listRenewals(tid(req), req.query));
export const getRenewalsSummary = handle((req) => shared("crm.getRenewalsSummary", tid(req), null, () => svc.getRenewalsSummary(tid(req))));

// Cases — the CRM's view of the helpdesk's tickets. Writes carry the acting user
// because the helpdesk records who changed what on the ticket's timeline.
const actor = (req) => ({ userId: req.user?.userId, role: req.user?.role, name: req.user?.name });

export const listCases   = handle((req) => svc.listCases(tid(req), req.query));
export const getCase     = handle((req) => svc.getCase(tid(req), req.params.id));
export const updateCase  = handle((req) => svc.updateCase(tid(req), req.params.id, req.body, actor(req)));
export const addCaseNote = handle((req) => svc.addCaseNote(tid(req), req.params.id, req.body, actor(req)));
export const approveCase = handle((req) => svc.approveCase(tid(req), req.params.id, actor(req)));
export const lockCase    = handle((req) => svc.lockCase(tid(req), req.params.id, actor(req)));
export const unlockCase  = handle((req) => svc.unlockCase(tid(req), req.params.id, actor(req)));

// Playbooks
export const listPlaybooks   = handle((req) => plays.listPlaybooks(tid(req)));
export const getPlaybook     = handle((req) => plays.getPlaybook(tid(req), req.params.id));
export const runPlaybook     = handle((req) => plays.runPlaybook(tid(req), uid(req), req.params.id, req.body?.opportunityId));
export const createPlaybook  = handle((req) => plays.createPlaybook(tid(req), req.body));
export const updatePlaybook  = handle((req) => plays.updatePlaybook(tid(req), req.params.id, req.body));
export const deletePlaybook  = handle((req) => plays.deletePlaybook(tid(req), req.params.id));

// Partners
export const listPartners = handle((req) => svc.listPartners(tid(req)));
export const getPartner   = handle((req) => svc.getPartner(tid(req), req.params.id));

// Meetings
export const listMeetings  = handle((req) => svc.listMeetings(tid(req), req.query));
export const createMeeting = handle((req) => svc.createMeeting(tid(req), req.body, uid(req)));
export const updateMeeting = handle((req) => svc.updateMeeting(tid(req), req.params.id, req.body));

// Reps
export const listReps       = handle((req) => svc.listReps(tid(req), req.query));
export const getRepsSummary = handle((req) => shared("crm.getRepsSummary", tid(req), null, () => svc.getRepsSummary(tid(req))));

// Integrations
export const listIntegrations        = handle((req) => svc.listIntegrations(tid(req)));
export const getIntegrationsTimeline = handle((req) => svc.getIntegrationsTimeline(tid(req), req.query));
export const getLeadSources          = handle((req) => svc.getLeadSources(tid(req)));
export const getSyncHealth           = handle((req) => svc.getSyncHealth(tid(req)));
export const syncIntegrations        = handle((req) => svc.syncIntegrations(tid(req)));

// Database
export const getDatabaseRecords = handle((req) => svc.getDatabaseRecords(tid(req), req.query));
export const getDatabaseUsage   = handle((req) => shared("crm.getDatabaseUsage", tid(req), null, () => svc.getDatabaseUsage(tid(req))));
export const getDatabaseAudit   = handle((req) => svc.getDatabaseAudit(tid(req), req.query));

// Teams
export const listTeams  = handle((req) => svc.listTeams(tid(req)));
