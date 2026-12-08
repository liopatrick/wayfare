import { describe, expect, it } from "vitest";
import { computeTripHealth, type HealthInput, type Item, type Trip } from "../src";

const trip: Trip = { id: "t", name: "T", start: "2027-04-10", end: "2027-04-12", homeCurrency: "USD", pace: "balanced", interests: [] };
const mk = (id: string, startTs: string, endTs: string, extra: Partial<Item> = {}): Item => ({
  id, tripId: "t", type: "activity", title: id, startTs, endTs, source: "manual", updatedAt: "x", lat: 1, lon: 1, ...extra,
});
const budget = (remaining: number, projected = 100) => ({
  byCategory: [{ name: "Food", target: 200, estimated: 0, actual: projected, projected }],
  totalTarget: 200, totalProjected: projected, totalActual: projected, buffer: 10, remaining,
});
const weather = ["2027-04-10", "2027-04-11", "2027-04-12"].map((date) => ({ date, hi: 22, lo: 14, precipMm: 0, source: "forecast" as const }));
const good = (): HealthInput => ({
  trip,
  items: [
    mk("hotel", "2027-04-10T15:00", "2027-04-12T11:00", { type: "lodging" }),
    mk("a", "2027-04-10T16:00", "2027-04-10T18:00"),
    mk("b", "2027-04-11T10:00", "2027-04-11T12:00"),
    mk("c", "2027-04-12T09:00", "2027-04-12T10:00"),
  ],
  bookings: [], weather, budget: budget(50), missingRates: [], today: "2027-03-01",
});

describe("computeTripHealth", () => {
  it("scores a complete, consistent plan 100 with no issues", () => {
    const h = computeTripHealth(good());
    expect(h.score).toBe(100);
    expect(h.grade).toBe("great");
    expect(h.issues).toEqual([]);
  });

  it("flags missing lodging nights with a fix", () => {
    const i = good();
    i.items = i.items.filter((x) => x.type !== "lodging");
    const h = computeTripHealth(i);
    const issue = h.issues.find((x) => x.code === "no-lodging")!;
    expect(issue.severity).toBe("error");
    expect(issue.message).toContain("2 nights");
    expect(issue.fix).toMatch(/lodging/i);
    expect(h.score).toBeLessThan(100);
  });

  it("counts partially covered nights", () => {
    const i = good();
    i.items[0] = { ...i.items[0]!, endTs: "2027-04-11T11:00" };
    const issue = computeTripHealth(i).issues.find((x) => x.code === "no-lodging")!;
    expect(issue.severity).toBe("warn");
    expect(issue.message).toContain("1 night ");
  });

  it("surfaces overlapping items from the feasibility checker", () => {
    const i = good();
    i.items.push(mk("d", "2027-04-11T11:00", "2027-04-11T13:00"));
    const h = computeTripHealth(i);
    expect(h.issues.some((x) => x.code === "overlap" && x.date === "2027-04-11")).toBe(true);
    expect(h.categories.find((c) => c.id === "schedule")!.score).toBeLessThan(100);
  });

  it("flags over-budget and missing exchange rates", () => {
    const i = good();
    i.budget = budget(-40, 300);
    i.missingRates = ["EUR"];
    const codes = computeTripHealth(i).issues.map((x) => x.code);
    expect(codes).toContain("over-budget");
    expect(codes).toContain("category-over");
    expect(codes).toContain("missing-fx");
  });

  it("warns when the budget could not be computed instead of silently passing", () => {
    const i = good();
    i.budget = undefined;
    expect(computeTripHealth(i).issues.map((x) => x.code)).toContain("budget-unavailable");
  });

  it("warns about free cancellation ending soon, ignoring far-off and past dates", () => {
    const i = good();
    i.bookings = [
      { id: "b1", tripId: "t", provider: "Hotel A", cancelBy: "2027-03-02" },
      { id: "b2", tripId: "t", provider: "Hotel B", cancelBy: "2027-03-20" },
      { id: "b3", tripId: "t", provider: "Hotel C", cancelBy: "2027-02-01" },
      { id: "b4", tripId: "t", provider: "Hotel D", cancelBy: "not a date" },
    ];
    const issues = computeTripHealth(i).issues.filter((x) => x.code === "cancel-soon");
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toContain("Hotel A");
    expect(issues[0]!.severity).toBe("error");
  });

  it("reports missing weather and rainy activity days", () => {
    const i = good();
    i.weather = [{ date: "2027-04-10", hi: 15, lo: 10, precipMm: 12, precipProb: 80, source: "forecast" }];
    const codes = computeTripHealth(i).issues.map((x) => x.code);
    expect(codes).toContain("no-weather");
    expect(codes).toContain("bad-weather-days");
  });

  it("notes activities without a place and empty days as low-severity info", () => {
    const i = good();
    i.items[1] = { ...i.items[1]!, lat: undefined, lon: undefined };
    i.items = i.items.filter((x) => x.id !== "c");
    const h = computeTripHealth(i);
    expect(h.issues.find((x) => x.code === "no-place")!.severity).toBe("info");
    expect(h.issues.find((x) => x.code === "empty-days")!.severity).toBe("info");
    expect(h.score).toBeGreaterThan(90);
  });

  it("never goes below 0 and sorts the most severe issues first", () => {
    const i = good();
    i.items = [];
    i.weather = [];
    i.budget = undefined;
    const h = computeTripHealth(i);
    expect(h.score).toBeGreaterThanOrEqual(0);
    const order = h.issues.map((x) => x.severity);
    expect(order).toEqual([...order].sort((a, b) => ({ error: 0, warn: 1, info: 2 }[a] - { error: 0, warn: 1, info: 2 }[b])));
  });
});
