/**
 * An S3-compatible bucket, configured by <PREFIX>_BUCKET, <PREFIX>_ENDPOINT,
 * <PREFIX>_REGION, <PREFIX>_ACCESS_KEY_ID and <PREFIX>_SECRET_ACCESS_KEY.
 * Returns null when the bucket isn't configured.
 */
import {
  S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, ListObjectsV2Command,
} from "@aws-sdk/client-s3";

export function bucketFrom(prefix, env = process.env) {
  const v = (name) => (env[`${prefix}_${name}`] ?? "").trim();
  const Bucket = v("BUCKET");
  if (!Bucket) return null;
  const missing = ["ACCESS_KEY_ID", "SECRET_ACCESS_KEY"].filter((n) => !v(n));
  if (missing.length) throw new Error(`${prefix}_BUCKET is set but ${missing.map((n) => `${prefix}_${n}`).join(" and ")} is missing`);
  const client = new S3Client({
    region: v("REGION") || "auto",
    endpoint: v("ENDPOINT") || undefined,
    forcePathStyle: v("PATH_STYLE") === "true",
    credentials: { accessKeyId: v("ACCESS_KEY_ID"), secretAccessKey: v("SECRET_ACCESS_KEY") },
    // Not every S3-compatible service accepts the newer checksum headers.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 1,
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 60_000 },
  });
  return {
    name: Bucket,
    endpoint: v("ENDPOINT") || null,
    /** `open` makes a fresh body, so a failed upload can be tried again from the start. */
    async put(Key, open, ContentLength) {
      for (let attempt = 1; ; attempt += 1) {
        try { await client.send(new PutObjectCommand({ Bucket, Key, Body: open(), ContentLength })); return; }
        catch (e) {
          const status = e.$metadata?.httpStatusCode;
          if (attempt === 3 || (status >= 400 && status < 500 && status !== 429)) throw e;
          await new Promise((r) => setTimeout(r, attempt * 400));
        }
      }
    },
    get: (Key, { range, ifNoneMatch, headOnly, signal } = {}) => client.send(
      new (headOnly ? HeadObjectCommand : GetObjectCommand)({ Bucket, Key, Range: range, IfNoneMatch: ifNoneMatch }), { abortSignal: signal },
    ),
    remove: (Key) => client.send(new DeleteObjectCommand({ Bucket, Key })),
    /** Every object as { key, size, modified }. */
    async list(Prefix) {
      const out = [];
      let ContinuationToken;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket, Prefix, ContinuationToken }));
        for (const o of page.Contents ?? []) out.push({ key: o.Key, size: o.Size, modified: o.LastModified });
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (ContinuationToken);
      return out;
    },
    /** Can the bucket be reached with these credentials? Throws if not. */
    check: (signal) => client.send(new ListObjectsV2Command({ Bucket, MaxKeys: 1 }), { abortSignal: signal }),
  };
}
