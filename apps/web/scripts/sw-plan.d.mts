export type PrecacheEntry = [fetchUrl: string, cacheKey: string];
export function planEntry(rel: string): PrecacheEntry | null;
export function buildPlan(files: { path: string; hash: string }[]): { precache: PrecacheEntry[]; version: string };
export function renderSw(template: string, plan: { precache: PrecacheEntry[]; version: string }): string;
