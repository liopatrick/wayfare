import { z } from "zod";

export const Pace = z.enum(["relaxed", "balanced", "packed"]);
export type Pace = z.infer<typeof Pace>;

export const ItemType = z.enum(["flight", "lodging", "transit", "activity", "meal", "free"]);
export type ItemType = z.infer<typeof ItemType>;

export const Trip = z.object({
  id: z.string(),
  name: z.string(),
  start: z.string(), // YYYY-MM-DD
  end: z.string(),
  homeCurrency: z.string().length(3),
  pace: Pace,
  interests: z.array(z.string()),
  shareToken: z.string().optional(),
});
export type Trip = z.infer<typeof Trip>;

export const Traveler = z.object({
  id: z.string(),
  tripId: z.string(),
  name: z.string(),
  ageGroup: z.enum(["adult", "child", "senior"]),
  needs: z.array(z.string()).default([]),
});
export type Traveler = z.infer<typeof Traveler>;

export const Leg = z.object({
  id: z.string(),
  tripId: z.string(),
  placeName: z.string(),
  lat: z.number(),
  lon: z.number(),
  tz: z.string().optional(),
  country: z.string().length(2).optional(), // ISO 3166-1 alpha-2
  arrive: z.string(),
  depart: z.string(),
  order: z.number(),
});
export type Leg = z.infer<typeof Leg>;

export const Item = z.object({
  id: z.string(),
  tripId: z.string(),
  legId: z.string().optional(),
  type: ItemType,
  title: z.string(),
  startTs: z.string(), // ISO local datetime, e.g. 2027-04-10T09:30
  endTs: z.string(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  placeRef: z.string().optional(),
  notes: z.string().optional(),
  bookingId: z.string().optional(),
  expenseId: z.string().optional(),
  /** OSM-style opening hours simplified to [openHHMM, closeHHMM] per weekday (0=Sun) */
  hours: z.record(z.string(), z.tuple([z.string(), z.string()])).optional(),
  source: z.enum(["manual", "import", "suggested"]).default("manual"),
  verifiedAt: z.string().optional(),
  updatedAt: z.string(),
});
export type Item = z.infer<typeof Item>;

export const Booking = z.object({
  id: z.string(),
  tripId: z.string(),
  provider: z.string(),
  confirmationNo: z.string().optional(),
  cancelBy: z.string().optional(),
  rawTextHash: z.string().optional(),
  fileUrl: z.string().optional(),
  parsedJson: z.unknown().optional(),
});
export type Booking = z.infer<typeof Booking>;

export const Expense = z.object({
  id: z.string(),
  tripId: z.string(),
  itemId: z.string().optional(),
  category: z.string(),
  amount: z.number(),
  currency: z.string().length(3),
  fxRate: z.number().optional(), // to home currency
  isEstimate: z.boolean(),
  date: z.string().optional(),
});
export type Expense = z.infer<typeof Expense>;

export const BudgetCategory = z.object({
  id: z.string(),
  tripId: z.string(),
  name: z.string(),
  targetAmount: z.number(),
});
export type BudgetCategory = z.infer<typeof BudgetCategory>;

export const WeatherDay = z.object({
  date: z.string(),
  hi: z.number(),
  lo: z.number(),
  precipMm: z.number(),
  precipProb: z.number().optional(),
  source: z.enum(["forecast", "climate-normal"]),
});
export type WeatherDay = z.infer<typeof WeatherDay>;

/** Strict schema the LLM / regex importers must satisfy before the review screen. */
export const ImportedBooking = z.object({
  kind: z.enum(["flight", "lodging", "rail", "tour", "restaurant"]),
  provider: z.string(),
  confirmationNo: z.string().optional(),
  title: z.string().min(1),
  startTs: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, "expected YYYY-MM-DDTHH:mm"),
  endTs: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/).optional(),
  location: z.string().optional(),
  totalAmount: z.number().optional(),
  currency: z.string().length(3).optional(),
  cancelBy: z.string().optional(),
});
export type ImportedBooking = z.infer<typeof ImportedBooking>;

export type Warning = {
  code: string;
  severity: "info" | "warn" | "error";
  message: string;
  itemIds: string[];
};
