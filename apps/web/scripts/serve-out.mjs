// Tiny static server for the exported site (`npm run preview`). Supports clean URLs (/new -> new.html).
// `--kill-switch` adds POST /__down: after that every request fails with 503, which lets you prove the
// service worker alone can serve the app (a real outage, without stopping the process).
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "out");
const argPort = process.argv.indexOf("--port");
const port = Number((argPort > 0 ? process.argv[argPort + 1] : undefined) ?? process.env.PORT ?? 3100);
const killSwitch = process.argv.includes("--kill-switch");
let down = false;
const hits = [];

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2",
};

function resolveFile(pathname) {
  const clean = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, "");
  const abs = join(out, clean);
  if (abs !== out && !abs.startsWith(out + sep)) return undefined; // block path traversal
  for (const c of [abs, abs + ".html", join(abs, "index.html")]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return undefined;
}

createServer((req, res) => {
  try {
    const { pathname } = new URL(req.url ?? "/", "http://x");
    if (killSwitch && pathname === "/__down") { down = req.method === "POST"; return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ down })); }
    if (killSwitch && pathname === "/__hits") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(hits.splice(0)));
    if (killSwitch) hits.push(`${req.method} ${req.url}${down ? " (refused)" : ""}`);
    if (down) return void res.writeHead(503).end("down");
    const file = resolveFile(pathname);
    const status = file ? 200 : 404;
    const target = file ?? join(out, "404.html");
    // sw.js must never be served from a stale HTTP cache, or updates won't be noticed.
    const cache = pathname === "/sw.js" ? "no-cache" : pathname.startsWith("/_next/static/") ? "public, max-age=31536000, immutable" : "no-cache";
    res.writeHead(status, { "content-type": TYPES[extname(target)] ?? "application/octet-stream", "cache-control": cache });
    res.end(readFileSync(target));
  } catch {
    res.writeHead(400).end("Bad request");
  }
}).listen(port, () => console.log(`Serving out/ at http://localhost:${port}${killSwitch ? " (kill switch on)" : ""}`));
