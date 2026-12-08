import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { json, verifyEnquiry } from "./enquiry-core.mjs";

// Only a directory containing the rendered preview is mounted here.
const root = await realpath(process.env.ENQUIRY_PUBLIC_DIR || "/public");
const port = Number(process.env.PORT || 4012);
const clients = new Map();
const WINDOW_MS = 60_000;
const TYPES = {
  ".css": "text/css", ".gif": "image/gif", ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon", ".jpeg": "image/jpeg", ".jpg": "image/jpeg",
  ".js": "text/javascript", ".json": "application/json", ".png": "image/png",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".woff": "font/woff",
  ".woff2": "font/woff2", ".xml": "application/xml"
};

function limited(address) {
  const now = Date.now();
  for (const [key, entry] of clients) if (entry.until <= now) clients.delete(key);
  let entry = clients.get(address);
  if (!entry) {
    if (clients.size >= 512) return true;
    entry = { count: 0, until: now + WINDOW_MS };
    clients.set(address, entry);
  }
  return ++entry.count > 16;
}

async function servePage(incoming, outgoing, url) {
  if (incoming.method !== "GET" && incoming.method !== "HEAD") {
    outgoing.writeHead(405, { Allow: "GET, HEAD" }).end(); return;
  }
  const path = decodeURIComponent(url.pathname);
  if (path.includes("\\") || path.includes("\0") || path.split("/").some(part => part.startsWith("."))) {
    outgoing.writeHead(404).end(); return;
  }
  let file = resolve(root, "." + path);
  if ((await stat(file)).isDirectory()) file = join(file, "index.html");
  file = await realpath(file);
  if (!file.startsWith(root + sep)) { outgoing.writeHead(404).end(); return; }
  const info = await stat(file);
  if (!info.isFile()) { outgoing.writeHead(404).end(); return; }
  outgoing.writeHead(200, {
    "Content-Type": TYPES[extname(file).toLowerCase()] || "application/octet-stream",
    "Content-Length": info.size, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"
  });
  if (incoming.method === "HEAD") outgoing.end();
  else await pipeline(createReadStream(file), outgoing);
}

const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (incoming, outgoing) => {
  try {
    const url = new URL("http://" + incoming.headers.host);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.port !== String(port) ||
        !incoming.url.startsWith("/") || incoming.url.startsWith("//")) {
      outgoing.writeHead(400).end(); return;
    }
    const target = new URL(incoming.url, url);
    if (target.origin !== url.origin) { outgoing.writeHead(400).end(); return; }
    if (target.pathname !== "/api/enquiry-check") {
      await servePage(incoming, outgoing, target); return;
    }
    let response;
    if (limited(incoming.socket.remoteAddress)) {
      response = json(429, { ok: false, error: "rate_limited" }, { "Retry-After": "60" });
    } else {
      const init = { method: incoming.method, headers: incoming.headers };
      if (incoming.method === "POST") {
        init.body = Readable.toWeb(incoming);
        init.duplex = "half";
      }
      response = await verifyEnquiry(new Request(target, init), process.env, { allowLoopback: true });
    }
    incoming.resume();
    outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
  } catch {
    if (!outgoing.headersSent) outgoing.writeHead(404);
    outgoing.end();
  }
});

server.listen(port, process.env.ENQUIRY_BIND || "127.0.0.1");
