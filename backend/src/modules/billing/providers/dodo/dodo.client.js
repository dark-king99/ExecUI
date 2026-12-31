import DodoPayments from "dodopayments";

export function dodoEnvironment() {
  const environment = process.env.DODO_PAYMENTS_ENVIRONMENT?.trim();
  if (environment !== "test_mode" && environment !== "live_mode") {
    throw Object.assign(new Error("DODO_PAYMENTS_ENVIRONMENT must be test_mode or live_mode"), { status: 503 });
  }
  return environment;
}

export function dodoApiKey() {
  const key = process.env.DODO_PAYMENTS_API_KEY?.trim();
  if (!key) throw Object.assign(new Error("DODO_PAYMENTS_API_KEY is not configured"), { status: 503 });
  return key;
}

export function dodoClient() {
  return new DodoPayments({
    bearerToken: dodoApiKey(),
    webhookKey: process.env.DODO_PAYMENTS_WEBHOOK_KEY?.trim() || null,
    environment: dodoEnvironment(),
  });
}
