export type LatLon = { lat: number; lon: number };

const R = 6371; // km

export function haversineKm(a: LatLon, b: LatLon): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Fallback travel-time estimate used when OSRM is unavailable/offline.
 * City travel is slower than straight-line speed suggests, so apply a detour factor.
 */
export function estimateTravelMinutes(a: LatLon, b: LatLon): number {
  const km = haversineKm(a, b) * 1.3;
  if (km < 1.2) return Math.round((km / 4.8) * 60); // walking
  const kmh = km < 15 ? 22 : 50; // city transit vs. regional
  return Math.round((km / kmh) * 60) + 5; // +5 min wait/parking
}
