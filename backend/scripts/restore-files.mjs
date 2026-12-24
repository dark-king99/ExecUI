/**
 * Copy uploaded files from the outside backup into the files bucket. Files
 * already there are skipped. Needs BACKUP_S3_*, BACKUP_ENCRYPTION_KEY and S3_*.
 *
 *   node scripts/restore-files.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { bucketFrom } from "../src/lib/bucket.js";
import { decryptTo } from "../src/lib/backupFile.js";

const from = bucketFrom("BACKUP_S3");
const to = bucketFrom("S3");
if (!from || !to) { console.error("Set the BACKUP_S3_* and S3_* settings first."); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "execui-files-"));
try {
  const have = new Set((await to.list()).map((o) => o.key));
  let copied = 0, skipped = 0;
  for (const { key } of await from.list("files/")) {
    const name = key.slice("files/".length);
    if (have.has(name)) { skipped += 1; continue; }
    const enc = path.join(dir, "in"), plain = path.join(dir, "out");
    await pipeline((await from.get(key)).Body, fs.createWriteStream(enc));
    await decryptTo(plain, enc);
    await to.put(name, () => fs.createReadStream(plain), fs.statSync(plain).size);
    copied += 1;
  }
  console.log(`${copied} restored, ${skipped} already there`);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
