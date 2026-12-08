import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { buildPlan, planEntry, renderSw } from "../scripts/sw-plan.mjs";
import { offlineMessage, requestPersistentStorage, watchForUpdate } from "../lib/pwa";

const template = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "sw.template.js"), "utf8");

describe("precache plan", () => {
  it("maps html files to clean routes and skips sw, rsc payloads and source maps", () => {
    expect(planEntry("index.html")).toEqual(["/index.html", "/"]);
    expect(planEntry("trip.html")).toEqual(["/trip.html", "/trip"]);
    expect(planEntry("import\\index.html")).toEqual(["/import/index.html", "/import"]);
    expect(planEntry("404.html")).toEqual(["/404.html", "/404.html"]);
    expect(planEntry("_next/static/chunks/a.js")).toEqual(["/_next/static/chunks/a.js", "/_next/static/chunks/a.js"]);
    expect(planEntry("icons/icon-192.png")).toEqual(["/icons/icon-192.png", "/icons/icon-192.png"]);
    for (const skip of ["sw.js", "trip.txt", "index.txt", "_next/static/chunks/a.js.map"]) expect(planEntry(skip)).toBeNull();
  });

  it("is deterministic regardless of input order, and the version changes with any content change", () => {
    const a = { path: "index.html", hash: "1" }, b = { path: "a.js", hash: "2" };
    expect(buildPlan([a, b])).toEqual(buildPlan([b, a]));
    expect(buildPlan([a, b]).version).not.toBe(buildPlan([a, { ...b, hash: "3" }]).version);
    expect(buildPlan([a, b]).version).not.toBe(buildPlan([a]).version);
  });

  it("fills the template and refuses a template that lost its placeholders", () => {
    const plan = buildPlan([{ path: "index.html", hash: "1" }]);
    const sw = renderSw(template, plan);
    expect(sw).not.toContain("__VERSION__");
    expect(sw).not.toContain("__PRECACHE__");
    expect(sw).toContain(plan.version);
    expect(() => renderSw("const x = 1;", plan)).toThrow(/placeholders/);
  });
});

// ---- Run the real worker in a sandbox -------------------------------------------------------

type Listener = (e: any) => void;

function makeWorld(files: Record<string, string>, opts: { online?: boolean } = {}) {
  const stores = new Map<string, Map<string, Response>>();
  const listeners: Record<string, Listener> = {};
  const state = { online: opts.online ?? true, skipWaiting: 0, claimed: 0, fetched: [] as string[] };
  const origin = "https://app.test";

  const cacheApi = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name)!;
      return {
        async put(k: string, r: Response) { m.set(k, r); },
        async match(k: string) { return m.get(k)?.clone(); },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(n: string) { return stores.delete(n); },
  };

  const fetchFn = async (input: string | { url: string }) => {
    const url = typeof input === "string" ? input : input.url;
    const abs = new URL(url, origin).href;
    state.fetched.push(abs);
    if (!abs.startsWith(origin) && state.online) return new Response("NETWORK:" + abs, { status: 200 });
    if (!state.online) throw new TypeError("offline");
    const path = new URL(abs).pathname;
    if (path in files) return new Response(files[path], { status: 200 });
    return new Response("nope", { status: 404 });
  };

  const self = {
    location: { origin },
    addEventListener: (t: string, cb: Listener) => { listeners[t] = cb; },
    skipWaiting: () => { state.skipWaiting++; },
    clients: { claim: async () => { state.claimed++; } },
  };

  const swSource = renderSw(template, { version: "v1", precache: Object.keys(files).map((p) => [p, p === "/index.html" ? "/" : p === "/trip.html" ? "/trip" : p]) as never });
  runInNewContext(swSource, { self, caches: cacheApi, fetch: fetchFn, Response, URL, Promise, Error, TypeError }, { filename: "sw.js" });

  const waitUntil = async (t: string, ev: any = {}) => {
    let p: Promise<unknown> | undefined;
    listeners[t]!({ ...ev, waitUntil: (x: Promise<unknown>) => { p = x; } });
    await p;
  };
  const request = async (url: string, init: { mode?: string; method?: string } = {}) => {
    let res: Promise<Response> | undefined;
    const req = { url: new URL(url, origin).href, method: init.method ?? "GET", mode: init.mode ?? "no-cors" };
    listeners.fetch!({ request: req, respondWith: (p: Promise<Response>) => { res = p; } });
    return res ? await res : undefined; // undefined = worker declined to handle it
  };
  return { state, stores, listeners, waitUntil, request, cacheApi, origin };
}

const FILES = {
  "/index.html": "HOME", "/trip.html": "TRIP", "/404.html": "NOTFOUND", "/_next/static/chunks/app.js": "JS", "/manifest.webmanifest": "{}",
};

describe("service worker", () => {
  it("precaches everything under a versioned cache on install, without skipWaiting", async () => {
    const w = makeWorld(FILES);
    await w.waitUntil("install");
    expect([...w.stores.keys()]).toEqual(["wayfare-v1"]);
    expect(w.stores.get("wayfare-v1")!.size).toBe(5);
    expect(w.state.skipWaiting).toBe(0);
  });

  it("install fails (so the old version keeps serving) if any file can't be fetched", async () => {
    // The list names /gone.js, but the server doesn't have it.
    const swSource = renderSw(template, { version: "v2", precache: [["/index.html", "/"], ["/gone.js", "/gone.js"]] });
    const listeners: Record<string, Listener> = {};
    runInNewContext(swSource, {
      self: { location: { origin: "https://app.test" }, addEventListener: (t: string, cb: Listener) => { listeners[t] = cb; } },
      caches: { open: async () => ({ put: async () => undefined, match: async () => undefined }) },
      fetch: async (u: string) => new Response("x", { status: u.includes("gone") ? 404 : 200 }),
      Response, URL, Promise, Error,
    });
    let p: Promise<unknown> | undefined;
    listeners.install!({ waitUntil: (x: Promise<unknown>) => { p = x; } });
    await expect(p).rejects.toThrow(/Precache failed/);
  });

  it("serves pages offline, ignoring the query string so one page serves every trip", async () => {
    const w = makeWorld(FILES);
    await w.waitUntil("install");
    w.state.online = false;
    expect(await (await w.request("/", { mode: "navigate" }))!.text()).toBe("HOME");
    expect(await (await w.request("/trip?id=abc-123", { mode: "navigate" }))!.text()).toBe("TRIP");
    expect(await (await w.request("/trip/?id=x", { mode: "navigate" }))!.text()).toBe("TRIP");
    expect(await (await w.request("/trip.html", { mode: "navigate" }))!.text()).toBe("TRIP");
  });

  it("serves assets from cache without touching the network", async () => {
    const w = makeWorld(FILES);
    await w.waitUntil("install");
    const before = w.state.fetched.length;
    expect(await (await w.request("/_next/static/chunks/app.js"))!.text()).toBe("JS");
    expect(w.state.fetched.length).toBe(before);
  });

  it("falls back to the 404 page for unknown offline navigations", async () => {
    const w = makeWorld(FILES);
    await w.waitUntil("install");
    w.state.online = false;
    expect(await (await w.request("/nope", { mode: "navigate" }))!.text()).toBe("NOTFOUND");
  });

  it("never intercepts cross-origin requests, non-GET requests or Next RSC fetches", async () => {
    const w = makeWorld(FILES);
    await w.waitUntil("install");
    expect(await w.request("https://api.open-meteo.com/v1/forecast?x=1")).toBeUndefined();
    expect(await w.request("https://api.frankfurter.dev/v1/latest")).toBeUndefined();
    expect(await w.request("https://nominatim.openstreetmap.org/search?q=x")).toBeUndefined();
    expect(await w.request("/trip", { method: "POST" })).toBeUndefined();
    expect(await w.request("/trip?_rsc=abc")).toBeUndefined();
  });

  it("answers saved map files from the map cache when offline, and falls through to the network otherwise", async () => {
    const w = makeWorld(FILES);
    await w.waitUntil("install");
    const tile = "https://tiles.openfreemap.org/planet/v/14/7776/6277.pbf";
    const maps = await w.cacheApi.open("wf-map-v1");
    await maps.put(tile, new Response("SAVED-TILE"));
    w.state.online = false;
    expect(await (await w.request(tile))!.text()).toBe("SAVED-TILE");
    // not saved + offline: handled by the worker, and fails like any offline fetch
    await expect(w.request("https://tiles.openfreemap.org/planet/v/14/1/1.pbf")).rejects.toThrow();
    w.state.online = true;
    expect(await (await w.request("https://tiles.openfreemap.org/planet/v/14/1/1.pbf"))!.text()).toContain("NETWORK:");
    // other hosts are still never intercepted
    expect(await w.request("https://tile.openstreetmap.org/1/1/1.png")).toBeUndefined();
  });

  it("keeps saved maps when a new app version activates", async () => {
    const w = makeWorld(FILES);
    const maps = await w.cacheApi.open("wf-map-v1");
    await maps.put("https://tiles.openfreemap.org/x", new Response("keep"));
    await w.waitUntil("install");
    await w.waitUntil("activate");
    expect(w.stores.has("wf-map-v1")).toBe(true);
    expect(w.stores.get("wf-map-v1")!.size).toBe(1);
  });

  it("on activate deletes only older wayfare caches and claims clients", async () => {
    const w = makeWorld(FILES);
    await w.cacheApi.open("wayfare-old");
    await w.cacheApi.open("someone-elses-cache");
    await w.waitUntil("install");
    await w.waitUntil("activate");
    expect([...w.stores.keys()].sort()).toEqual(["someone-elses-cache", "wayfare-v1"]);
    expect(w.state.claimed).toBe(1);
  });

  it("skips waiting only when the page asks", async () => {
    const w = makeWorld(FILES);
    w.listeners.message!({ data: "something else" });
    expect(w.state.skipWaiting).toBe(0);
    w.listeners.message!({ data: "SKIP_WAITING" });
    expect(w.state.skipWaiting).toBe(1);
  });
});

describe("pwa helpers", () => {
  it("requests persistent storage and handles missing/failing APIs", async () => {
    expect(await requestPersistentStorage(undefined)).toBe(false);
    expect(await requestPersistentStorage({})).toBe(false);
    const persist = vi.fn().mockResolvedValue(true);
    expect(await requestPersistentStorage({ persisted: async () => false, persist })).toBe(true);
    expect(persist).toHaveBeenCalled();
    const again = vi.fn();
    expect(await requestPersistentStorage({ persisted: async () => true, persist: again })).toBe(true);
    expect(again).not.toHaveBeenCalled();
    expect(await requestPersistentStorage({ persist: async () => { throw new Error("denied"); } })).toBe(false);
  });

  it("offers an update only when a controlling worker already existed", () => {
    const run = (hadController: boolean, waiting: object | null) => {
      const cbs: Record<string, () => void> = {};
      const worker = { state: "installing", addEventListener: (_: "statechange", cb: () => void) => { cbs.state = cb; } };
      const reg = { waiting, installing: worker, addEventListener: (_: "updatefound", cb: () => void) => { cbs.found = cb; } };
      const onReady = vi.fn();
      watchForUpdate(reg as never, hadController, onReady);
      cbs.found!(); worker.state = "installed"; (reg as { waiting: object | null }).waiting = { postMessage() {} }; cbs.state!();
      return onReady.mock.calls.length;
    };
    expect(run(true, null)).toBe(1);
    expect(run(false, null)).toBe(0); // first install: nothing to prompt
    expect(run(true, { postMessage() {} })).toBe(2); // already waiting at load + the new one
  });

  it("only shows the offline banner when offline", () => {
    expect(offlineMessage(true)).toBeUndefined();
    expect(offlineMessage(false)).toMatch(/offline/i);
  });
});
