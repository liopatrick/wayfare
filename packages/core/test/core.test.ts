import { describe, expect, it } from "vitest";
import {
  checkDay, summarize, safeToSpendPerDay, weatherFit, haversineKm,
  lisbonItems, lisbonCategories, lisbonExpenses, lisbonFx,
  type Item,
} from "../src";

const mk = (o: Partial<Item> & { id: string; startTs: string; endTs: string }): Item => ({
  tripId: "t", type: "activity", title: o.id, source: "manual", updatedAt: "x", ...o,
});

describe("feasibility", () => {
  it("flags overlap", () => {
    const w = checkDay([
      mk({ id: "a", startTs: "2027-04-10T09:00", endTs: "2027-04-10T11:00" }),
      mk({ id: "b", startTs: "2027-04-10T10:30", endTs: "2027-04-10T12:00" }),
    ], { pace: "balanced" });
    expect(w.map((x) => x.code)).toContain("overlap");
  });

  it("flags impossible transfer (Lisbon -> Sintra in 10 min)", () => {
    const w = checkDay([
      mk({ id: "a", startTs: "2027-04-10T09:00", endTs: "2027-04-10T10:00", lat: 38.7223, lon: -9.1393 }),
      mk({ id: "b", startTs: "2027-04-10T10:10", endTs: "2027-04-10T11:00", lat: 38.7876, lon: -9.3906 }),
    ], { pace: "balanced" });
    expect(w.some((x) => x.code === "tight-transfer" && x.severity === "error")).toBe(true);
  });

  it("flags overpacked relaxed day", () => {
    const items = [0, 1, 2].map((i) =>
      mk({ id: `x${i}`, startTs: `2027-04-10T${9 + i * 3}:00`, endTs: `2027-04-10T${10 + i * 3}:00` }));
    expect(checkDay(items, { pace: "relaxed" }).map((x) => x.code)).toContain("overpacked");
  });

  it("flags outside opening hours", () => {
    const w = checkDay([
      mk({ id: "a", startTs: "2027-04-10T07:00", endTs: "2027-04-10T08:00", hours: { "6": ["09:00", "18:00"] } }),
    ], { pace: "balanced" });
    expect(w.map((x) => x.code)).toContain("outside-hours");
  });

  it("demo Lisbon day 1 has no errors", () => {
    const day = lisbonItems.filter((i) => i.startTs.startsWith("2027-04-10"));
    expect(checkDay(day, { pace: "balanced" }).filter((x) => x.severity === "error")).toEqual([]);
  });
});

describe("budget", () => {
  it("actual replaces estimate for same item", () => {
    const s = summarize(
      [{ id: "c", tripId: "t", name: "Food", targetAmount: 100 }],
      [
        { id: "1", tripId: "t", itemId: "i", category: "Food", amount: 50, currency: "USD", isEstimate: true },
        { id: "2", tripId: "t", itemId: "i", category: "Food", amount: 40, currency: "USD", isEstimate: false },
      ],
      "USD", {},
    );
    expect(s.totalProjected).toBe(40);
  });
  it("converts currency and computes buffer", () => {
    const s = summarize(lisbonCategories, lisbonExpenses, "USD", lisbonFx);
    expect(s.totalTarget).toBe(1070);
    expect(s.buffer).toBeCloseTo(107);
    expect(s.totalActual).toBeCloseTo(410 * 1.08);
  });
  it("safe to spend never negative", () => {
    expect(safeToSpendPerDay(-50, 3)).toBe(0);
    expect(safeToSpendPerDay(300, 3)).toBe(100);
  });
});

describe("weather & geo", () => {
  it("tags wet days indoor-better", () => {
    expect(weatherFit({ date: "d", hi: 18, lo: 10, precipMm: 8, source: "forecast" })).toBe("indoor-better");
    expect(weatherFit({ date: "d", hi: 22, lo: 12, precipMm: 0, precipProb: 5, source: "forecast" })).toBe("good-outdoor");
  });
  it("haversine Lisbon-Sintra ~ 23 km", () => {
    expect(haversineKm({ lat: 38.7223, lon: -9.1393 }, { lat: 38.7876, lon: -9.3906 })).toBeGreaterThan(20);
  });
});
