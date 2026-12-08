import type { LatLon } from "./geo";
import type { Item } from "./types";

/** Distinguishable on a light map; the pin also shows its number, so colour is never the only cue. */
export const DAY_COLORS = ["#0f766e", "#b45309", "#6d28d9", "#be123c", "#1d4ed8", "#4d7c0f", "#c2410c", "#0e7490"];
export const dayColor = (i: number) => DAY_COLORS[((i % DAY_COLORS.length) + DAY_COLORS.length) % DAY_COLORS.length]!;

export type MapPoint = {
  id: string; title: string; type: Item["type"]; day: string; dayIndex: number;
  /** 1-based position within its day, in time order. */
  order: number; lat: number; lon: number; startTs: string; endTs: string; color: string;
};

export type MapRoute = { day: string; dayIndex: number; color: string; coordinates: [lon: number, lat: number][] };

export type MapData = {
  points: MapPoint[];
  /** Straight lines between consecutive stops of a day. These are NOT driving or walking routes. */
  routes: MapRoute[];
  /** Items the user could still place on the map (free blocks never need a location). */
  unlocated: Item[];
};

const hasCoords = (i: Item): i is Item & { lat: number; lon: number } =>
  typeof i.lat === "number" && typeof i.lon === "number" && Number.isFinite(i.lat) && Number.isFinite(i.lon);

/** `days` fixes each day's colour so it stays stable when other days are filtered out. */
export function buildMapData(items: Item[], days: string[]): MapData {
  const sorted = [...items].sort((a, b) => a.startTs.localeCompare(b.startTs) || a.id.localeCompare(b.id));
  const dayList = [...days];
  for (const it of sorted) {
    const d = it.startTs.slice(0, 10);
    if (!dayList.includes(d)) dayList.push(d);
  }
  const counters = new Map<string, number>();
  const points: MapPoint[] = [];
  const unlocated: Item[] = [];
  for (const it of sorted) {
    if (!hasCoords(it)) { if (it.type !== "free") unlocated.push(it); continue; }
    const day = it.startTs.slice(0, 10);
    const order = (counters.get(day) ?? 0) + 1;
    counters.set(day, order);
    const dayIndex = dayList.indexOf(day);
    points.push({ id: it.id, title: it.title, type: it.type, day, dayIndex, order, lat: it.lat, lon: it.lon, startTs: it.startTs, endTs: it.endTs, color: dayColor(dayIndex) });
  }
  const routes: MapRoute[] = [];
  for (const day of dayList) {
    const pts = points.filter((p) => p.day === day);
    if (pts.length >= 2) routes.push({ day, dayIndex: dayList.indexOf(day), color: dayColor(dayList.indexOf(day)), coordinates: pts.map((p) => [p.lon, p.lat]) });
  }
  return { points, routes, unlocated };
}

// ---- bounds ---------------------------------------------------------------------------------

export type Bounds = { west: number; south: number; east: number; north: number };

export function boundsOf(points: LatLon[]): Bounds | undefined {
  if (!points.length) return undefined;
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const p of points) {
    west = Math.min(west, p.lon); east = Math.max(east, p.lon);
    south = Math.min(south, p.lat); north = Math.max(north, p.lat);
  }
  return { west, south, east, north };
}

const KM_PER_DEG_LAT = 111.32;
const clampLat = (v: number) => Math.max(-85, Math.min(85, v));
const clampLon = (v: number) => Math.max(-180, Math.min(180, v));

/**
 * Grow bounds so each side is at least `minHalfKm` from the centre, then add `padKm` on every side.
 * A single pin should still produce a useful area to download.
 */
export function expandBounds(b: Bounds, padKm: number, minHalfKm = 0): Bounds {
  const midLat = (b.north + b.south) / 2;
  const kmPerDegLon = Math.max(1, KM_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180));
  const midLon = (b.east + b.west) / 2;
  const halfLat = Math.max((b.north - b.south) / 2, minHalfKm / KM_PER_DEG_LAT) + padKm / KM_PER_DEG_LAT;
  const halfLon = Math.max((b.east - b.west) / 2, minHalfKm / kmPerDegLon) + padKm / kmPerDegLon;
  return { west: clampLon(midLon - halfLon), east: clampLon(midLon + halfLon), south: clampLat(midLat - halfLat), north: clampLat(midLat + halfLat) };
}

/** The area worth saving offline for a trip: every located stop plus the destination, padded. */
export function tripBounds(points: LatLon[], center?: LatLon, padKm = 4, minHalfKm = 3): Bounds | undefined {
  const all = center ? [...points, center] : points;
  const b = boundsOf(all);
  return b ? expandBounds(b, padKm, minHalfKm) : undefined;
}

// ---- tiles (Web Mercator / XYZ) ---------------------------------------------------------------

export type Tile = { z: number; x: number; y: number };

export function lonLatToTile(lon: number, lat: number, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const latRad = (clampLat(lat) * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n);
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

function tileRange(b: Bounds, z: number) {
  const nw = lonLatToTile(b.west, b.north, z);
  const se = lonLatToTile(b.east, b.south, z);
  return { x0: nw.x, x1: se.x, y0: nw.y, y1: se.y };
}

export function countTiles(b: Bounds, z: number): number {
  const r = tileRange(b, z);
  return (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
}

export function tilesForBounds(b: Bounds, z: number): Tile[] {
  const r = tileRange(b, z);
  const out: Tile[] = [];
  for (let x = r.x0; x <= r.x1; x++) for (let y = r.y0; y <= r.y1; y++) out.push({ z, x, y });
  return out;
}

export type TilePlan = { tiles: Tile[]; minZ: number; maxZ: number; reduced: boolean };

/**
 * Every tile from minZ up to the deepest zoom that keeps the total within `cap`.
 * Returns an error string if even the lowest zoom alone is over the cap (area too large).
 */
export function planTiles(b: Bounds, minZ: number, maxZ: number, cap: number): TilePlan | { error: string } {
  if (b.west > b.east) return { error: "Areas that cross the date line aren't supported yet." };
  let top = maxZ;
  const total = (zTop: number) => { let n = 0; for (let z = minZ; z <= zTop; z++) n += countTiles(b, z); return n; };
  while (top >= minZ && total(top) > cap) top--;
  if (top < minZ) return { error: "This area is too large to save offline. Add places closer together or remove far-away ones." };
  const tiles: Tile[] = [];
  for (let z = minZ; z <= top; z++) tiles.push(...tilesForBounds(b, z));
  return { tiles, minZ, maxZ: top, reduced: top < maxZ };
}

export const fillTileUrl = (template: string, t: Tile) =>
  template.replace("{z}", String(t.z)).replace("{x}", String(t.x)).replace("{y}", String(t.y));

// ---- offline map planning -------------------------------------------------------------------

export type StyleLike = {
  sprite?: string;
  glyphs?: string;
  layers?: { layout?: Record<string, unknown> }[];
  sources?: Record<string, { type?: string; url?: string; tiles?: string[] }>;
};
export type TileJsonLike = { tiles?: string[]; minzoom?: number; maxzoom?: number };

/** Font stacks the style asks for. Expression-valued fonts are skipped (they're fetched on demand while online). */
export function styleFontStacks(style: StyleLike): string[] {
  const out = new Set<string>();
  for (const l of style.layers ?? []) {
    const f = l.layout?.["text-font"];
    if (Array.isArray(f) && f.length && f.every((x) => typeof x === "string")) out.add((f as string[]).join(","));
  }
  return [...out];
}

export const spriteUrls = (sprite?: string): string[] =>
  sprite ? [`${sprite}.json`, `${sprite}.png`, `${sprite}@2x.json`, `${sprite}@2x.png`] : [];

/** First `ranges` blocks of 256 code points per font stack: Latin plus common accents. Other scripts load on demand. */
export function glyphUrls(template: string | undefined, stacks: string[], ranges = 3): string[] {
  if (!template) return [];
  const out: string[] = [];
  for (const s of stacks) for (let i = 0; i < ranges; i++) {
    out.push(template.replace("{fontstack}", encodeURIComponent(s)).replace("{range}", `${i * 256}-${i * 256 + 255}`));
  }
  return out;
}

export type OfflineMapPlan =
  | { urls: string[]; tileCount: number; minZ: number; maxZ: number; reduced: boolean }
  | { error: string };

/** Everything needed to draw `bounds` with no network: style, tile index, sprites, fonts and tiles. */
export function planOfflineMap(input: {
  styleUrl: string; style: StyleLike; tileJson: TileJsonLike; bounds: Bounds;
  minZ?: number; maxZ?: number; cap?: number; glyphRanges?: number; minUsefulMaxZ?: number;
}): OfflineMapPlan {
  const template = input.tileJson.tiles?.[0];
  if (!template) return { error: "The map style has no tile source we can save." };
  const minZ = Math.max(input.minZ ?? 5, input.tileJson.minzoom ?? 0);
  const maxZ = Math.min(input.maxZ ?? 14, input.tileJson.maxzoom ?? 14);
  if (minZ > maxZ) return { error: "The map style's zoom range doesn't allow saving." };
  const plan = planTiles(input.bounds, minZ, maxZ, input.cap ?? 400);
  if ("error" in plan) return plan;
  // Saving only coarse zooms would "succeed" but give a map that's blank-grey when you zoom in to a street.
  const usefulZ = Math.min(input.minUsefulMaxZ ?? 10, maxZ);
  if (plan.maxZ < usefulZ) return { error: "This area is too large to save offline at a useful detail level. Keep the places in one region, or remove far-away ones." };
  const vector = Object.values(input.style.sources ?? {}).find((s) => s.type === "vector");
  const urls = [
    input.styleUrl,
    ...(vector?.url ? [vector.url] : []),
    ...spriteUrls(input.style.sprite),
    ...glyphUrls(input.style.glyphs, styleFontStacks(input.style), input.glyphRanges ?? 3),
    ...plan.tiles.map((t) => fillTileUrl(template, t)),
  ];
  return { urls: [...new Set(urls)], tileCount: plan.tiles.length, minZ: plan.minZ, maxZ: plan.maxZ, reduced: plan.reduced };
}
