import { z } from "zod";
import { isValidDate, type Result } from "./trip";
import { ItemType, type Item } from "./types";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const ItemFormInput = z.object({
  title: z.string().trim().min(1, "Title is required").max(120),
  type: ItemType,
  date: z.string().refine(isValidDate, "Invalid date"),
  endDate: z.string().refine(isValidDate, "Invalid end date").optional(),
  startTime: z.string().regex(TIME, "Start time must be HH:mm"),
  endTime: z.string().regex(TIME, "End time must be HH:mm"),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  placeRef: z.string().optional(),
  notes: z.string().max(2000).optional(),
});
export type ItemFormInput = z.input<typeof ItemFormInput>;

/** Build or update an item from form input. `existing` keeps booking links, hours and source. */
export function buildItem(input: unknown, ctx: { id: string; tripId: string; legId?: string; now: string; existing?: Item }): Result<Item> {
  const p = ItemFormInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues.map((i) => i.message).join("; ") };
  const v = p.data;
  const startTs = `${v.date}T${v.startTime}`;
  const endTs = `${v.endDate ?? v.date}T${v.endTime}`;
  if (endTs <= startTs) return { ok: false, error: "End must be after the start" };
  if ((v.lat == null) !== (v.lon == null)) return { ok: false, error: "Place needs both latitude and longitude" };
  return {
    ok: true,
    value: {
      ...ctx.existing,
      id: ctx.id, tripId: ctx.tripId, legId: ctx.existing?.legId ?? ctx.legId,
      type: v.type, title: v.title, startTs, endTs,
      lat: v.lat, lon: v.lon, placeRef: v.placeRef, notes: v.notes || undefined,
      source: ctx.existing?.source ?? "manual", updatedAt: ctx.now,
    },
  };
}

/** Budget category an item's estimate belongs to; free blocks have none. */
export function categoryForType(type: Item["type"]): string | undefined {
  switch (type) {
    case "flight": case "transit": return "Transport";
    case "lodging": return "Lodging";
    case "meal": return "Food";
    case "activity": return "Activities";
    default: return undefined;
  }
}
