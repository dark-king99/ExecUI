import express from "express";

/**
 * robots.txt and sitemap.xml.
 *
 * One server answers for the website and the workspace, so both files depend on
 * the hostname: only the website (SITE_URL) is meant for search engines.
 * With no separate website, the single domain is treated as the website.
 *
 * Also the address of an earlier tab icon, which search engines still ask for.
 */

/** Pages anyone can open and that search engines should list. */
export const PUBLIC_PAGES = ["/", "/signup", "/privacy", "/terms", "/refunds", "/acceptable-use", "/security"];

/** Open without signing in, but steps in a flow, personal links or duplicates. */
export const UNLISTED_PAGES = ["/home", "/onboarding", "/welcome", "/checkout"];
const NO_CRAWL = ["/onboarding", "/welcome", "/checkout", "/auth/", "/sso/", "/sign/", "/portal/"];

const originOf = (value) => { try { return new URL(value).origin; } catch { return null; } };
const hostOf = (origin) => new URL(origin).hostname;

function siteFor(req) {
  const app = originOf(process.env.FRONTEND_URL);
  const site = originOf(process.env.SITE_URL) || app || `${req.protocol}://${req.get("host")}`;
  const split = !!app && app !== site;
  const isSite = !split || [hostOf(site), `www.${hostOf(site)}`].includes(req.hostname);
  return { site, isSite };
}

const router = express.Router();

router.get("/robots.txt", (req, res) => {
  const { site, isSite } = siteFor(req);
  const lines = isSite
    ? ["User-agent: *", ...NO_CRAWL.map((p) => `Disallow: ${p}`), "", `Sitemap: ${site}/sitemap.xml`]
    : ["User-agent: *", "Disallow: /"];
  res.set("Cache-Control", "public, max-age=3600").type("text/plain").send(`${lines.join("\n")}\n`);
});

router.get("/sitemap.xml", (req, res) => {
  const { site, isSite } = siteFor(req);
  if (!isSite) return res.status(404).type("text/plain").send("Not found\n");
  const urls = PUBLIC_PAGES.map((p) => `  <url><loc>${site}${p}</loc></url>`).join("\n");
  res.set("Cache-Control", "public, max-age=3600").type("application/xml").send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
  );
});

router.get("/favicon.svg", (_req, res) => {
  res.set("Cache-Control", "public, max-age=86400").redirect(301, "/favicon.png");
});

export default router;
