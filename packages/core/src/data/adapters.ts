import { addDays, eachDay } from "../trip";
import type { WeatherDay } from "../types";

type Fetch = typeof fetch;

export type Place = { placeName: string; lat: number; lon: number; country?: string };

export const PLACE_SEARCH_TIMEOUT_MS = 8000;

/**
 * Nominatim (OSM) geocoder: free, no key. Its usage policy forbids search-as-you-type and allows
 * about 1 request/second, so call this only from an explicit "Search" action. Only the query is sent.
 * Times out so a slow or blocked network produces an error instead of hanging the UI.
 */
export async function searchPlaces(query: string, f: Fetch = fetch, signal?: AbortSignal): Promise<Place[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  const timeout = AbortSignal.timeout(PLACE_SEARCH_TIMEOUT_MS);
  const res = await f(
    `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: "jsonv2", limit: "5", addressdetails: "1", "accept-language": "en" })}`,
    { signal: signal ? AbortSignal.any([signal, timeout]) : timeout },
  );
  if (!res.ok) throw new Error(`Place search failed (${res.status})`);
  const json = (await res.json()) as { lat?: string; lon?: string; display_name?: string; address?: { country_code?: string } }[];
  const out: Place[] = [];
  for (const r of json) {
    const lat = Number(r.lat), lon = Number(r.lon);
    if (!r.display_name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({ placeName: r.display_name, lat, lon, country: r.address?.country_code?.toUpperCase() });
  }
  return out;
}

type Daily = {
  time: string[]; temperature_2m_max: (number | null)[]; temperature_2m_min: (number | null)[];
  precipitation_sum: (number | null)[]; precipitation_probability_max?: (number | null)[];
};

const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Open-Meteo forecast covers about 16 days ahead. */
export const FORECAST_HORIZON_DAYS = 15;

async function openMeteo(base: string, lat: number, lon: number, start: string, end: string, f: Fetch, withProb: boolean): Promise<Daily> {
  const daily = ["temperature_2m_max", "temperature_2m_min", "precipitation_sum", ...(withProb ? ["precipitation_probability_max"] : [])].join(",");
  const res = await f(`${base}?${new URLSearchParams({ latitude: String(lat), longitude: String(lon), start_date: start, end_date: end, daily, timezone: "auto" })}`);
  if (!res.ok) throw new Error(`Weather request failed (${res.status})`);
  const json = (await res.json()) as { daily?: Daily };
  if (!json.daily?.time) throw new Error("Weather response was empty");
  return json.daily;
}

export async function fetchForecast(lat: number, lon: number, start: string, end: string, f: Fetch = fetch): Promise<WeatherDay[]> {
  const d = await openMeteo("https://api.open-meteo.com/v1/forecast", lat, lon, start, end, f, true);
  const out: WeatherDay[] = [];
  d.time.forEach((date, i) => {
    const hi = num(d.temperature_2m_max[i]);
    const lo = num(d.temperature_2m_min[i]);
    if (hi == null || lo == null) return; // skip days the API has no data for rather than inventing numbers
    out.push({ date, hi, lo, precipMm: num(d.precipitation_sum[i]) ?? 0, precipProb: num(d.precipitation_probability_max?.[i]), source: "forecast" });
  });
  return out;
}

/** Climate normal for a date = average of the same calendar day (+/-3 days) over the previous `years` years. */
export async function fetchClimateNormals(lat: number, lon: number, dates: string[], today: string, f: Fetch = fetch, years = 5): Promise<WeatherDay[]> {
  if (!dates.length) return [];
  const thisYear = Number(today.slice(0, 4));
  const acc = new Map<string, { hi: number[]; lo: number[]; rain: number[] }>();
  for (const date of dates) acc.set(date, { hi: [], lo: [], rain: [] });

  for (let y = thisYear - years; y < thisYear; y++) {
    const shift = (date: string) => `${y}${date.slice(4)}`;
    const first = shift(dates[0]!);
    const last = shift(dates[dates.length - 1]!);
    const d = await openMeteo("https://archive-api.open-meteo.com/v1/archive", lat, lon, addDays(first, -3), addDays(last, 3), f, false);
    for (const date of dates) {
      const centre = d.time.indexOf(shift(date));
      if (centre < 0) continue; // e.g. Feb 29 in a non-leap year
      for (let i = Math.max(0, centre - 3); i <= Math.min(d.time.length - 1, centre + 3); i++) {
        const hi = num(d.temperature_2m_max[i]), lo = num(d.temperature_2m_min[i]), rain = num(d.precipitation_sum[i]);
        if (hi == null || lo == null) continue;
        const a = acc.get(date)!;
        a.hi.push(hi); a.lo.push(lo); a.rain.push(rain ?? 0);
      }
    }
  }
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const out: WeatherDay[] = [];
  for (const [date, a] of acc) {
    if (!a.hi.length) continue;
    // Share of sampled days with >=1mm gives a rough chance of rain.
    out.push({ date, hi: avg(a.hi), lo: avg(a.lo), precipMm: avg(a.rain), precipProb: Math.round((a.rain.filter((r) => r >= 1).length / a.rain.length) * 100), source: "climate-normal" });
  }
  return out;
}

/** Forecast for dates inside the horizon, climate normals for the rest. A failure in one source doesn't lose the other. */
export async function fetchTripWeather(
  lat: number, lon: number, start: string, end: string, today: string, f: Fetch = fetch,
): Promise<{ days: WeatherDay[]; errors: string[] }> {
  const all = eachDay(start, end);
  const horizonEnd = addDays(today, FORECAST_HORIZON_DAYS);
  const near = all.filter((d) => d >= today && d <= horizonEnd);
  const far = all.filter((d) => d > horizonEnd || d < today);
  const days: WeatherDay[] = [];
  const errors: string[] = [];
  if (near.length) {
    try { days.push(...(await fetchForecast(lat, lon, near[0]!, near[near.length - 1]!, f))); }
    catch (e) { errors.push(e instanceof Error ? e.message : "Forecast failed"); }
  }
  // Past dates can't be forecast; typical weather is the best available stand-in.
  if (far.length) {
    try { days.push(...(await fetchClimateNormals(lat, lon, far, today, f))); }
    catch (e) { errors.push(e instanceof Error ? e.message : "Climate data failed"); }
  }
  return { days: days.sort((a, b) => a.date.localeCompare(b.date)), errors };
}

/** Frankfurter (ECB) rates: 1 unit of each currency in `home`. Returns {} for unsupported home currencies. */
export async function fetchFxRates(home: string, currencies: string[], f: Fetch = fetch): Promise<Record<string, number>> {
  const want = Array.from(new Set(currencies.map((c) => c.toUpperCase()))).filter((c) => c !== home.toUpperCase());
  if (!want.length) return {};
  // api.frankfurter.app now 301-redirects here, and browsers block that cross-origin redirect, so use the new host directly.
  const res = await f(`https://api.frankfurter.dev/v1/latest?${new URLSearchParams({ base: home.toUpperCase(), symbols: want.join(",") })}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Exchange rates unavailable (${res.status})`);
  const json = (await res.json()) as { rates?: Record<string, number> };
  const out: Record<string, number> = {};
  // API gives home->X; the budget needs X->home.
  for (const [c, r] of Object.entries(json.rates ?? {})) if (r > 0) out[c] = 1 / r;
  return out;
}
