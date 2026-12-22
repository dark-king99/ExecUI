/** A small in-memory S3 for tests: put, get (with ranges), head, delete, list. */
import http from "node:http";

export async function fakeS3() {
  const objects = new Map(); // "bucket/key" → { body, modified }
  const state = { down: false };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (state.down) { res.writeHead(503).end(); return; }
    const url = new URL(req.url, "http://x");
    const name = decodeURIComponent(url.pathname.slice(1));
    const [bucket, ...rest] = name.split("/");
    if (!rest.join("/")) {
      const prefix = url.searchParams.get("prefix") ?? "";
      const rows = [...objects].filter(([k]) => k.startsWith(`${bucket}/${prefix}`))
        .map(([k, o]) => `<Contents><Key>${k.slice(bucket.length + 1)}</Key><Size>${o.body.length}</Size><LastModified>${o.modified.toISOString()}</LastModified></Contents>`);
      res.writeHead(200, { "Content-Type": "application/xml" }).end(`<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${rows.join("")}</ListBucketResult>`);
      return;
    }
    if (req.method === "PUT") { objects.set(name, { body: Buffer.concat(chunks), modified: new Date() }); res.writeHead(200, { ETag: '"e"' }).end(); return; }
    if (req.method === "DELETE") { objects.delete(name); res.writeHead(204).end(); return; }
    const o = objects.get(name);
    if (!o) { res.writeHead(404, { "Content-Type": "application/xml" }).end(req.method === "HEAD" ? "" : "<Error><Code>NoSuchKey</Code></Error>"); return; }
    const head = { ETag: '"e"', "Last-Modified": o.modified.toUTCString(), "Accept-Ranges": "bytes" };
    if (req.headers["if-none-match"] === '"e"') { res.writeHead(304, head).end(); return; }
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    const body = m ? o.body.subarray(+m[1], m[2] ? +m[2] + 1 : undefined) : o.body;
    if (m) head["Content-Range"] = `bytes ${m[1]}-${+m[1] + body.length - 1}/${o.body.length}`;
    res.writeHead(m ? 206 : 200, { ...head, "Content-Length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  return {
    objects, state, endpoint,
    env: (prefix, bucket) => ({ [`${prefix}_BUCKET`]: bucket, [`${prefix}_ENDPOINT`]: endpoint, [`${prefix}_PATH_STYLE`]: "true", [`${prefix}_ACCESS_KEY_ID`]: "test", [`${prefix}_SECRET_ACCESS_KEY`]: "test" }),
    close: () => { server.closeAllConnections(); server.close(); },
  };
}
