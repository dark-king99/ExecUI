/**
 * Uploaded files (avatars, documents, videos). They are kept out of the
 * database, which stores only their address, /api/uploads/<key>.
 *
 * Two places, chosen by configuration:
 *
 *   S3_BUCKET set   an S3-compatible bucket, shared by every copy of the server
 *                   and unaffected by deployments. Use this in production.
 *   not set         the folder STORAGE_DIR on this machine. Fine for development;
 *                   on a host with temporary disks, files vanish at each deploy.
 *
 * The address of a file is the same either way, so files can be moved into a
 * bucket (scripts/copy-uploads-to-bucket.mjs) without changing any record. With a
 * bucket set, a file found only in the folder is still served.
 */
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { Readable } from "node:stream";
import { fileURLToPath } from "url";
import { bucketFrom } from "./bucket.js";
import { log } from "./logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const STORAGE_ROOT = process.env.STORAGE_DIR || path.resolve(__dirname, "../../storage/uploads");
export const PUBLIC_BASE = "/api/uploads";

fs.mkdirSync(STORAGE_ROOT, { recursive: true });

export const bucket = bucketFrom("S3");
export const storageKind = () => (bucket ? "bucket" : "folder");

/** Generate a collision-resistant object key, preserving the file extension. */
export function objectKey(originalName, prefix = "file") {
  const ext = path.extname(originalName || "").toLowerCase().slice(0, 12).replace(/[^.a-z0-9]/g, "");
  const id = crypto.randomBytes(8).toString("hex");
  return `${prefix}-${Date.now()}-${id}${ext}`;
}

/** Public URL for a stored object key. */
export function urlFor(key) {
  return `${PUBLIC_BASE}/${key}`;
}

/** Absolute filesystem path for a stored object key. */
export function pathFor(key) {
  return path.join(STORAGE_ROOT, path.basename(key));
}

const keyOf = (urlOrKey) => path.basename(String(urlOrKey).replace(/^.*\/uploads\//, ""));

/** Copy a file that was just written to the folder into the bucket, if there is one. */
export async function keep(key) {
  if (!bucket) return;
  const file = pathFor(key);
  const { size } = await fs.promises.stat(file);
  await bucket.put(key, () => fs.createReadStream(file), size);
}

/** Remove this machine's working copy once the bucket has the file. */
export function dropWorkingCopy(key) {
  if (bucket) fs.promises.unlink(pathFor(key)).catch(() => {});
}

/** Store bytes the server made itself. */
export async function save(key, buffer) {
  if (bucket) await bucket.put(key, () => buffer, buffer.length);
  else await fs.promises.writeFile(pathFor(key), buffer);
}

/** Read a stored file as a stream, wherever it is. Throws if it is missing. */
export async function openRead(urlOrKey) {
  const key = keyOf(urlOrKey);
  const local = await fs.promises.stat(pathFor(key)).catch(() => null);
  if (local || !bucket) return fs.createReadStream(pathFor(key));
  return (await bucket.get(key)).Body;
}

/** Best-effort delete of a previously stored object (accepts a key or a public URL). */
export function remove(urlOrKey) {
  if (!urlOrKey) return;
  const key = keyOf(urlOrKey);
  fs.promises.unlink(pathFor(key)).catch(() => {});
  bucket?.remove(key).catch((e) => log.warn("stored_file_delete_failed", { key, error: e.message }));
}

/** Express handler for /api/uploads/<key>, after the folder has been tried. */
export function serveFromBucket(setHeaders) {
  return async (req, res, next) => {
    if (!bucket || !["GET", "HEAD"].includes(req.method)) return next();
    let key;
    try { key = decodeURIComponent(req.path.slice(1)); } catch { return next(); }
    if (!key || key !== path.basename(key)) return next();
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    try {
      const file = await bucket.get(key, {
        range: req.headers.range, ifNoneMatch: req.headers["if-none-match"], headOnly: req.method === "HEAD", signal: abort.signal,
      });
      setHeaders(res, key);
      res.type(path.extname(key) || "application/octet-stream");
      res.setHeader("Accept-Ranges", "bytes");
      if (file.ETag) res.setHeader("ETag", file.ETag);
      if (file.LastModified) res.setHeader("Last-Modified", file.LastModified.toUTCString());
      if (file.ContentLength !== undefined) res.setHeader("Content-Length", file.ContentLength);
      if (file.ContentRange) { res.status(206); res.setHeader("Content-Range", file.ContentRange); }
      if (req.method === "HEAD") return res.end();
      return Readable.from(file.Body).on("error", () => res.destroy()).pipe(res);
    } catch (e) {
      if (abort.signal.aborted) return undefined;
      const status = e.$metadata?.httpStatusCode;
      if (status === 304) return res.status(304).end();
      if (status === 416) return res.status(416).end();
      if (status === 404) return next();
      log.error("stored_file_read_failed", { key, error: e.message });
      return res.status(503).json({ message: "This file can't be reached right now. Please try again shortly." });
    }
  };
}
