/**
 * What browsers and a CDN (Cloudflare) may keep, and who is really calling when
 * a CDN sits in front.
 *
 *   /assets/*            the file name changes with its content → a year
 *   logos, video, icons  same name may be replaced → a day
 *   HTML pages           always re-checked, so a release shows at once
 *   avatars and logos    public uploads, name never reused → 7 days
 *   other uploads        may be company documents → the browser only, no CDN
 *   /api answers         belong to one person → the browser only, re-checked
 */
import { BlockList, isIPv6 } from "node:net";
import path from "node:path";

export const FOREVER = "public, max-age=31536000, immutable";
const A_DAY = "public, max-age=86400, stale-while-revalidate=604800";
const RECHECK = "no-cache";
const PRIVATE = "private, no-cache";

/** `setHeaders` for the built website. */
export function siteHeaders(res, file) {
  if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", FOREVER);
  else if (file.endsWith(".html")) res.setHeader("Cache-Control", RECHECK);
  else res.setHeader("Cache-Control", A_DAY);
}

/** `setHeaders` for uploaded files. Avatars and organization logos are "avatar-…". */
export function uploadHeaders(res, file) {
  const scope = path.basename(file).startsWith("avatar-") ? "public" : "private";
  res.setHeader("Cache-Control", `${scope}, max-age=604800, immutable`);
}

/** Default for API answers; a route that is the same for everyone can override it. */
export function privateByDefault(_req, res, next) {
  res.setHeader("Cache-Control", PRIVATE);
  next();
}

// https://www.cloudflare.com/ips/
const CLOUDFLARE = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
  "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
  "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
  "2a06:98c0::/29", "2c0f:f248::/32",
];
const cloudflare = new BlockList();
for (const range of CLOUDFLARE) {
  const [address, bits] = range.split("/");
  cloudflare.addSubnet(address, Number(bits), isIPv6(address) ? "ipv6" : "ipv4");
}
export const isCloudflare = (ip) => {
  const address = String(ip ?? "").replace(/^::ffff:/, "");
  try { return cloudflare.check(address, isIPv6(address) ? "ipv6" : "ipv4"); } catch { return false; }
};

/**
 * Express "trust proxy". The platform's own proxy (hop 0) is always trusted.
 * The hop before it is trusted only if it really is Cloudflare, so client
 * addresses are right with or without the CDN, and a caller who goes around it
 * can't invent one. Sign-in limits and the payment webhook rely on this.
 */
export const trustProxy = (address, hop) => hop === 0 || (hop === 1 && isCloudflare(address));
