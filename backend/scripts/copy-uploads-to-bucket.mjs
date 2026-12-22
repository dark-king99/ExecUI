/**
 * Copy files from the upload folder into the bucket. Safe to run more than once:
 * files already there are skipped, and nothing is deleted.
 *
 *   node --env-file=.env scripts/copy-uploads-to-bucket.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { STORAGE_ROOT, bucket } from "../src/lib/storage.js";

if (!bucket) { console.error("Set S3_BUCKET and its keys first."); process.exit(1); }
const have = new Set((await bucket.list()).map((o) => o.key));
let copied = 0, skipped = 0;
for (const f of await fs.promises.readdir(STORAGE_ROOT, { withFileTypes: true })) {
  if (!f.isFile() || f.name.startsWith(".")) continue;
  if (have.has(f.name)) { skipped += 1; continue; }
  const file = path.join(STORAGE_ROOT, f.name);
  await bucket.put(f.name, () => fs.createReadStream(file), (await fs.promises.stat(file)).size);
  copied += 1;
}
console.log(`${copied} copied, ${skipped} already there`);
