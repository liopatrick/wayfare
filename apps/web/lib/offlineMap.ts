import { planOfflineMap, type Bounds, type OfflineMapPlan, type StyleLike, type TileJsonLike } from "@wayfare/core";

/** Same name the service worker reads. Not prefixed "wayfare-", so app updates never delete saved maps. */
export const MAP_CACHE = "wf-map-v1";
export const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

type CacheLike = {
  put(url: string, res: Response): Promise<void>;
  match(url: string): Promise<Response | undefined>;
  keys(): Promise<{ url: string }[]>;
  delete(url: string): Promise<boolean>;
};
export type CacheStorageLike = { open(name: string): Promise<CacheLike> };

export type SaveProgress = { done: number; total: number; failed: number };
export type SaveResult =
  | { ok: true; saved: number; skipped: number; failed: number; plan: Extract<OfflineMapPlan, { urls: string[] }> }
  | { ok: false; error: string; cancelled?: boolean };

async function getJson<T>(url: string, f: typeof fetch, signal?: AbortSignal): Promise<T> {
  const res = await f(url, { signal });
  if (!res.ok) throw new Error(`${res.status}`);
  return (await res.json()) as T;
}

/**
 * Download the style, tile index, sprites, fonts and tiles for `bounds` into the map cache.
 * Already-saved files are skipped, so re-running after a failure or an app update only fetches what's missing.
 */
export async function saveMapArea(opts: {
  bounds: Bounds; caches: CacheStorageLike; fetchImpl?: typeof fetch; signal?: AbortSignal;
  onProgress?: (p: SaveProgress) => void; concurrency?: number; cap?: number; styleUrl?: string;
}): Promise<SaveResult> {
  const f = opts.fetchImpl ?? fetch;
  const styleUrl = opts.styleUrl ?? STYLE_URL;
  let plan: OfflineMapPlan;
  try {
    const style = await getJson<StyleLike>(styleUrl, f, opts.signal);
    const vector = Object.values(style.sources ?? {}).find((s) => s.type === "vector");
    const tileJson = vector?.url ? await getJson<TileJsonLike>(vector.url, f, opts.signal) : { tiles: vector?.tiles };
    plan = planOfflineMap({ styleUrl, style, tileJson, bounds: opts.bounds, cap: opts.cap });
  } catch {
    if (opts.signal?.aborted) return { ok: false, error: "Cancelled.", cancelled: true };
    return { ok: false, error: "Couldn't reach the map server. Connect to the internet to save a map." };
  }
  if ("error" in plan) return { ok: false, error: plan.error };

  const cache = await opts.caches.open(MAP_CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  const todo = plan.urls.filter((u) => !have.has(u));
  const progress: SaveProgress = { done: 0, total: todo.length, failed: 0 };
  opts.onProgress?.({ ...progress });

  let next = 0;
  const worker = async () => {
    while (next < todo.length && !opts.signal?.aborted) {
      const url = todo[next++]!;
      try {
        const res = await f(url, { signal: opts.signal });
        // An error page must never be saved as if it were a tile.
        if (!res.ok) throw new Error(String(res.status));
        await cache.put(url, res);
      } catch {
        if (opts.signal?.aborted) return;
        progress.failed++;
      }
      progress.done++;
      opts.onProgress?.({ ...progress });
    }
  };
  // Modest concurrency keeps us a polite client of a free tile server.
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 6, todo.length || 1) }, worker));

  if (opts.signal?.aborted) return { ok: false, error: "Cancelled. Files saved so far are kept.", cancelled: true };
  // The style, tile index, and most tiles are all needed; a few missing tiles just leave blank squares.
  if (progress.failed > 0 && progress.failed >= todo.length * 0.25) {
    return { ok: false, error: `Only part of the map could be saved (${progress.failed} of ${todo.length} files failed). Try again.` };
  }
  return { ok: true, saved: progress.done - progress.failed, skipped: plan.urls.length - todo.length, failed: progress.failed, plan };
}

/** How many of this area's files are already saved. Cheap: reads cache keys only. */
export async function savedMapStatus(plan: Extract<OfflineMapPlan, { urls: string[] }>, caches: CacheStorageLike): Promise<{ have: number; total: number }> {
  const cache = await caches.open(MAP_CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  return { have: plan.urls.filter((u) => have.has(u)).length, total: plan.urls.length };
}

export async function clearSavedMaps(caches: { delete(name: string): Promise<boolean> }): Promise<void> {
  await caches.delete(MAP_CACHE);
}

/** Approximate size from the cache, for the "x MB saved" label. Uses blobs, so it reads every saved file once. */
export async function savedMapBytes(caches: CacheStorageLike): Promise<number> {
  const cache = await caches.open(MAP_CACHE);
  let n = 0;
  for (const r of await cache.keys()) n += (await (await cache.match(r.url))?.clone().blob())?.size ?? 0;
  return n;
}
