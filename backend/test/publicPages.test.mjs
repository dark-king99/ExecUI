import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import express from "express";
import { PAGE_META } from "../../frontend/src/lib/pageMeta.js";
import publicPages, { PUBLIC_PAGES, UNLISTED_PAGES } from "../src/lib/publicPages.js";

const saved = { SITE_URL: process.env.SITE_URL, FRONTEND_URL: process.env.FRONTEND_URL };
let server;
before(async () => {
  server = express().use(publicPages).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
});
after(() => {
  for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  server.close();
});

const configure = (site, app) => { process.env.SITE_URL = site; process.env.FRONTEND_URL = app; };
const get = (path, host) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port: server.address().port, path, headers: { host }, agent: false }, (res) => {
    let body = "";
    res.on("data", (d) => { body += d; });
    res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], location: res.headers.location, body }));
  }).on("error", reject);
});
const locs = (xml) => [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);

test("the website's sitemap lists every public page on the website's address", async () => {
  configure("https://site.test/", "https://app.site.test");
  for (const host of ["site.test", "www.site.test"]) {
    const res = await get("/sitemap.xml", host);
    assert.equal(res.status, 200);
    assert.match(res.type, /application\/xml/);
    assert.deepEqual(locs(res.body), PUBLIC_PAGES.map((p) => `https://site.test${p}`));
  }
  const robots = await get("/robots.txt", "site.test");
  assert.match(robots.type, /text\/plain/);
  assert.match(robots.body, /^Sitemap: https:\/\/site\.test\/sitemap\.xml$/m);
  assert.doesNotMatch(robots.body, /^Disallow: \/$/m);
});

test("the workspace domain stays out of search engines", async () => {
  configure("https://site.test", "https://app.site.test");
  assert.equal((await get("/sitemap.xml", "app.site.test")).status, 404);
  assert.match((await get("/robots.txt", "app.site.test")).body, /^Disallow: \/$/m);
});

test("with one domain, that domain is the website", async () => {
  configure("", "https://only.test");
  assert.equal(locs((await get("/sitemap.xml", "only.test")).body)[0], "https://only.test/");
});

test("every page the website serves is either listed or deliberately left out", () => {
  const src = fs.readFileSync(new URL("../../frontend/src/lib/domains.js", import.meta.url), "utf8");
  const sitePaths = JSON.parse(src.match(/SITE_PATHS = (\[.*?\]);/s)[1]);
  assert.deepEqual([...PUBLIC_PAGES, ...UNLISTED_PAGES].sort(), sitePaths.sort());
});

test("every listed page has its own title and description", () => {
  assert.deepEqual(Object.keys(PAGE_META).sort(), [...PUBLIC_PAGES].sort());
  for (const key of ["title", "description"]) {
    assert.equal(new Set(Object.values(PAGE_META).map((m) => m[key])).size, PUBLIC_PAGES.length);
  }
});

test("the earlier tab icon's address leads to the current icon", async () => {
  const res = await get("/favicon.svg", "site.test");
  assert.equal(res.status, 301);
  assert.equal(res.location, "/favicon.png");
  assert.ok(fs.existsSync(new URL("../../frontend/public/favicon.png", import.meta.url)));
});
