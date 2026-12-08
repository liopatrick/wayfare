import { describe, expect, it, vi } from "vitest";
import { MAP_CACHE, clearSavedMaps, saveMapArea, savedMapStatus, type CacheStorageLike } from "./offlineMap";

const STYLE = {
  sprite: "https://m.test/sp/ofm",
  glyphs: "https://m.test/fonts/{fontstack}/{range}.pbf",
  sources: { v: { type: "vector", url: "https://m.test/planet" } },
  layers: [{ layout: { "text-font": ["Noto Sans Regular"] } }],
};
const TILEJSON = { tiles: ["https://m.test/planet/v1/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14 };
const BOUNDS = { west: -9.2, east: -9.1, south: 38.7, north: 38.75 };

function fakeCaches() {
  const store = new Map<string, Response>();
  const caches: CacheStorageLike = {
    open: async () => ({
      put: async (u, r) => void store.set(u, r),
      match: async (u) => store.get(u)?.clone(),
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (u) => store.delete(u),
    }),
  };
  return { store, caches };
}

function fakeFetch(opts: { fail?: (u: string) => boolean; calls?: string[] } = {}) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    opts.calls?.push(url);
    if (opts.fail?.(url)) return new Response("no", { status: 500 });
    if (url.endsWith("/styles/liberty")) return new Response(JSON.stringify(STYLE), { status: 200 });
    if (url === "https://m.test/planet") return new Response(JSON.stringify(TILEJSON), { status: 200 });
    return new Response("bytes:" + url, { status: 200 });
  }) as unknown as typeof fetch;
}

const base = { bounds: BOUNDS, styleUrl: "https://m.test/styles/liberty" };

describe("saveMapArea", () => {
  it("saves the style, tile index, sprites, fonts and tiles, with progress", async () => {
    const { store, caches } = fakeCaches();
    const progress: number[] = [];
    const r = await saveMapArea({ ...base, caches, fetchImpl: fakeFetch(), onProgress: (p) => progress.push(p.done) });
    if (!r.ok) throw new Error(r.error);
    expect(store.has("https://m.test/styles/liberty")).toBe(true);
    expect(store.has("https://m.test/planet")).toBe(true);
    expect(store.has("https://m.test/sp/ofm.png")).toBe(true);
    expect(store.has("https://m.test/fonts/Noto%20Sans%20Regular/0-255.pbf")).toBe(true);
    expect(store.has("https://m.test/planet/v1/14/7776/6277.pbf")).toBe(true);
    expect(store.size).toBe(r.plan.urls.length);
    expect(progress.at(-1)).toBe(r.plan.urls.length);
    expect(await savedMapStatus(r.plan, caches)).toEqual({ have: r.plan.urls.length, total: r.plan.urls.length });
  });

  it("skips files already saved, so a re-run downloads nothing", async () => {
    const { caches } = fakeCaches();
    await saveMapArea({ ...base, caches, fetchImpl: fakeFetch() });
    const calls: string[] = [];
    const r = await saveMapArea({ ...base, caches, fetchImpl: fakeFetch({ calls }) });
    if (!r.ok) throw new Error(r.error);
    expect(r.saved).toBe(0);
    expect(r.skipped).toBe(r.plan.urls.length);
    // only the two planning requests (style + tile index), no tiles
    expect(calls.filter((u) => u.endsWith(".pbf") && u.includes("/v1/"))).toEqual([]);
  });

  it("never caches error responses and tolerates a few missing tiles", async () => {
    const { store, caches } = fakeCaches();
    const r = await saveMapArea({ ...base, caches, fetchImpl: fakeFetch({ fail: (u) => u.includes("/14/7776/6277") }) });
    if (!r.ok) throw new Error(r.error);
    expect(r.failed).toBe(1);
    expect(store.has("https://m.test/planet/v1/14/7776/6277.pbf")).toBe(false);
  });

  it("reports failure when much of the map can't be downloaded", async () => {
    const { caches } = fakeCaches();
    const r = await saveMapArea({ ...base, caches, fetchImpl: fakeFetch({ fail: (u) => u.includes("/v1/") }) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/part of the map/);
  });

  it("explains when the map server is unreachable (offline) and when the area is too big", async () => {
    const { caches } = fakeCaches();
    const offline = vi.fn(async () => { throw new TypeError("offline"); }) as unknown as typeof fetch;
    const a = await saveMapArea({ ...base, caches, fetchImpl: offline });
    expect(a).toMatchObject({ ok: false });
    if (!a.ok) expect(a.error).toMatch(/internet/);
    const huge = await saveMapArea({ ...base, bounds: { west: -150, east: 150, south: -60, north: 60 }, caches, fetchImpl: fakeFetch() });
    if (huge.ok) throw new Error("should not fit");
    expect(huge.error).toMatch(/too large/);
  });

  it("stops when cancelled and keeps what was saved", async () => {
    const { store, caches } = fakeCaches();
    const ctl = new AbortController();
    const f = fakeFetch();
    const r = await saveMapArea({ ...base, caches, fetchImpl: f, signal: ctl.signal, concurrency: 1, onProgress: (p) => { if (p.done === 3) ctl.abort(); } });
    expect(r).toMatchObject({ ok: false, cancelled: true });
    expect(store.size).toBeGreaterThanOrEqual(3);
    expect(store.size).toBeLessThan(10);
  });

  it("clears the saved maps cache by name", async () => {
    const del = vi.fn().mockResolvedValue(true);
    await clearSavedMaps({ delete: del });
    expect(del).toHaveBeenCalledWith(MAP_CACHE);
  });
});
