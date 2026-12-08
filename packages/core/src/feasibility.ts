import { estimateTravelMinutes } from "./geo";
import type { Item, Pace, Warning } from "./types";

const MAJOR_PER_DAY: Record<Pace, number> = { relaxed: 2, balanced: 3, packed: 4 };

const toMs = (ts: string) => new Date(ts).getTime();
const mins = (ms: number) => ms / 60000;
const hhmm = (ts: string) => ts.slice(11, 16);
const weekday = (ts: string) => new Date(ts.slice(0, 10) + "T12:00:00Z").getUTCDay();

export type DayContext = {
  pace: Pace;
  /** true if this is the first day after a long-haul arrival (>= 5 tz hours) */
  isJetLagDay?: boolean;
  travelMinutes?: (a: Item, b: Item) => number;
};

/** Pure function: one day's items -> warnings. No I/O, easy to test. */
export function checkDay(items: Item[], ctx: DayContext): Warning[] {
  const w: Warning[] = [];
  const sorted = [...items].sort((a, b) => toMs(a.startTs) - toMs(b.startTs));
  const travel =
    ctx.travelMinutes ??
    ((a: Item, b: Item) =>
      a.lat != null && a.lon != null && b.lat != null && b.lon != null
        ? estimateTravelMinutes({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon })
        : 0);

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]!;

    if (toMs(cur.endTs) <= toMs(cur.startTs)) {
      w.push({ code: "bad-duration", severity: "error", message: `"${cur.title}" ends before it starts.`, itemIds: [cur.id] });
    }

    const next = sorted[i + 1];
    if (next) {
      const gap = mins(toMs(next.startTs) - toMs(cur.endTs));
      if (gap < 0) {
        w.push({ code: "overlap", severity: "error", message: `"${cur.title}" overlaps "${next.title}".`, itemIds: [cur.id, next.id] });
      } else {
        const need = travel(cur, next);
        if (need > gap) {
          w.push({
            code: "tight-transfer",
            severity: need > gap * 1.5 ? "error" : "warn",
            message: `~${need} min needed from "${cur.title}" to "${next.title}", only ${Math.round(gap)} min available.`,
            itemIds: [cur.id, next.id],
          });
        }
      }
    }

    if (cur.hours) {
      const h = cur.hours[String(weekday(cur.startTs))];
      if (!h) {
        w.push({ code: "closed-day", severity: "error", message: `"${cur.title}" appears closed that day.`, itemIds: [cur.id] });
      } else if (hhmm(cur.startTs) < h[0] || hhmm(cur.endTs) > h[1]) {
        w.push({ code: "outside-hours", severity: "warn", message: `"${cur.title}" falls outside opening hours (${h[0]}-${h[1]}).`, itemIds: [cur.id] });
      }
    }
  }

  const major = sorted.filter((i) => i.type === "activity").length;
  const limit = MAJOR_PER_DAY[ctx.pace];
  if (major > limit) {
    w.push({ code: "overpacked", severity: "warn", message: `${major} activities exceeds the ${limit}/day suggested for a ${ctx.pace} pace.`, itemIds: sorted.filter((i) => i.type === "activity").map((i) => i.id) });
  }

  if (ctx.isJetLagDay && major > 1) {
    w.push({ code: "jet-lag", severity: "info", message: "First day after a long-haul flight: keep it light.", itemIds: [] });
  }

  return w;
}
