import { z } from "zod";
import { Pace, type BudgetCategory, type Item, type Leg, type Traveler, type Trip } from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(s: string): boolean {
  if (!DATE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

/** Inclusive list of dates. */
export function eachDay(start: string, end: string): string[] {
  const n = daysBetween(start, end);
  return n < 0 ? [] : Array.from({ length: n + 1 }, (_, i) => addDays(start, i));
}

export const nightsBetween = (start: string, end: string) => Math.max(0, daysBetween(start, end));

export const MAX_TRIP_DAYS = 60;

export const TripInput = z
  .object({
    name: z.string().trim().min(1, "Give the trip a name").max(80),
    destination: z.object({
      placeName: z.string().trim().min(1, "Pick a destination"),
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      country: z.string().length(2).optional(),
    }),
    start: z.string().refine(isValidDate, "Invalid start date"),
    end: z.string().refine(isValidDate, "Invalid end date"),
    travelers: z.array(z.object({ name: z.string().trim().min(1, "Name every traveler"), ageGroup: z.enum(["adult", "child", "senior"]) })).min(1, "Add at least one traveler").max(12),
    pace: Pace,
    interests: z.array(z.string()).default([]),
    homeCurrency: z.string().trim().length(3, "Use a 3-letter currency code").transform((s) => s.toUpperCase()),
    budgetTotal: z.number().positive("Budget must be more than 0").finite(),
  })
  .superRefine((v, ctx) => {
    if (isValidDate(v.start) && isValidDate(v.end)) {
      const n = daysBetween(v.start, v.end);
      if (n < 0) ctx.addIssue({ code: "custom", path: ["end"], message: "End date is before the start date" });
      else if (n + 1 > MAX_TRIP_DAYS) ctx.addIssue({ code: "custom", path: ["end"], message: `Trips are limited to ${MAX_TRIP_DAYS} days` });
    }
  });
export type TripInput = z.input<typeof TripInput>;

export const BUDGET_SPLIT: Record<string, number> = { Lodging: 0.4, Food: 0.3, Activities: 0.15, Transport: 0.15 };

/** Starting point only; the user edits it. Currency-agnostic, so treat as rough. */
export function suggestBudget(nights: number, travelerCount: number): number {
  const raw = Math.max(1, nights + 1) * Math.max(1, travelerCount) * 150;
  return Math.round(raw / 50) * 50;
}

export type TripRecords = { trip: Trip; travelers: Traveler[]; leg: Leg; categories: BudgetCategory[] };

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export function createTripRecords(input: unknown, ctx: { newId: () => string }): Result<TripRecords> {
  const p = TripInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues.map((i) => i.message).join("; ") };
  const v = p.data;
  const tripId = ctx.newId();
  const legId = ctx.newId();
  return {
    ok: true,
    value: {
      trip: { id: tripId, name: v.name, start: v.start, end: v.end, homeCurrency: v.homeCurrency, pace: v.pace, interests: v.interests },
      travelers: v.travelers.map((t) => ({ id: ctx.newId(), tripId, name: t.name, ageGroup: t.ageGroup, needs: [] })),
      leg: { id: legId, tripId, placeName: v.destination.placeName, lat: v.destination.lat, lon: v.destination.lon, country: v.destination.country?.toUpperCase(), arrive: v.start, depart: v.end, order: 0 },
      categories: Object.entries(BUDGET_SPLIT).map(([name, share]) => ({ id: ctx.newId(), tripId, name, targetAmount: Math.round(v.budgetTotal * share) })),
    },
  };
}

const shiftTs = (ts: string, days: number) => addDays(ts.slice(0, 10), days) + ts.slice(10);

/** Move an item (and its end) to another day, keeping times and duration, including multi-day items. */
export function moveItemToDate(item: Item, date: string, now: string): Item {
  const delta = daysBetween(item.startTs.slice(0, 10), date);
  if (delta === 0) return item;
  return { ...item, startTs: shiftTs(item.startTs, delta), endTs: shiftTs(item.endTs, delta), updatedAt: now };
}
