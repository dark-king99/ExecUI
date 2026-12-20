/**
 * Marketing, gathered for the routes and for ExecAI. Everything here is read
 * from the organization's own records; where there is nothing, it says so.
 */
import prisma from "../../config/database.js";
import { signals } from "./people.service.js";

export { list as listAudiences, create as createAudience, commerce as listCommerceAudiences } from "./audiences.service.js";
export { listExperiments, getExperiment, createExperiment, updateExperiment, setExperimentStatus, deleteExperiment } from "./experiments.service.js";
export { listPeople, searchProfiles, getProfile, signals as getSignals } from "./people.service.js";
export { generate as generateAi } from "./content.ai.js";
export {
  listCampaigns, getCampaign, createCampaign, updateCampaign, deleteCampaign,
  campaignSummary as getCampaignSummary, summary as getMarketingAnalyticsSummary, trend as getMarketingAnalyticsTrend,
  channelPerformance as getMarketingChannelPerf, models as getAttributionModels, ltvCac as getAttributionLtvCac,
  attributionSummary as getAttributionSummary, orders as listOrders, commerce as getCommerceMetrics,
} from "./intelligence.service.js";

/** The customer data layer, counted. */
export async function getCdpMetrics(tenantId) {
  const where = { tenantId };
  const [totalProfiles, totalSources, activeSources, totalEvents, activeSegments, s] = await Promise.all([
    prisma.contact.count({ where }), prisma.marketingDataSource.count({ where }), prisma.marketingDataSource.count({ where: { tenantId, status: "active" } }),
    prisma.marketingEvent.count({ where }), prisma.marketingAudience.count({ where }), signals(tenantId),
  ]);
  return { totalProfiles, totalSources, activeSources, totalEvents, activeSegments, signals: s.counts };
}
