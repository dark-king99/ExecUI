import { captureRequestError } from "./analytics.js";

/**
 * Typed API errors — throw these from services/controllers and the central
 * error middleware (and each module's `handle` wrapper) maps them to the right
 * HTTP status instead of a blanket 500.
 */
export class ApiError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.status = status;
  }
}

export class ValidationError extends ApiError {
  constructor(message = "Invalid request") { super(message, 400); }
}
export class UnauthorizedError extends ApiError {
  constructor(message = "Unauthorized") { super(message, 401); }
}
export class ForbiddenError extends ApiError {
  constructor(message = "Forbidden") { super(message, 403); }
}
export class NotFoundError extends ApiError {
  constructor(message = "Not found") { super(message, 404); }
}
export class ConflictError extends ApiError {
  constructor(message = "Conflict") { super(message, 409); }
}

/**
 * Did the database refuse because other records still point at this one?
 * PostgreSQL has two codes for it (23503 and 23001), and Prisma's driver only
 * names the first; the second arrives as a generic database error.
 */
export const isForeignKeyError = (err) =>
  err?.code === "P2003" || (String(err?.code ?? "").startsWith("P20") && /`?(23001|23503)`?/.test(String(err?.message ?? "")));

/** Best-effort status for an arbitrary thrown error (Prisma codes included). */
export function statusOf(err) {
  if (typeof err?.status === "number") return err.status;
  if (typeof err?.statusCode === "number") return err.statusCode;
  if (isForeignKeyError(err)) return 409;
  switch (err?.code) {
    case "P2025": return 404; // record not found
    case "P2002": return 409; // unique constraint violation
    case "P2003": return 409; // foreign key constraint violation
    default: return 500;
  }
}

const FIELD_LABEL = { email: "email address", employeeId: "employee ID", code: "code", slug: "address", key: "key", name: "name" };

/** The unique field(s) a Prisma P2002 error is about, if Prisma says. */
function conflictFields(err) {
  const t = err?.meta?.target ?? err?.meta?.driverAdapterError?.cause?.constraint?.fields;
  if (Array.isArray(t)) return t.filter((f) => f !== "tenantId");
  if (typeof t === "string") return [t.replace(/^[A-Za-z]+_/, "").replace(/_key$/, "").split("_").filter((f) => f !== "tenantId").pop()].filter(Boolean);
  return [];
}

/**
 * Status and a message that's safe to show for any thrown error.
 *  - Errors that set their own status (ApiError, err.status) keep their message.
 *  - Database errors get the right status and a plain sentence — never the raw
 *    Prisma text, which names tables, constraints and query shapes.
 *  - Anything else is a 500 with a generic message (details go to the log).
 */
export function httpError(err) {
  const status = statusOf(err);
  const intentional = typeof err?.status === "number" || typeof err?.statusCode === "number";
  if (intentional) return { status, message: err.message || "Request failed" };
  switch (isForeignKeyError(err) ? "P2003" : err?.code) {
    case "P2002": {
      const fields = conflictFields(err);
      const what = fields.length ? fields.map((f) => FIELD_LABEL[f] ?? f.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()).join(" and ") : null;
      return { status, message: what ? `That ${what} is already in use.` : "That already exists." };
    }
    case "P2025": return { status, message: "That record no longer exists." };
    case "P2003": return { status, message: "This is linked to other records, so it can't be changed that way." };
    default: return { status, message: status >= 500 ? "Something went wrong on our side. Please try again." : (err?.message || "Request failed") };
  }
}

/**
 * Send an error response from a route's catch block. `key` is the body field
 * the route has always used ("message", or "error" in a few older routes).
 */
export function sendError(res, err, key = "message") {
  const { status, message } = httpError(err);
  if (status >= 500 && !(typeof err?.status === "number")) {
    // eslint-disable-next-line no-console
    console.error(JSON.stringify({ level: "error", msg: "route_error", status, message: err?.message, code: err?.code, stack: err?.stack?.split("\n").slice(0, 6).join(" | ") }));
    captureRequestError(err, res.req, status);
  }
  return res.status(status).json({ [key]: message });
}
