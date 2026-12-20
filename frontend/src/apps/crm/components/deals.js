/** The stages a deal moves through, shared by every screen that shows one. */
export const OPEN_STAGES = ["Discovery", "Qualified", "Proposal", "Negotiation"];
export const DEAL_STAGES = [...OPEN_STAGES, "Closed Won", "Closed Lost"];
export const LEAD_STAGES = ["New", "Contacted", "Qualified", "Demo Booked"];
export const STAGE_VARIANT = {
  New: "info", Contacted: "neutral", "Demo Booked": "warning",
  Discovery: "neutral", Qualified: "info", Proposal: "indigo", Negotiation: "warning", "Closed Won": "success", "Closed Lost": "danger",
};
export const SOURCES = ["Inbound", "Outbound", "Referral", "Website", "Event"];
export const LOSS_REASONS = ["Price", "Chose a competitor", "No budget", "No decision", "Bad timing", "Missing feature"];
export const isClosed = (stage) => stage === "Closed Won" || stage === "Closed Lost";
