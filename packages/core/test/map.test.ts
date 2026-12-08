import { describe, expect, it } from "vitest";
import {
  boundsOf, buildMapData, countTiles, dayColor, expandBounds, fillTileUrl, lonLatToTile, planTiles, tilesForBounds, tripBounds,
  lisbonItems, type Item,
} from "../src";

const mk = (id: string, startTs: string, extra: Partial<Item> = {}): Item => ({
  id, tripId: "t", type: "activity", title: id, startTs, endTs: startTs, source: "manual", updatedAt: "x", ...extra,
});

describe("buildMapData", () => {
  it("numbers stops per day in time order, skips unlocated items, and reports what's missing", () => {
    const items = [
      mk("b", "2027-04-10T13:00", { lat: 2, lon: 2 }),
      mk("a", "2027-04-10T09:00", { lat: 1, lon: 1 }),
      mk("n", "2027-04-10T11:00"), // no coordinates
      mk("f", "2027-04-10T12:00", { type: "free" }), // free blocks never need a place
      mk("c", "2027-04-11T09:00", { lat: 3, lon: 3 }),
    ];
    const d = buildMapData(items, ["2027-04-10", "2027-04-11"]);
    expect(d.points.map((p) => [p.id, p.day, p.order])).toEqual([["a", "2027-04-10", 1], ["b", "2027-04-10", 2], ["c", "2027-04-11", 1]]);
    expect(d.unlocated.map((i) => i.id)).toEqual(["n"]);
  });

  it("draws a route only for days with 2+ stops, lon/lat ordered, and keeps day colours stable", () => {
    const d = buildMapData([mk("a", "2027-04-10T09:00", { lat: 1, lon: 5 }), mk("b", "2027-04-10T10:00", { lat: 2, lon: 6 }), mk("c", "2027-04-11T09:00", { lat: 3, lon: 7 })], ["2027-04-10", "2027-04-11"]);
    expect(d.routes).toHaveLength(1);
    expect(d.routes[0]!.coordinates).toEqual([[5, 1], [6, 2]]);
    expect(d.points.find((p) => p.id === "c")!.color).toBe(dayColor(1));
  });

  it("handles days outside the trip range and an empty trip", () => {
    const d = buildMapData([mk("x", "2027-05-01T09:00", { lat: 1, lon: 1 })], ["2027-04-10"]);
    expect(d.points[0]).toMatchObject({ day: "2027-05-01", dayIndex: 1 });
    expect(buildMapData([], [])).toEqual({ points: [], routes: [], unlocated: [] });
  });

  it("rejects non-finite coordinates instead of drawing them", () => {
    expect(buildMapData([mk("x", "2027-04-10T09:00", { lat: NaN, lon: 1 })], []).points).toHaveLength(0);
  });

  it("works on the Lisbon demo data", () => {
    const d = buildMapData(lisbonItems, ["2027-04-09", "2027-04-10", "2027-04-11", "2027-04-12", "2027-04-13"]);
    expect(d.points.length).toBe(7); // the one free block has no place
    expect(d.routes.find((r) => r.day === "2027-04-10")!.coordinates).toHaveLength(3);
  });

  it("wraps day colours", () => {
    expect(dayColor(8)).toBe(dayColor(0));
    expect(dayColor(-1)).toBe(dayColor(7));
  });
});

describe("bounds", () => {
  it("computes bounds, and undefined for no points", () => {
    expect(boundsOf([])).toBeUndefined();
    expect(boundsOf([{ lat: 1, lon: 2 }, { lat: 3, lon: -4 }])).toEqual({ west: -4, east: 2, south: 1, north: 3 });
  });

  it("gives a single point a usable area and pads real spans", () => {
    const one = expandBounds({ west: -9.14, east: -9.14, south: 38.72, north: 38.72 }, 4, 3);
    const heightKm = (one.north - one.south) * 111.32;
    expect(heightKm).toBeCloseTo(14, 3); // 2 * (3 + 4) km
    expect(one.west).toBeLessThan(-9.14);
    expect(one.east).toBeGreaterThan(-9.14);
  });

  it("clamps near the poles and the date line", () => {
    const b = expandBounds({ west: 179.9, east: 179.99, south: 84.9, north: 84.99 }, 200, 0);
    expect(b.north).toBeLessThanOrEqual(85);
    expect(b.east).toBeLessThanOrEqual(180);
  });

  it("tripBounds includes the destination centre", () => {
    const b = tripBounds([{ lat: 38.7, lon: -9.1 }], { lat: 38.9, lon: -9.3 })!;
    expect(b.north).toBeGreaterThan(38.9);
    expect(b.west).toBeLessThan(-9.3);
    expect(tripBounds([])).toBeUndefined();
  });
});

describe("tiles", () => {
  it("matches known XYZ tiles", () => {
    expect(lonLatToTile(0, 0, 1)).toEqual({ x: 1, y: 1 });
    expect(lonLatToTile(-9.1393, 38.7223, 14)).toEqual({ x: 7776, y: 6277 }); // central Lisbon (checked against the live tile server)
    expect(lonLatToTile(-180, 85, 3)).toEqual({ x: 0, y: 0 });
    expect(lonLatToTile(180, -85, 3)).toEqual({ x: 7, y: 7 });
  });

  it("counts match the generated list, with no duplicates", () => {
    const b = { west: -9.2, east: -9.1, south: 38.7, north: 38.75 };
    for (const z of [8, 12, 14]) {
      const t = tilesForBounds(b, z);
      expect(t.length).toBe(countTiles(b, z));
      expect(new Set(t.map((x) => `${x.z}/${x.x}/${x.y}`)).size).toBe(t.length);
    }
  });

  it("plans within the cap by dropping the deepest zooms first", () => {
    const b = { west: -9.2, east: -9.1, south: 38.7, north: 38.75 };
    const full = planTiles(b, 6, 14, 100000);
    if ("error" in full) throw new Error(full.error);
    expect(full.maxZ).toBe(14);
    expect(full.tiles.length).toBe(37); // matches an independent calculation
    expect(full.reduced).toBe(false);
    const capped = planTiles(b, 6, 14, 20);
    if ("error" in capped) throw new Error(capped.error);
    expect(capped.tiles.length).toBeLessThanOrEqual(20);
    expect(capped.maxZ).toBeLessThan(14);
    expect(capped.reduced).toBe(true);
    expect(capped.tiles.every((t) => t.z >= 6 && t.z <= capped.maxZ)).toBe(true);
  });

  it("reports an error when the area can't fit, or crosses the date line", () => {
    expect("error" in planTiles({ west: -170, east: 170, south: -60, north: 60 }, 8, 14, 50)).toBe(true);
    expect("error" in planTiles({ west: 170, east: -170, south: 0, north: 1 }, 6, 10, 1000)).toBe(true);
  });

  it("fills URL templates", () => {
    expect(fillTileUrl("https://t/planet/v1/{z}/{x}/{y}.pbf", { z: 14, x: 7769, y: 6208 })).toBe("https://t/planet/v1/14/7769/6208.pbf");
  });
});

import { glyphUrls, planOfflineMap, spriteUrls, styleFontStacks } from "../src";

describe("offline map plan", () => {
  const style = {
    sprite: "https://m.test/sprites/x/ofm",
    glyphs: "https://m.test/fonts/{fontstack}/{range}.pbf",
    sources: { raster: { type: "raster" }, vec: { type: "vector", url: "https://m.test/planet" } },
    layers: [{ layout: { "text-font": ["Noto Sans Regular"] } }, { layout: { "text-font": ["Noto Sans Bold"] } }, { layout: { "text-font": ["Noto Sans Regular"] } }, { layout: { "text-font": ["literal", ["x"]] } }, { layout: {} }, {}],
  };
  const tileJson = { tiles: ["https://m.test/planet/v1/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14 };
  const bounds = { west: -9.2, east: -9.1, south: 38.7, north: 38.75 };

  it("lists fonts once, sprites and glyph ranges", () => {
    expect(styleFontStacks(style)).toEqual(["Noto Sans Regular", "Noto Sans Bold"]);
    expect(spriteUrls("s")).toEqual(["s.json", "s.png", "s@2x.json", "s@2x.png"]);
    expect(spriteUrls(undefined)).toEqual([]);
    expect(glyphUrls(style.glyphs, ["Noto Sans Regular"], 2)).toEqual([
      "https://m.test/fonts/Noto%20Sans%20Regular/0-255.pbf", "https://m.test/fonts/Noto%20Sans%20Regular/256-511.pbf",
    ]);
  });

  it("plans style, tile index, sprites, fonts and exactly the tiles for the area", () => {
    const p = planOfflineMap({ styleUrl: "https://m.test/styles/liberty", style, tileJson, bounds });
    if ("error" in p) throw new Error(p.error);
    expect(p.urls).toContain("https://m.test/styles/liberty");
    expect(p.urls).toContain("https://m.test/planet");
    expect(p.urls).toContain("https://m.test/sprites/x/ofm@2x.png");
    expect(p.urls).toContain("https://m.test/fonts/Noto%20Sans%20Bold/0-255.pbf");
    expect(p.urls).toContain("https://m.test/planet/v1/14/7776/6277.pbf");
    expect(p.urls.filter((u) => u.endsWith(".pbf") && u.includes("/planet/")).length).toBe(p.tileCount);
    expect(new Set(p.urls).size).toBe(p.urls.length);
    expect(p.minZ).toBe(5);
    expect(p.maxZ).toBe(14);
  });

  it("respects the source's zoom limits and the tile cap, and explains failures", () => {
    const low = planOfflineMap({ styleUrl: "u", style, tileJson: { ...tileJson, maxzoom: 10 }, bounds });
    if ("error" in low) throw new Error(low.error);
    expect(low.maxZ).toBe(10);
    const capped = planOfflineMap({ styleUrl: "u", style, tileJson, bounds, cap: 15 });
    if ("error" in capped) throw new Error(capped.error);
    expect(capped.reduced).toBe(true);
    expect(capped.tileCount).toBeLessThanOrEqual(15);
    expect("error" in planOfflineMap({ styleUrl: "u", style, tileJson: {}, bounds })).toBe(true);
    // fits the tile cap only at zoom 5 (a blurry world map): refused rather than saved
    const wide = planOfflineMap({ styleUrl: "u", style, tileJson, bounds: { west: -150, east: 150, south: -60, north: 60 } });
    expect("error" in wide && wide.error).toMatch(/useful detail/);
    // the same area is allowed if the caller explicitly accepts coarse maps
    expect("urls" in planOfflineMap({ styleUrl: "u", style, tileJson, bounds: { west: -150, east: 150, south: -60, north: 60 }, minUsefulMaxZ: 5 })).toBe(true);
    expect("error" in planOfflineMap({ styleUrl: "u", style, tileJson: { ...tileJson, minzoom: 15, maxzoom: 14 }, bounds })).toBe(true);
  });
});
