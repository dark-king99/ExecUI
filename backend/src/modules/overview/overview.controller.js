import * as svc from "./overview.service.js";
import { sendError } from "../../lib/errors.js";

const tid = (req) => req.user.tenantId;
const uid = (req) => req.user.userId;

const handle = (fn) => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (err) { sendError(res, err); }
};

export const getDashboard = handle((req) => svc.getDashboard(uid(req), tid(req)));
export const postMessage  = handle((req) => svc.postMessage(uid(req), tid(req), req.body));
export const emailReport  = handle((req) => svc.emailReport(uid(req), tid(req)));
export const listDepartments = (_req, res) => res.json(svc.DEPARTMENTS);
