import type { WeatherDay } from "./types";

export type WeatherFit = "good-outdoor" | "mixed" | "indoor-better";

/** Tag a day so the UI can nudge outdoor vs. indoor plans. */
export function weatherFit(d: WeatherDay): WeatherFit {
  const wet = (d.precipProb ?? 0) >= 50 || d.precipMm >= 5;
  const uncomfortable = d.hi > 34 || d.hi < 2;
  if (wet || uncomfortable) return "indoor-better";
  if ((d.precipProb ?? 0) >= 25 || d.precipMm >= 1 || d.hi > 30) return "mixed";
  return "good-outdoor";
}

/** Open-Meteo forecast URL (free, no key). Beyond ~16 days use the archive for climate normals. */
export function forecastUrl(lat: number, lon: number, start: string, end: string): string {
  const p = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    start_date: start,
    end_date: end,
    daily: "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max",
    timezone: "auto",
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}
