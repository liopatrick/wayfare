import type { ImportedBooking } from "../types";
import { addMinutes, field, parseDateTime, parseMoney, parseTime } from "./parse";

export type Template = {
  name: string;
  /** Cheap test so we only run templates that plausibly apply. */
  matches: (text: string) => boolean;
  extract: (text: string) => Partial<ImportedBooking> | undefined;
};

const CONF = ["confirmation(?: (?:number|code|no\\.?))?", "booking (?:reference|ref|number|no\\.?)", "reservation (?:number|code)", "PNR", "record locator"];

function common(text: string): Partial<ImportedBooking> {
  const conf = field(text, CONF)?.match(/[A-Z0-9-]{5,}/i)?.[0];
  const total = field(text, ["total(?: price| amount| paid)?", "amount (?:paid|due)", "price"]);
  const money = total ? parseMoney(total) : undefined;
  // Usually prose ("Free cancellation until April 5, 2027"), sometimes "Cancel by: ..."; no colon required.
  const cancel = text.match(/cancell?(?:ation)?(?:\s+(?:is\s+)?free)?\s*(?:until|before|by|deadline)\s*:?\s*([^\n.]*\d{4}[^\n]*)/i)?.[1]
    ?? text.match(/free\s+cancell?ation\s+(?:until|before)\s*:?\s*([^\n]*\d{4}[^\n]*)/i)?.[1];
  return {
    confirmationNo: conf,
    totalAmount: money?.amount,
    currency: money?.currency,
    cancelBy: cancel ? parseDateTime(cancel, "23:59") : undefined,
  };
}

/** Generic flight itinerary: a route line plus departure/arrival date-times. */
export const flightTemplate: Template = {
  name: "flight-generic",
  matches: (t) => /\b(flight|boarding|depart(?:s|ure)?)\b/i.test(t) && /\b[A-Z]{3}\b\s*(?:to|→|->|-|–)\s*\b[A-Z]{3}\b|\bfrom\b.+\bto\b/i.test(t),
  extract: (t) => {
    const route = t.match(/\b([A-Z]{3})\b\s*(?:to|→|->|-|–)\s*\b([A-Z]{3})\b/);
    const flightNo = t.match(/\bflight\s*(?:no\.?|number|#)?[:\s]*([A-Z0-9]{2}\s?\d{2,4})\b/i)?.[1]?.replace(/\s/g, "").toUpperCase();
    const dep = field(t, ["depart(?:s|ure)?", "departing"]);
    const arr = field(t, ["arriv(?:es|al|ing)?"]);
    const startTs = dep ? parseDateTime(dep) : undefined;
    if (!startTs || !route) return undefined;
    const endTs = arr ? parseDateTime(arr, parseTime(arr) ?? undefined) : undefined;
    const airline = field(t, ["airline", "carrier", "operated by"]);
    return {
      kind: "flight",
      provider: airline ?? "Airline",
      title: `${flightNo ? flightNo + " " : ""}${route[1]} → ${route[2]}`,
      startTs,
      endTs: endTs && endTs > startTs ? endTs : undefined,
      location: route[1],
      ...common(t),
    };
  },
};

/** Generic lodging confirmation: check-in / check-out dates. */
export const lodgingTemplate: Template = {
  name: "lodging-generic",
  matches: (t) => /check[- ]?in/i.test(t) && /check[- ]?out/i.test(t),
  extract: (t) => {
    const cin = field(t, ["check[- ]?in"]);
    const cout = field(t, ["check[- ]?out"]);
    const startTs = cin ? parseDateTime(cin, "15:00") : undefined;
    if (!startTs) return undefined;
    const endTs = cout ? parseDateTime(cout, "11:00") : undefined;
    const name = field(t, ["property|hotel|accommodation|apartment|stay at"]) ?? "Lodging";
    return {
      kind: "lodging",
      provider: name,
      title: `Stay: ${name}`,
      startTs,
      endTs: endTs && endTs > startTs ? endTs : undefined,
      location: field(t, ["address"]),
      ...common(t),
    };
  },
};

/** Generic rail ticket: origin/destination, departure date-time. */
export const railTemplate: Template = {
  name: "rail-generic",
  matches: (t) => /\b(train|rail|coach|carriage|platform)\b/i.test(t) && /\bdepart/i.test(t),
  extract: (t) => {
    const from = field(t, ["from", "origin"]);
    const to = field(t, ["to", "destination"]);
    const dep = field(t, ["depart(?:s|ure)?", "departing"]);
    const startTs = dep ? parseDateTime(dep) : undefined;
    if (!startTs || !from || !to) return undefined;
    const arr = field(t, ["arriv(?:es|al|ing)?"]);
    const endTs = arr ? parseDateTime(arr, parseTime(arr) ?? undefined) : undefined;
    return {
      kind: "rail",
      provider: field(t, ["operator", "carrier", "train company"]) ?? "Rail",
      title: `Train: ${from} → ${to}`,
      startTs,
      endTs: endTs && endTs > startTs ? endTs : addMinutes(startTs, 120),
      location: from,
      ...common(t),
    };
  },
};

/** Tours / restaurant reservations: a named activity or table with a single date-time. */
export const reservationTemplate: Template = {
  name: "reservation-generic",
  matches: (t) => /\b(reservation|table for|tour|ticket(?:s)? for|experience)\b/i.test(t) && /\b(date|time|when)\b/i.test(t),
  extract: (t) => {
    const when = field(t, ["date(?: and time| & time)?", "when", "time"]);
    const startTs = when ? parseDateTime(when, parseTime(t) ?? "19:00") : undefined;
    if (!startTs) return undefined;
    const title = field(t, ["restaurant", "tour", "activity", "experience", "venue"]);
    if (!title) return undefined;
    const isRestaurant = /\b(table for|restaurant|reservation)\b/i.test(t) && !/\btour\b/i.test(t);
    return {
      kind: isRestaurant ? "restaurant" : "tour",
      provider: title,
      title,
      startTs,
      endTs: addMinutes(startTs, isRestaurant ? 90 : 120),
      location: field(t, ["address", "meeting point", "location"]),
      ...common(t),
    };
  },
};

export const templates: Template[] = [flightTemplate, lodgingTemplate, railTemplate, reservationTemplate];
