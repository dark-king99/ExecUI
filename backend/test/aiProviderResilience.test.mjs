import test from "node:test";
import assert from "node:assert/strict";

process.env.AI_API_KEY = "test-only-key";
process.env.POSTHOG_KEY = "";
process.env.NODE_ENV = "production";
const { complete, completeWithTools } = await import("../src/lib/ai.js");
const prisma = (await import("../src/config/database.js")).default;
const { consume, release } = await import("../src/lib/aiQuota.js");
const { aiLimitFor, entitlementsFor } = await import("../src/modules/billing/plans.config.js");
const { intersectWithPlan } = await import("../src/modules/access/access.policy.js");
const { chat } = await import("../src/modules/assistant/assistant.service.js");
const controller = await import("../src/modules/assistant/assistant.controller.js");

const originalFetch = globalThis.fetch;
const delegates = [
  [prisma, "$transaction"],
  [prisma.tenant, "findUnique"],
  [prisma.aiUsage, "upsert"],
  [prisma.aiUsage, "updateMany"],
  [prisma.assistantRun, "create"],
  [prisma.assistantRun, "update"],
  [prisma.contact, "count"],
  [prisma.crmOpportunity, "count"],
  [prisma.crmTask, "count"],
  [prisma.crmTicket, "count"],
  [prisma.crmTask, "findFirst"],
  [prisma.auditLog, "create"],
  [prisma.execAiExecution, "create"],
  [prisma.execAiExecution, "update"],
  [prisma.execAiExecution, "findFirst"],
  [prisma.execAiPolicy, "findFirst"],
  [prisma.oAuthConnection, "findFirst"],
  [prisma.chatRoute, "findMany"],
];
const originalMethods = delegates.map(([delegate, name]) => delegate[name]);

function fakeDatabase(initialCount = 0) {
  let count = initialCount;
  const updates = [];
  prisma.tenant.findUnique = async () => ({ plan: "starter" });
  prisma.aiUsage.upsert = async () => ({});
  prisma.aiUsage.updateMany = async ({ where, data }) => {
    if (where.count.lt !== undefined && count >= where.count.lt) return { count: 0 };
    if (where.count.gt !== undefined && count <= where.count.gt) return { count: 0 };
    count += data.count.increment ?? -(data.count.decrement ?? 0);
    return { count: 1 };
  };
  prisma.assistantRun.create = async ({ data }) => data;
  prisma.assistantRun.update = async ({ data }) => { updates.push(data); return data; };
  prisma.execAiPolicy.findFirst = async () => null;
  prisma.oAuthConnection.findFirst = async () => null;
  prisma.chatRoute.findMany = async () => [];
  for (const model of [prisma.contact, prisma.crmOpportunity, prisma.crmTask, prisma.crmTicket]) {
    model.count = async () => 0;
  }
  return { updates, count: () => count };
}

function restore() {
  globalThis.fetch = originalFetch;
  delegates.forEach(([delegate, name], index) => { delegate[name] = originalMethods[index]; });
}

const modelMissing = () => ({
  ok: false,
  status: 404,
  json: async () => ({ error: { code: "model_not_found", message: "private provider detail" } }),
});
const request = {
  userId: "test-user",
  tenantId: "test-tenant",
  role: "enterprise_admin",
  // Composed the way attachAccess composes it in production. A bare
  // { sections } has no plan, and the solution gates (rightly) refuse it.
  access: intersectWithPlan({ sections: ["crm"], slices: [] }, entitlementsFor("executive")),
  message: "What is the refund policy?",
};

test("both clients classify model and network errors without returning provider details", async () => {
  try {
    globalThis.fetch = async () => modelMissing();
    for (const run of [
      () => complete({ system: "test", user: "hello" }),
      () => completeWithTools({ system: "test", messages: [{ role: "user", content: "hello" }] }),
    ]) await assert.rejects(run, (error) =>
      error.code === "AI_MODEL_UNAVAILABLE" && error.status === 503 &&
      error.refundable && !error.message.includes("private provider detail"));
    globalThis.fetch = async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("network"), { code: "ENOTFOUND" }) }); };
    await assert.rejects(() => completeWithTools({ messages: [] }), { code: "AI_PROVIDER_CONNECTION", refundable: true });
    globalThis.fetch = async () => { throw Object.assign(new Error("timeout"), { name: "AbortError" }); };
    await assert.rejects(() => completeWithTools({ messages: [] }), { code: "AI_PROVIDER_TIMEOUT", refundable: false });
  } finally { restore(); }
});

test("reservations enforce limits atomically and release in the original month", async () => {
  const limit = aiLimitFor("starter");
  const db = fakeDatabase(limit - 1);
  const periods = [];
  const update = prisma.aiUsage.updateMany;
  prisma.aiUsage.updateMany = async (args) => { periods.push(args.where.period); return update(args); };
  try {
    const results = await Promise.allSettled([consume("test-tenant"), consume("test-tenant")]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.find((result) => result.status === "rejected").reason.code, "AI_QUOTA_EXCEEDED");
    const reservation = results.find((result) => result.status === "fulfilled").value;
    await release("test-tenant", { ...reservation, period: "2020-12" });
    assert.equal(periods.at(-1), "2020-12");
    assert.equal(db.count(), limit - 1);
  } finally { restore(); }
});

test("provider rejection yields labeled overview fallback and releases quota", async () => {
  const db = fakeDatabase();
  globalThis.fetch = async () => modelMissing();
  const events = [];
  try {
    const result = await chat({
      ...request, message: "Give me an overview of my authorized workspace modules.",
      onEvent: async (event) => events.push(event),
    });
    assert.equal(db.count(), 0);
    assert.equal(result.task.status, "needs_attention");
    assert.match(result.reply, /Local read-only mode:.*model is unavailable/);
    assert.equal(result.task.visualization[0].kind, "overview");
    assert.equal(db.updates.at(-1).status, "needs_attention");
    assert.equal(events.at(-1).type, "completed");
  } finally { restore(); }
});

test("ambiguous timeouts retain quota even when a read-only fallback is available", async () => {
  const db = fakeDatabase();
  globalThis.fetch = async () => { throw Object.assign(new Error("timeout"), { name: "AbortError" }); };
  try {
    const result = await chat({ ...request, message: "Give me an overview of my authorized workspace modules." });
    assert.equal(result.task.status, "needs_attention");
    assert.match(result.reply, /Local read-only mode:.*did not respond in time/);
    assert.equal(db.count(), 1);
  } finally { restore(); }
});

test("mutating requests fail instead of falling back and preserve safe error in history", async () => {
  const db = fakeDatabase();
  globalThis.fetch = async () => modelMissing();
  const events = [];
  try {
    await assert.rejects(() => chat({
      ...request, message: "Create a contact and show the workspace overview",
      onEvent: async (event) => events.push(event),
    }), { code: "AI_MODEL_UNAVAILABLE" });
    assert.equal(db.count(), 0);
    assert.equal(db.updates.at(-1).status, "failed");
    assert.match(db.updates.at(-1).response, /model is unavailable/);
    assert.equal(events.at(-1).type, "failed");
  } finally { restore(); }
});

test("a failure after a tool call is not replayed or refunded, and the completed step is reported", async () => {
  const db = fakeDatabase();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls > 1) return modelMissing();
    return {
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: {
        content: null,
        tool_calls: [{ id: "call-1", function: { name: "search_execui_policy", arguments: '{"query":"refund policy"}' } }],
      } }] }),
    };
  };
  try {
    const result = await chat({ ...request, message: "Find open work and explain the refund policy" });
    assert.equal(calls, 2, "the step isn't replayed");
    assert.equal(db.count(), 1, "the quota isn't refunded: the provider did work");
    assert.equal(result.task.status, "partially_completed");
    assert.match(result.reply, /model is unavailable/);
    assert.equal(db.updates.at(-1).status, "partially_completed");
    assert.ok(db.updates.some((entry) => entry.steps?.some((step) => step.name === "search_execui_policy")));
  } finally { restore(); }
});

test("simple policy questions return the retrieved text without a model paraphrase", async () => {
  const db = fakeDatabase();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return {
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: {
        content: "The refund window starts 30 days after payment.",
        tool_calls: [{ id: "call-1", function: { name: "search_execui_policy", arguments: '{"query":"refund policy"}' } }],
      } }] }),
    };
  };
  try {
    const result = await chat(request);
    assert.equal(calls, 0);
    assert.equal(db.count(), 0);
    assert.match(result.reply, /within 30 days after the first subscription payment/);
    assert.doesNotMatch(result.reply, /starts 30 days after payment/);
    assert.equal(result.task.status, "completed");
  } finally { restore(); }
});

test("multi-step runs: writes for the first three turns, then read-only, then a final answer", async () => {
  fakeDatabase();
  const offered = [];
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    offered.push((body.tools || []).map((tool) => tool.function.name));
    if (!body.tools) assert.equal(body.tool_choice, undefined);
    const turn = offered.length;
    return {
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: turn < 5 ? {
        content: null,
        tool_calls: [{ id: `call-${turn}`, function: { name: "search_execui_policy", arguments: `{"query":"refund policy ${turn}"}` } }],
      } : { content: "Completed the read-only review." } }] }),
    };
  };
  try {
    const result = await chat({ ...request, message: "Find open work and explain the refund policy" });
    assert.equal(result.task.steps.length, 4);
    for (const turn of [0, 1, 2]) {
      assert.ok(offered[turn].includes("create_record"), `turn ${turn} offers writes`);
      assert.ok(offered[turn].includes("run_action"), `turn ${turn} offers actions`);
    }
    // The last turns report rather than keep acting.
    assert.ok(offered[3].includes("search_records"));
    assert.ok(offered[3].includes("read_solution"), "read views survive into later turns");
    assert.ok(!offered[3].includes("create_record"));
    assert.ok(!offered[3].includes("run_action"));
    assert.deepEqual(offered[4], []);
  } finally { restore(); }
});

test("task creation defaults to the signed-in user, is verified, and preserves tool names in saved runs", async () => {
  const db = fakeDatabase();
  let created;
  let audit;
  prisma.$transaction = async (fn) => fn({
    crmTask: { create: async ({ data }) => { created = data; return { id: "task-id", ...data }; } },
  });
  // The engine confirms the write by reading it back, and records it in the ledger.
  prisma.crmTask.findFirst = async ({ where }) => (where.id === "task-id" && where.tenantId === request.tenantId ? { id: "task-id" } : null);
  prisma.auditLog.create = async ({ data }) => { audit = data; return data; };
  prisma.execAiPolicy.findFirst = async () => null;
  prisma.execAiExecution.findFirst = async () => null;
  prisma.execAiExecution.create = async ({ data }) => ({ id: "exec-1", ...data });
  prisma.execAiExecution.update = async ({ data }) => data;
  let calls = 0;
  globalThis.fetch = async () => ({
    ok: true, status: 200,
    json: async () => ({ choices: [{ message: ++calls === 1 ? {
      content: null,
      tool_calls: [{ id: "create-1", function: { name: "create_record", arguments: JSON.stringify({
        resource: "tasks", fields: { title: "Test task", status: "pending", priority: "medium", task_type: "review" },
      }) } }],
    } : { content: "I could not create the task." } }] }),
  });
  try {
    const result = await chat({ ...request, message: "Create a test task" });
    assert.equal(result.task.status, "completed");
    assert.equal(created.userId, request.userId);
    assert.equal(audit.resourceId, "task-id");
    assert.equal(audit.action, "ai_agent.record.create:tasks");
    assert.match(result.reply, /CrmTask created/);
    assert.doesNotMatch(result.reply, /could not create/i);
    assert.equal(result.task.visualization[0].action, "create");
    assert.equal(result.task.visualization[0].verified, true);
    assert.equal(db.updates.at(-1).steps[0].name, "create_record");
    assert.equal(db.updates.at(-1).result.task.steps[0].name, "create_record");
  } finally { restore(); }
});

test("JSON and SSE report the same safe provider error", async () => {
  fakeDatabase();
  globalThis.fetch = async () => modelMissing();
  const req = {
    user: { userId: request.userId, tenantId: request.tenantId, role: request.role },
    access: request.access,
    body: { message: "Create a contact" },
  };
  let status;
  let json;
  let stream = "";
  const res = {
    status(value) { status = value; return this; },
    json(value) { json = value; },
    set() {}, flushHeaders() {}, on() {},
    write(value) { stream += value; },
    end() {},
  };
  try {
    await controller.chat(req, res);
    assert.equal(status, 503);
    await controller.streamChat(req, res);
    const failed = stream.split("\n").filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6))).find((event) => event.type === "failed");
    assert.equal(failed.message, json.message);
    assert.doesNotMatch(stream, /private provider detail/);
  } finally { restore(); }
});

// ── Rate limits (Groq's free tier caps tokens per minute) ────────────────────
const { retryDelayMs, retryDelayFromMessage, reasoningOptions } = await import("../src/lib/ai.js");
const { assistantTools, writableResources } = await import("../src/modules/assistant/assistant.policy.js");
const { accessFor } = await import("../src/modules/access/access.policy.js");
const headers = (h) => ({ get: (k) => h[k.toLowerCase()] ?? null });
const rateLimited = (h) => ({ ok: false, status: 429, headers: headers(h), json: async () => ({ error: { code: "rate_limit_exceeded" } }) });
const answer = (message) => ({ ok: true, status: 200, headers: headers({}), json: async () => ({ choices: [{ message }] }) });

test("the provider's wait hint is read from retry-after or Groq's reset headers", () => {
  assert.equal(retryDelayMs({ headers: headers({ "retry-after": "2" }) }), 2000);
  assert.equal(retryDelayMs({ headers: headers({ "x-ratelimit-reset-tokens": "7.66s" }) }), 7660);
  assert.equal(retryDelayMs({ headers: headers({ "x-ratelimit-reset-requests": "1m2s" }) }), 62000);
  assert.equal(retryDelayMs({ headers: headers({ "x-ratelimit-reset-tokens": "450ms" }) }), 450);
  assert.equal(retryDelayMs({ headers: headers({}) }), null);
  assert.equal(retryDelayMs({}), null);
  assert.equal(retryDelayFromMessage("Rate limit reached. Please try again in 7.66s."), 7660);
  assert.equal(retryDelayFromMessage("Please try again in 1m2.5s."), 62500);
  assert.equal(retryDelayFromMessage("Retry in 450ms."), 450);
  assert.equal(retryDelayFromMessage("Please try again in -1s."), null);
  assert.equal(retryDelayFromMessage("Please try again in 7seconds."), null);
  assert.equal(retryDelayFromMessage("private details without a retry hint"), null);
});

test("a provider body retry hint is honored and rate-limit details are safely classified", async () => {
  try {
    let calls = 0;
    globalThis.fetch = async () => ++calls === 1
      ? new Response(JSON.stringify({ error: { message: "Please try again in 0s." } }), { status: 429 })
      : answer({ content: "ok" });
    assert.equal((await completeWithTools({ messages: [{ role: "user", content: "hi" }] })).content, "ok");
    assert.equal(calls, 2);

    calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({
        error: { message: "Rate limit reached on tokens per minute. Try again in 0s. Private provider detail." },
      }), { status: 429, headers: { "retry-after": "60" } });
    };
    await assert.rejects(completeWithTools({ messages: [] }), (error) =>
      error.rateLimitKind === "tokens" && /token limit/.test(error.message) && !error.message.includes("Private"));
    assert.equal(calls, 1, "the header takes precedence and exceeds the wait budget");
  } finally { restore(); }
});

test("a short rate limit is waited out and the call succeeds; a long one fails fast", async () => {
  try {
    let calls = 0;
    globalThis.fetch = async () => (++calls === 1 ? rateLimited({ "retry-after": "0" }) : answer({ content: "ok" }));
    const out = await completeWithTools({ system: "t", messages: [{ role: "user", content: "hi" }] });
    assert.equal(out.content, "ok");
    assert.equal(calls, 2);

    calls = 0;
    globalThis.fetch = async () => { calls += 1; return rateLimited({ "retry-after": "60" }); };
    const started = Date.now();
    await assert.rejects(completeWithTools({ system: "t", messages: [{ role: "user", content: "hi" }] }), /rate-limiting/);
    assert.equal(calls, 1, "a minute-long wait isn't worth holding the request open");
    assert.ok(Date.now() - started < 2000);
  } finally { restore(); }
});

test("a run cut short by the provider keeps and reports the steps it already did", async () => {
  fakeDatabase();
  let calls = 0;
  globalThis.fetch = async () => (++calls === 1
    ? answer({ content: null, tool_calls: [{ id: "c1", function: { name: "search_execui_policy", arguments: '{"query":"refund policy"}' } }] })
    : rateLimited({ "retry-after": "60" }));
  try {
    const result = await chat({ ...request, message: "Explain the refund policy and find open work" });
    assert.equal(result.task.status, "partially_completed");
    assert.match(result.reply, /rate-limiting/);
    assert.match(result.reply, /policy excerpt/);
    assert.equal(result.task.steps.length, 1);
    assert.equal(result.task.steps[0].status, "completed");
  } finally { restore(); }
});

test("only the tools a request could use are sent, keeping each turn inside rate limits", () => {
  const access = intersectWithPlan(accessFor({ role: "enterprise_admin" }), entitlementsFor("executive"));
  const opts = (focus) => ({ writable: writableResources(access, { role: "enterprise_admin" }), role: "enterprise_admin", chatRoutes: [], focus });
  const names = (focus) => assistantTools(access, opts(focus)).map((t) => t.function.name);
  const actionsFor = (focus) => assistantTools(access, opts(focus)).find((t) => t.function.name === "run_action")?.function.parameters.properties.action.enum ?? [];

  const read = names("Summarize the pipeline forecast");
  assert.ok(read.includes("read_solution") && read.includes("search_records"));
  assert.ok(!read.includes("run_action") && !read.includes("create_record"), "no write tools for a read-only question");
  assert.ok(!read.includes("draft_automation_workflow"), "the automation builder only for automation requests");

  const task = actionsFor("Create a task to follow up with James tomorrow");
  assert.ok(task.includes("crm_create_task"));
  assert.ok(!task.includes("marketing_send_email_campaign") && !task.includes("workspace_invite_member"));
  assert.ok(names("Create a task to follow up with James tomorrow").includes("list_automation_workflows"));
  assert.ok(names("Summarize customer accounts and manufacturing orders").includes("read_industry_records"));

  assert.ok(names("When a ticket is opened, create an automation rule").includes("draft_automation_workflow"));
  // Unclear topic: everything the caller may do is still offered.
  assert.ok(actionsFor("Please create it").includes("marketing_draft_email_campaign"));
  // A reply to ExecAI's question carries the earlier request as focus.
  assert.ok(actionsFor("tomorrow\nCreate a task to call Ama").includes("crm_create_task"));
  // Without a focus (other callers), the full catalog as before.
  assert.ok(assistantTools(access, { ...opts(null) }).some((t) => t.function.name === "draft_automation_workflow"));

  const size = JSON.stringify(assistantTools(access, opts("Create a task to follow up with James tomorrow"))).length;
  assert.ok(size < 10_000, `tool catalog for a task request is ${size} chars`);
});

test("an empty model answer is a failed run, not a completed one", async () => {
  fakeDatabase();
  let sent;
  globalThis.fetch = async (_u, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, headers: headers({}), json: async () => ({ choices: [{ message: { content: "" }, finish_reason: "length" }] }) }; };
  try {
    const result = await chat({ ...request, message: "Create a task to follow up with James tomorrow" });
    assert.equal(result.task.status, "failed");
    assert.match(result.reply, /ran out of room/);
    assert.equal(sent.reasoning_effort, reasoningOptions(sent.model).reasoning_effort);
    assert.deepEqual(reasoningOptions("openai/gpt-oss-20b"), { reasoning_effort: "low" });
    assert.deepEqual(reasoningOptions("llama-3.1-8b-instant"), {});
    assert.ok(sent.max_tokens >= 900, "room for thinking plus a tool call");
  } finally { restore(); }
});

test("the same lookup asked twice runs once", async () => {
  fakeDatabase();
  let calls = 0;
  const lookup = { id: "c", function: { name: "search_execui_policy", arguments: '{"query":"refund policy"}' } };
  globalThis.fetch = async () => (++calls <= 2
    ? answer({ content: null, tool_calls: [{ ...lookup, id: `c${calls}` }] })
    : answer({ content: "Refunds are allowed within 30 days." }));
  try {
    const result = await chat({ ...request, message: "Explain the refund policy" });
    assert.equal(result.task.status, "completed");
    assert.equal(result.task.steps.length, 1, "the repeat is answered from the first result");
  } finally { restore(); }
});
