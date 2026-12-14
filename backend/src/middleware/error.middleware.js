import { httpError } from "../lib/errors.js";
import { log } from "../lib/logger.js";
import { captureRequestError } from "../lib/analytics.js";

export function errorHandler(err, req, res, _next) {
  const { status, message } = httpError(err);

  // 4xx are the caller's mistake — one warn line. 5xx are ours — full stack.
  if (status >= 500) {
    log.error("unhandled_error", {
      reqId: req.id, path: req.originalUrl, status,
      message: err.message, stack: err.stack,
    });
    // Stream the failure to analytics so you can see which backend route breaks
    // — no request body / PII, just route + status + ids. Best-effort.
    captureRequestError(err, req, status);
  } else {
    log.warn("request_rejected", { reqId: req.id, path: req.originalUrl, status, message: err.message });
  }

  res.status(status).json({
    // Never leak internals (raw database errors included) — the reqId finds the stack in logs.
    message,
    status,
    requestId: req.id,
  });
}
