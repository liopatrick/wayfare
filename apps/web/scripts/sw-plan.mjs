import { createHash } from "node:crypto";

/** Map a file path (relative to the export dir) to [fetchUrl, cacheKey], or null if it shouldn't be precached. */
export function planEntry(rel) {
  const p = rel.split("\\").join("/");
  // .txt are Next's RSC payloads (the app falls back to full page loads offline); .map are source maps.
  // Only the unversioned MapLibre worker is used; skip leftovers from older copy scripts.
  const staleMapFile = p.startsWith("maplibre/") && p !== "maplibre/maplibre-gl-worker.mjs";
  if (p === "sw.js" || staleMapFile || p.endsWith(".txt") || p.endsWith(".map")) return null;
  if (p === "404.html") return ["/404.html", "/404.html"];
  if (p.endsWith(".html")) {
    const route = p === "index.html" ? "/" : p.endsWith("/index.html") ? "/" + p.slice(0, -"/index.html".length) : "/" + p.slice(0, -".html".length);
    return ["/" + p, route];
  }
  return ["/" + p, "/" + p];
}

/**
 * files: [{ path, hash }] relative to the export dir.
 * Returns the sorted precache list and a version that changes whenever any file's content or path does.
 */
export function buildPlan(files) {
  const rows = [];
  for (const f of files) {
    const e = planEntry(f.path);
    if (e) rows.push({ entry: e, hash: f.hash });
  }
  rows.sort((a, b) => (a.entry[0] < b.entry[0] ? -1 : a.entry[0] > b.entry[0] ? 1 : 0));
  const version = createHash("sha256").update(JSON.stringify(rows.map((r) => [...r.entry, r.hash]))).digest("hex").slice(0, 12);
  return { precache: rows.map((r) => r.entry), version };
}

/** Fill the template's placeholders. Throws if the template has changed shape, so a broken build can't ship silently. */
export function renderSw(template, plan) {
  if (!template.includes('"__VERSION__"') || !template.includes("__PRECACHE__")) throw new Error("Service worker template is missing its placeholders");
  return template.split('"__VERSION__"').join(JSON.stringify(plan.version)).split("__PRECACHE__").join(JSON.stringify(plan.precache));
}
