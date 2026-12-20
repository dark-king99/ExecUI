/** "Stay in the loop": saved, confirmed by the address's owner, copied to Resend. */
import test from "node:test";
import assert from "node:assert/strict";

process.env.RESEND_API_KEY = "re_test"; // read when lib/email.js loads; fetch is faked below

test("newsletter", { skip: !process.env.DATABASE_URL && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma } = await import("../src/config/database.js");
  const { default: app } = await import("../src/app.js");
  const { resolver } = await import("../src/modules/auth/signup.service.js");
  const { linkToken, newsletterUpkeep } = await import("../src/modules/newsletter/newsletter.service.js");
  const realMx = resolver.mx;
  resolver.mx = async () => [{ exchange: "mx.t.test", priority: 1 }];
  const email = `loop-${Date.now()}@t.test`;

  const realFetch = globalThis.fetch;
  const calls = [];
  let contacts = 201, mail = 200;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://")) return realFetch(url, init);
    calls.push({ url: String(url), method: init.method, body: JSON.parse(init.body) });
    const status = String(url).endsWith("/emails") ? mail : contacts;
    return new Response(JSON.stringify({ id: "x" }), { status });
  };
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/public/newsletter`;
  t.after(async () => {
    globalThis.fetch = realFetch;
    resolver.mx = realMx;
    server.close();
    await prisma.newsletterSubscriber.deleteMany({ where: { email: { endsWith: "@t.test" } } });
  });
  const join = (value) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: value }) });
  const row = () => prisma.newsletterSubscriber.findUnique({ where: { email } });

  assert.equal((await join("not-an-address")).status, 400);

  mail = 500;
  assert.equal((await join(email)).status, 502, "a failed send is reported, not hidden");
  mail = 200;
  assert.equal((await join(` ${email.toUpperCase()} `)).status, 202, "and can be tried again at once");
  let saved = await row();
  assert.equal(saved.status, "pending");
  const token = linkToken("confirm", saved.id);
  assert.ok(calls.at(-1).body.text.includes(`/api/public/newsletter/confirm/${token}`));

  const emails = () => calls.filter((c) => c.url.endsWith("/emails")).length;
  const n = emails();
  assert.equal((await join(email)).status, 202);
  assert.equal(emails(), n, "asking again soon doesn't send another email");

  assert.equal((await fetch(`${base}/confirm/${token}`)).status, 200);
  assert.equal((await row()).status, "pending", "a mail scanner opening the link confirms nothing");
  assert.equal((await fetch(`${base}/confirm/${saved.id}.forged`, { method: "POST" })).status, 400);
  assert.equal((await fetch(`${base}/confirm/${linkToken("unsubscribe", saved.id)}`, { method: "POST" })).status, 400, "a link does one thing only");

  contacts = 401;
  assert.equal((await fetch(`${base}/confirm/${token}`, { method: "POST" })).status, 200);
  saved = await row();
  assert.equal(saved.status, "confirmed");
  assert.equal(saved.resendSyncedAt, null, "kept, and waiting, when Resend refuses");

  contacts = 201;
  await newsletterUpkeep();
  assert.ok((await row()).resendSyncedAt);
  assert.ok(calls.some((c) => c.url === "https://api.resend.com/contacts" && c.method === "POST" && c.body.email === email && c.body.unsubscribed === false));

  const bye = await fetch(`${base}/unsubscribe/${linkToken("unsubscribe", saved.id)}`, { method: "POST" });
  assert.equal(bye.status, 200);
  assert.equal((await row()).status, "unsubscribed");
  assert.deepEqual([calls.at(-1).method, calls.at(-1).body.unsubscribed], ["PATCH", true]);
});
