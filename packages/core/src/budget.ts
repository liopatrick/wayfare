import type { BudgetCategory, Expense } from "./types";

export type FxRates = Record<string, number>; // 1 unit of currency -> home currency

export function toHome(e: Pick<Expense, "amount" | "currency" | "fxRate">, home: string, rates: FxRates): number {
  if (e.currency === home) return e.amount;
  const rate = e.fxRate ?? rates[e.currency];
  if (rate == null) throw new Error(`No FX rate for ${e.currency}`);
  return e.amount * rate;
}

export type BudgetSummary = {
  byCategory: { name: string; target: number; estimated: number; actual: number; projected: number }[];
  totalTarget: number;
  totalProjected: number;
  totalActual: number;
  buffer: number;
  remaining: number;
};

/**
 * An estimate is replaced by the actual once an actual exists for the same item.
 * Projected = actuals + estimates that have no actual yet.
 */
export function summarize(
  categories: BudgetCategory[],
  expenses: Expense[],
  home: string,
  rates: FxRates,
  bufferPct = 0.1,
): BudgetSummary {
  const actualItems = new Set(expenses.filter((e) => !e.isEstimate && e.itemId).map((e) => e.itemId));
  const live = expenses.filter((e) => !(e.isEstimate && e.itemId && actualItems.has(e.itemId)));

  const byCategory = categories.map((c) => {
    const mine = live.filter((e) => e.category === c.name);
    const actual = mine.filter((e) => !e.isEstimate).reduce((s, e) => s + toHome(e, home, rates), 0);
    const estimated = mine.filter((e) => e.isEstimate).reduce((s, e) => s + toHome(e, home, rates), 0);
    return { name: c.name, target: c.targetAmount, estimated, actual, projected: actual + estimated };
  });

  const totalTarget = byCategory.reduce((s, c) => s + c.target, 0);
  const totalActual = byCategory.reduce((s, c) => s + c.actual, 0);
  const totalProjected = byCategory.reduce((s, c) => s + c.projected, 0);
  const buffer = totalTarget * bufferPct;
  return { byCategory, totalTarget, totalProjected, totalActual, buffer, remaining: totalTarget + buffer - totalProjected };
}

/** Daily "safe to spend": money left in flexible categories divided by days left. */
export function safeToSpendPerDay(remaining: number, daysLeft: number): number {
  if (daysLeft <= 0) return 0;
  return Math.max(0, remaining / daysLeft);
}
