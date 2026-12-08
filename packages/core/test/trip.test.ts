import { describe, expect, it, vi } from "vitest";
import {
  addDays, buildItem, categoryForType, createTripRecords, daysBetween, eachDay, fetchClimateNormals, fetchForecast,
  fetchFxRates, fetchTripWeather, isValidDate, moveItemToDate, searchPlaces, suggestBudget,
  type Item,
} from "../src";

let n = 0;
const newId = () => `id${++n}`;
const good = {
  name: "Lisbon", destination: { placeName: "Lisbon, Portugal", lat: 38.72, lon: -9.14, country: "pt" },
  start: "2027-04-09", end: "2027-04-13", travelers: [{ name: "Alex", ageGroup: "adult" }], pace: "balanced",
  interests: [], homeCurrency: "usd", budgetTotal: 1000,
};

describe("dates", () => {
  it("validates real calendar dates", () => {
    expect(isValidDate("2027-02-29")).toBe(false);
    expect(isValidDate("2028-02-29")).toBe(true);
    expect(isValidDate("2027-4-9")).toBe(false);
  });
  it("adds days across month/year and lists inclusive days", () => {
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(daysBetween("2027-04-09", "2027-04-13")).toBe(4);
    expect(eachDay("2027-04-09", "2027-04-11")).toEqual(["2027-04-09", "2027-04-10", "2027-04-11"]);
    expect(eachDay("2027-04-11", "2027-04-09")).toEqual([]);
  });
});

describe("createTripRecords", () => {
  it("builds linked records; budget split sums to the total", () => {
    const r = createTripRecords(good, { newId });
    if (!r.ok) throw new Error(r.error);
    const { trip, leg, categories, travelers } = r.value;
    expect(trip.homeCurrency).toBe("USD");
    expect(leg.tripId).toBe(trip.id);
    expect(leg.country).toBe("PT");
    expect(travelers[0]!.tripId).toBe(trip.id);
    expect(categories.reduce((s, c) => s + c.targetAmount, 0)).toBe(1000);
  });
  it.each([
    ["end before start", { end: "2027-04-01" }, /before the start/],
    ["no travelers", { travelers: [] }, /at least one traveler/],
    ["bad currency", { homeCurrency: "US" }, /3-letter/],
    ["zero budget", { budgetTotal: 0 }, /more than 0/],
    ["NaN budget", { budgetTotal: NaN }, /./],
    ["impossible date", { start: "2027-02-30" }, /Invalid start/],
    ["too long", { end: "2027-07-01" }, /limited to/],
    ["blank name", { name: "  " }, /name/i],
  ])("rejects %s", (_l, patch, msg) => {
    const r = createTripRecords({ ...good, ...patch }, { newId });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(msg);
  });
  it("suggests a rounded budget", () => {
    expect(suggestBudget(4, 2)).toBe(1500);
    expect(suggestBudget(0, 0)).toBeGreaterThan(0);
  });
});

describe("items", () => {
  const form = { title: "Museum", type: "activity", date: "2027-04-10", startTime: "10:00", endTime: "12:00" };
  const ctx = { id: "x", tripId: "t", now: "now" };
  it("builds an item and preserves booking links on edit", () => {
    const existing = { id: "x", tripId: "t", type: "lodging", title: "old", startTs: "2027-04-10T09:00", endTs: "2027-04-10T10:00", bookingId: "b1", expenseId: "e1", source: "import", updatedAt: "o" } as Item;
    const r = buildItem(form, { ...ctx, existing });
    if (!r.ok) throw new Error(r.error);
    expect(r.value).toMatchObject({ title: "Museum", startTs: "2027-04-10T10:00", bookingId: "b1", source: "import" });
  });
  it("supports overnight items and rejects bad ranges/times", () => {
    expect(buildItem({ ...form, endDate: "2027-04-11", endTime: "08:00" }, ctx).ok).toBe(true);
    expect(buildItem({ ...form, endTime: "10:00" }, ctx).ok).toBe(false);
    expect(buildItem({ ...form, startTime: "25:00" }, ctx).ok).toBe(false);
    expect(buildItem({ ...form, title: " " }, ctx).ok).toBe(false);
    expect(buildItem({ ...form, lat: 10 }, ctx).ok).toBe(false);
  });
  it("moves items between days keeping duration, incl. multi-day", () => {
    const it: Item = { id: "i", tripId: "t", type: "lodging", title: "s", startTs: "2027-04-09T15:00", endTs: "2027-04-13T11:00", source: "manual", updatedAt: "a" };
    const m = moveItemToDate(it, "2027-04-10", "b");
    expect(m).toMatchObject({ startTs: "2027-04-10T15:00", endTs: "2027-04-14T11:00", updatedAt: "b" });
    expect(moveItemToDate(it, "2027-04-09", "b")).toBe(it);
  });
  it("maps types to budget categories", () => {
    expect(categoryForType("meal")).toBe("Food");
    expect(categoryForType("free")).toBeUndefined();
  });
});

const json = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body }) as unknown as Response;

describe("adapters", () => {
  it("searchPlaces maps Nominatim results, ignores short queries, throws on HTTP errors", async () => {
    const f = vi.fn().mockResolvedValue(json([
      { lat: "38.7077", lon: "-9.1365", display_name: "Lisboa, Portugal", address: { country_code: "pt" } },
      { lat: "x", lon: "1", display_name: "Broken" },
      { lat: "1", lon: "2" },
    ]));
    expect(await searchPlaces("Li", f as never)).toEqual([]);
    expect(f).not.toHaveBeenCalled();
    expect(await searchPlaces("Lisbon", f as never)).toEqual([{ placeName: "Lisboa, Portugal", lat: 38.7077, lon: -9.1365, country: "PT" }]);
    expect(String(f.mock.calls[0]![0])).toContain("nominatim.openstreetmap.org");
    await expect(searchPlaces("Lisbon", vi.fn().mockResolvedValue(json({}, false, 429)) as never)).rejects.toThrow("429");
  });

  it("fetchForecast skips null days instead of inventing values", async () => {
    const f = vi.fn().mockResolvedValue(json({ daily: { time: ["d1", "d2"], temperature_2m_max: [20, null], temperature_2m_min: [10, null], precipitation_sum: [null, 1], precipitation_probability_max: [30, 40] } }));
    expect(await fetchForecast(1, 2, "d1", "d2", f as never)).toEqual([{ date: "d1", hi: 20, lo: 10, precipMm: 0, precipProb: 30, source: "forecast" }]);
  });

  it("fetchClimateNormals averages prior years and flags source", async () => {
    const f = vi.fn().mockImplementation(async (url: string) => {
      const q = new URL(url).searchParams;
      const start = q.get("start_date")!, end = q.get("end_date")!;
      const time = eachDay(start, end);
      return json({ daily: { time, temperature_2m_max: time.map(() => 20), temperature_2m_min: time.map(() => 10), precipitation_sum: time.map(() => 2) } });
    });
    const r = await fetchClimateNormals(38, -9, ["2027-04-10"], "2026-12-08", f as never, 2);
    expect(f).toHaveBeenCalledTimes(2);
    expect(r[0]).toMatchObject({ date: "2027-04-10", hi: 20, lo: 10, precipMm: 2, precipProb: 100, source: "climate-normal" });
  });

  it("fetchTripWeather splits near/far dates and keeps partial results on failure", async () => {
    const f = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("archive")) return json({}, false, 500);
      return json({ daily: { time: ["2026-12-10"], temperature_2m_max: [8], temperature_2m_min: [3], precipitation_sum: [0], precipitation_probability_max: [5] } });
    });
    const r = await fetchTripWeather(1, 2, "2026-12-10", "2027-04-01", "2026-12-08", f as never);
    expect(r.days.map((d) => d.source)).toEqual(["forecast"]);
    expect(r.errors).toHaveLength(1);
  });

  it("fetchFxRates inverts to X->home and skips the home currency", async () => {
    const f = vi.fn().mockResolvedValue(json({ rates: { EUR: 0.5 } }));
    expect(await fetchFxRates("USD", ["EUR", "usd"], f as never)).toEqual({ EUR: 2 });
    const url = new URL(String(f.mock.calls[0]![0]));
    expect(url.origin + url.pathname).toBe("https://api.frankfurter.dev/v1/latest");
    expect(url.searchParams.get("base")).toBe("USD");
    expect(await fetchFxRates("USD", ["USD"], f as never)).toEqual({});
    await expect(fetchFxRates("USD", ["EUR"], vi.fn().mockResolvedValue(json({}, false, 404)) as never)).rejects.toThrow("404");
  });
});
