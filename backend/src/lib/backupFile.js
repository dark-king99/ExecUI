/**
 * Encrypted backup files. Needs only BACKUP_ENCRYPTION_KEY, so a backup can be
 * opened on any computer with this repository.
 *
 * Layout: "EXUIBK1\0", 12-byte IV, AES-256-GCM ciphertext, 16-byte tag.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const MAGIC = Buffer.from("EXUIBK1\0");
const TAG = 16;
const key = () => crypto.createHash("sha256").update(process.env.BACKUP_ENCRYPTION_KEY.trim()).digest();

export async function encryptTo(file, source) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const hash = crypto.createHash("sha256");
  let size = 0;
  const frame = new Transform({
    construct(cb) { this.push(Buffer.concat([MAGIC, iv])); cb(); },
    transform(chunk, _e, cb) { cb(null, chunk); },
    flush(cb) { this.push(cipher.getAuthTag()); cb(); },
  });
  const measure = new Transform({ transform(chunk, _e, cb) { hash.update(chunk); size += chunk.length; cb(null, chunk); } });
  await pipeline(source, cipher, frame, measure, fs.createWriteStream(file, { mode: 0o600 }));
  return { size, sha256: hash.digest("hex") };
}

/** Decrypts into `out`. Throws if a single byte was changed or the key is wrong. */
export async function decryptTo(out, file) {
  const { size } = await fs.promises.stat(file);
  const fh = await fs.promises.open(file, "r");
  const head = Buffer.alloc(MAGIC.length + 12);
  const tag = Buffer.alloc(TAG);
  try {
    if (size < head.length + TAG) throw new Error("The backup file is too short");
    await fh.read(head, 0, head.length, 0);
    await fh.read(tag, 0, TAG, size - TAG);
  } finally { await fh.close(); }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("This isn't an ExecUI backup file");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), head.subarray(MAGIC.length));
  decipher.setAuthTag(tag);
  const body = size === head.length + TAG ? Readable.from([]) : fs.createReadStream(file, { start: head.length, end: size - TAG - 1 });
  await pipeline(body, decipher, fs.createWriteStream(out, { mode: 0o600 }));
}
