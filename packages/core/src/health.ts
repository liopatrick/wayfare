import type { Booking, Item, Trip, WeatherDay } from "./types";
import type { BudgetSummary } from "./budget";
import { checkDay } from "./feasibility";
import { addDays, daysBetween, eachDay } from "./trip";
import { weatherFit } from "./weather";

export type HealthCategoryId = "schedule" | "budget" | "coverage" | "weather" | "bookings";

export type HealthIssue = {
  code: string;
  severity: "info" | "warn" | "error";
  /** What is wrong, then what to do about it. */
  message: string;
  fix: string;
  itemIds: string[];
  date?: string;
};

export type HealthCategory = {
  id: HealthCategoryId;
  label: string;
  weight: number;
  /** 0-100 */
  score: number;
  issues: HealthIssue[];
};

export type TripHealth = {
  /** 0-100, weighted across categories. */
  score: number;
  grade: "great" | "good" | "needs-work" | "at-risk";
  categories: HealthCategory[];
  issues: HealthIssue[]; // all, most severe first
};

export type HealthInput = {
  trip: Trip;
  items: Item[];
  bookings: Booking[];
  weather: WeatherDay[];
  /** undefined if the budget could not be computed */
  budget?: BudgetSummary;
  /** currencies with expenses but no exchange rate */
  missingRates: string[];
  /** YYYY-MM-DD */
  today: string;
};

const PENALTY = { error: 20, warn: 8, info: 3 } as const;
const WEIGHTS: Record<HealthCategoryId, number> = { schedule: 35, budget: 25, coverage: 20, weather: 10, bookings: 10 };
const LABELS: Record<HealthCategoryId, string> = {
  schedule: "Schedule feasibility", budget: "Budget", coverage: "Plan coverage", weather: "Weather readiness", bookings: "Bookings",
};
const SEV_ORDER = { error: 0, warn: 1, info: 2 } as const;

const day = (ts: string) => ts.slice(0, 10);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function scheduleIssues(i: HealthInput, days: string[]): HealthIssue[] {
  const out: HealthIssue[] = [];
  const all = Array.from(new Set([...days, ...i.items.map((x) => day(x.startTs))])).sort();
  for (const d of all) {
    // Lodging spans nights, so it isn't a timed block that can overlap or need a transfer.
    const dayItems = i.items.filter((x) => day(x.startTs) === d && x.type !== "lodging");
    for (const w of checkDay(dayItems, { pace: i.trip.pace })) {
      out.push({ code: w.code, severity: w.severity, message: `${d}: ${w.message}`, fix: FIXES[w.code] ?? "Adjust that day.", itemIds: w.itemIds, date: d });
    }
  }
  const unplaced = i.items.filter((x) => x.type === "activity" && (x.lat == null || x.lon == null));
  if (unplaced.length) {
    out.push({
      code: "no-place", severity: "info",
      message: `${plural(unplaced.length, "activity")} without a place, so travel time can't be checked.`,
      fix: "Edit each one and use Place to search for its location.", itemIds: unplaced.map((x) => x.id),
    });
  }
  return out;
}

const FIXES: Record<string, string> = {
  "bad-duration": "Fix the end time so it is after the start.",
  overlap: "Move one of the two items to a different time or day.",
  "tight-transfer": "Leave more time between them, or move one to another day.",
  "closed-day": "Move it to a day it is open.",
  "outside-hours": "Shift it inside opening hours.",
  overpacked: "Move an activity to a lighter day, or switch to a faster pace.",
  "jet-lag": "Keep the first day light.",
};

function budgetIssues(i: HealthInput): HealthIssue[] {
  const out: HealthIssue[] = [];
  const b = i.budget;
  if (!b) {
    out.push({ code: "budget-unavailable", severity: "warn", message: "The budget couldn't be calculated.", fix: "Check that every expense has a valid currency.", itemIds: [] });
    return out;
  }
  if (b.totalTarget <= 0) {
    out.push({ code: "no-budget", severity: "warn", message: "No budget target is set.", fix: "Set a target amount for at least one budget category.", itemIds: [] });
    return out;
  }
  if (b.remaining < 0) {
    out.push({
      code: "over-budget", severity: "error",
      message: `Projected spending is over budget by ${Math.abs(b.remaining).toFixed(0)} ${i.trip.homeCurrency} (including the 10% buffer).`,
      fix: "Trim the costliest items or raise the budget.", itemIds: [],
    });
  }
  for (const c of b.byCategory) {
    if (c.target > 0 && c.projected > c.target) {
      out.push({
        code: "category-over", severity: "warn",
        message: `${c.name} is over its target (${c.projected.toFixed(0)} vs ${c.target.toFixed(0)}).`,
        fix: `Lower ${c.name.toLowerCase()} costs or move budget from another category.`, itemIds: [],
      });
    }
  }
  if (i.missingRates.length) {
    out.push({
      code: "missing-fx", severity: "warn",
      message: `No exchange rate for ${i.missingRates.join(", ")}, so those expenses are left out of the budget.`,
      fix: "Connect to the internet once to fetch rates.", itemIds: [],
    });
  }
  if (b.totalProjected === 0) {
    out.push({ code: "no-costs", severity: "info", message: "No costs are recorded yet.", fix: "Add estimated costs to items or import bookings.", itemIds: [] });
  }
  return out;
}

function coverageIssues(i: HealthInput, days: string[]): HealthIssue[] {
  const out: HealthIssue[] = [];
  const nights = days.slice(0, -1); // the last day has no night
  if (nights.length) {
    const covered = new Set<string>();
    for (const l of i.items.filter((x) => x.type === "lodging")) {
      const n = daysBetween(day(l.startTs), day(l.endTs));
      for (let k = 0; k < n; k++) covered.add(addDays(day(l.startTs), k));
    }
    const missing = nights.filter((d) => !covered.has(d));
    if (missing.length) {
      const list = missing.length <= 3 ? missing.join(", ") : `${missing.slice(0, 3).join(", ")} and ${missing.length - 3} more`;
      out.push({
        code: "no-lodging", severity: missing.length === nights.length ? "error" : "warn",
        message: `No lodging for ${plural(missing.length, "night")} (${list}).`,
        fix: "Import a lodging confirmation or add a lodging item covering those nights.", itemIds: [], date: missing[0],
      });
    }
  }
  const empty = days.filter((d) => !i.items.some((x) => day(x.startTs) === d));
  if (empty.length) {
    out.push({
      code: "empty-days", severity: "info",
      message: `${plural(empty.length, "day")} with nothing planned (${empty.slice(0, 3).join(", ")}${empty.length > 3 ? ", …" : ""}).`,
      fix: "Fine if intentional rest; otherwise add one anchor activity per day.", itemIds: [], date: empty[0],
    });
  }
  return out;
}

function weatherIssues(i: HealthInput, days: string[]): HealthIssue[] {
  const out: HealthIssue[] = [];
  const have = new Map(i.weather.map((w) => [w.date, w]));
  const missing = days.filter((d) => !have.has(d));
  if (missing.length) {
    out.push({
      code: "no-weather", severity: missing.length === days.length ? "warn" : "info",
      message: `No weather data for ${plural(missing.length, "day")}.`,
      fix: "Tap Refresh weather while online.", itemIds: [],
    });
  }
  const bad = days.filter((d) => {
    const w = have.get(d);
    return w && weatherFit(w) === "indoor-better" && i.items.some((x) => day(x.startTs) === d && x.type === "activity");
  });
  if (bad.length) {
    out.push({
      code: "bad-weather-days", severity: "info",
      message: `${plural(bad.length, "day")} with poor expected weather and activities planned (${bad.slice(0, 3).join(", ")}${bad.length > 3 ? ", …" : ""}).`,
      fix: "Line up an indoor backup, or swap those days with better-weather ones.", itemIds: [], date: bad[0],
    });
  }
  return out;
}

const DATE = /^\d{4}-\d{2}-\d{2}/;

function bookingIssues(i: HealthInput): HealthIssue[] {
  const out: HealthIssue[] = [];
  for (const b of i.bookings) {
    const d = b.cancelBy && DATE.test(b.cancelBy) ? b.cancelBy.slice(0, 10) : undefined;
    if (!d) continue;
    const left = daysBetween(i.today, d);
    if (left >= 0 && left <= 7) {
      const item = i.items.find((x) => x.bookingId === b.id);
      out.push({
        code: "cancel-soon", severity: left <= 2 ? "error" : "warn",
        message: `Free cancellation for ${b.provider} ends ${left === 0 ? "today" : `in ${plural(left, "day")}`} (${d}).`,
        fix: "Decide now whether you're keeping it.", itemIds: item ? [item.id] : [], date: d,
      });
    }
  }
  return out;
}

function scoreOf(issues: HealthIssue[]): number {
  return Math.max(0, 100 - issues.reduce((s, x) => s + PENALTY[x.severity], 0));
}

/** Pure: derives a 0-100 readiness score from data the app actually tracks. Nothing is guessed. */
export function computeTripHealth(input: HealthInput): TripHealth {
  const days = eachDay(input.trip.start, input.trip.end);
  const raw: Record<HealthCategoryId, HealthIssue[]> = {
    schedule: scheduleIssues(input, days),
    budget: budgetIssues(input),
    coverage: coverageIssues(input, days),
    weather: weatherIssues(input, days),
    bookings: bookingIssues(input),
  };
  const ids = Object.keys(raw) as HealthCategoryId[];
  const categories: HealthCategory[] = ids.map((id) => ({
    id, label: LABELS[id], weight: WEIGHTS[id], score: scoreOf(raw[id]),
    issues: [...raw[id]].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]),
  }));
  const total = categories.reduce((s, c) => s + c.weight, 0);
  const score = Math.round(categories.reduce((s, c) => s + c.score * c.weight, 0) / total);
  const issues = categories.flatMap((c) => c.issues).sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  const grade = issues.some((x) => x.severity === "error") && score < 80 ? "at-risk" : score >= 90 ? "great" : score >= 75 ? "good" : score >= 55 ? "needs-work" : "at-risk";
  return { score, grade, categories, issues };
}
