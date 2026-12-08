import Dexie, { type EntityTable } from "dexie";
import {
  fetchFxRates, moveItemToDate,
  lisbonCategories, lisbonExpenses, lisbonItems, lisbonLeg, lisbonTrip, lisbonTravelers, lisbonWeather,
  type TripRecords, type Booking, type BudgetCategory, type Expense, type ImportRecords, type Item, type Leg,
  type Traveler, type Trip, type WeatherDay,
} from "@wayfare/core";

export type StoredWeather = WeatherDay & { tripId: string };

export class WayfareDB extends Dexie {
  trips!: EntityTable<Trip, "id">;
  travelers!: EntityTable<Traveler, "id">;
  legs!: EntityTable<Leg, "id">;
  items!: EntityTable<Item, "id">;
  bookings!: EntityTable<Booking, "id">;
  expenses!: EntityTable<Expense, "id">;
  budgetCategories!: EntityTable<BudgetCategory, "id">;
  weather!: Dexie.Table<StoredWeather, [string, string]>;
  /** Parsed-import cache keyed by SHA-256 of the raw text. Raw text itself is never stored. */
  importCache!: EntityTable<{ hash: string; drafts: unknown[]; at: string }, "hash">;
  /** Latest FX rates per home currency: rates are X -> home. Used offline when the fetch fails. */
  fxCache!: EntityTable<{ home: string; rates: Record<string, number>; fetchedAt: string }, "home">;

  constructor(name = "wayfare") {
    super(name);
    const v1 = {
      trips: "id",
      travelers: "id, tripId",
      legs: "id, tripId",
      items: "id, tripId, [tripId+startTs]",
      bookings: "id, tripId, rawTextHash",
      expenses: "id, tripId, itemId",
      budgetCategories: "id, tripId",
      weather: "[tripId+date], tripId",
      importCache: "hash",
    };
    this.version(1).stores({ ...v1, packingItems: "id, tripId, travelerId" });
    this.version(2).stores({ ...v1, packingItems: "id, tripId, travelerId", fxCache: "home" });
    // The packing list feature was removed; setting a table to null drops it (and its data) on upgrade.
    this.version(3).stores({ ...v1, fxCache: "home", packingItems: null });
  }
}

let _db: WayfareDB | undefined;
/** Lazy singleton so importing this module during SSR/prerender never touches IndexedDB. */
export function getDb(): WayfareDB {
  return (_db ??= new WayfareDB());
}

export const DEMO_TRIP_ID = lisbonTrip.id;

/** Insert the demo trip once. Safe to call on every load. */
export async function seedDemoIfEmpty(db: WayfareDB): Promise<boolean> {
  if ((await db.trips.count()) > 0) return false;
  await db.transaction(
    "rw",
    [db.trips, db.travelers, db.legs, db.items, db.expenses, db.budgetCategories, db.weather, db.fxCache],
    async () => {
      // Demo-only starting rate (EUR -> USD) so the demo works offline; replaced by live rates when online.
      if (!(await db.fxCache.get("USD"))) await db.fxCache.put({ home: "USD", rates: { EUR: 1.08 }, fetchedAt: "2026-12-08T00:00:00Z" });
      await db.trips.add(lisbonTrip);
      await db.travelers.bulkAdd(lisbonTravelers);
      await db.legs.add(lisbonLeg);
      await db.items.bulkAdd(lisbonItems);
      await db.expenses.bulkAdd(lisbonExpenses);
      await db.budgetCategories.bulkAdd(lisbonCategories);
      await db.weather.bulkAdd(lisbonWeather.map((w) => ({ ...w, tripId: lisbonTrip.id })));
    },
  );
  return true;
}

/**
 * Save a confirmed import atomically: item + booking + expense land together or not at all.
 * If an estimate expense exists for the same item the budget math already prefers the actual;
 * re-importing the same confirmation (same hash) for a trip is rejected as a duplicate.
 */
export async function saveImport(db: WayfareDB, rec: ImportRecords): Promise<{ duplicate: boolean }> {
  return db.transaction("rw", [db.items, db.bookings, db.expenses], async () => {
    const hash = rec.booking.rawTextHash;
    if (hash) {
      const dup = await db.bookings
        .where("rawTextHash").equals(hash)
        .filter((b) => b.tripId === rec.booking.tripId && b.confirmationNo === rec.booking.confirmationNo && JSON.stringify(b.parsedJson) === JSON.stringify(rec.booking.parsedJson))
        .count();
      if (dup) return { duplicate: true };
    }
    await db.bookings.add(rec.booking);
    await db.items.add(rec.item);
    if (rec.expense) await db.expenses.add(rec.expense);
    return { duplicate: false };
  });
}

/** Delete an item and everything linked to it. */
export async function deleteItem(db: WayfareDB, itemId: string): Promise<void> {
  await db.transaction("rw", [db.items, db.bookings, db.expenses], async () => {
    const item = await db.items.get(itemId);
    if (!item) return;
    if (item.bookingId) await db.bookings.delete(item.bookingId);
    await db.expenses.where("itemId").equals(itemId).delete();
    await db.items.delete(itemId);
  });
}

/** Persistent ParseCache for the import pipeline, backed by Dexie. */
export function dexieParseCache(db: WayfareDB) {
  return {
    async get(hash: string) {
      return (await db.importCache.get(hash))?.drafts as never;
    },
    async set(hash: string, drafts: unknown[]) {
      await db.importCache.put({ hash, drafts, at: new Date().toISOString() });
    },
  };
}

/** Save a new trip with its travelers, leg and budget categories in one transaction. */
export async function saveNewTrip(db: WayfareDB, r: TripRecords): Promise<void> {
  await db.transaction("rw", [db.trips, db.travelers, db.legs, db.budgetCategories], async () => {
    await db.trips.add(r.trip);
    await db.travelers.bulkAdd(r.travelers);
    await db.legs.add(r.leg);
    await db.budgetCategories.bulkAdd(r.categories);
  });
}

/** Delete a trip and every record that belongs to it. */
export async function deleteTrip(db: WayfareDB, tripId: string): Promise<void> {
  await db.transaction("rw", db.tables, async () => {
    for (const t of [db.travelers, db.legs, db.items, db.bookings, db.expenses, db.budgetCategories, db.weather]) {
      await t.where("tripId").equals(tripId).delete();
    }
    await db.trips.delete(tripId);
  });
}

/**
 * Create or edit an item. The estimate expense is kept in sync with the item: a new item with an
 * estimated cost gets an estimate expense; editing updates it, and clearing the cost removes it.
 * Items with a booking-backed actual expense are never given an estimate.
 */
export async function saveItem(db: WayfareDB, item: Item, estimate?: { amount: number; currency: string; category: string }): Promise<void> {
  await db.transaction("rw", [db.items, db.expenses], async () => {
    await db.items.put(item);
    const mine = await db.expenses.where("itemId").equals(item.id).toArray();
    if (mine.some((e) => !e.isEstimate)) return;
    const existing = mine.find((e) => e.isEstimate);
    if (estimate && estimate.amount > 0) {
      await db.expenses.put({
        id: existing?.id ?? `${item.id}-est`, tripId: item.tripId, itemId: item.id, category: estimate.category,
        amount: estimate.amount, currency: estimate.currency, isEstimate: true,
      });
    } else if (existing) {
      await db.expenses.delete(existing.id);
    }
  });
}

/** Move an item to another day (drag and drop). */
export async function moveItem(db: WayfareDB, itemId: string, date: string, now = new Date().toISOString()): Promise<void> {
  await db.transaction("rw", db.items, async () => {
    const item = await db.items.get(itemId);
    if (item) await db.items.put(moveItemToDate(item, date, now));
  });
}

/** Replace a trip's weather snapshots. Previous data is kept if the new set is empty. */
export async function replaceWeather(db: WayfareDB, tripId: string, days: WeatherDay[]): Promise<void> {
  if (!days.length) return;
  await db.transaction("rw", db.weather, async () => {
    // Replace only dates we have fresh data for, so a partial fetch doesn't erase the rest.
    await db.weather.bulkPut(days.map((d) => ({ ...d, tripId })));
  });
}

/** Fetch fresh rates for the given currencies, merge into the cache, and return the merged rates. */
export async function refreshFx(db: WayfareDB, home: string, currencies: string[], fetcher: typeof fetchFxRates = fetchFxRates): Promise<Record<string, number>> {
  const cached = (await db.fxCache.get(home))?.rates ?? {};
  try {
    const fresh = await fetcher(home, currencies);
    const rates = { ...cached, ...fresh };
    if (Object.keys(fresh).length) await db.fxCache.put({ home, rates, fetchedAt: new Date().toISOString() });
    return rates;
  } catch {
    return cached; // offline or rate-limited: use whatever we had
  }
}

/** Wipe all local data (user-facing "delete my data"). */
export async function clearAll(db: WayfareDB): Promise<void> {
  await Promise.all(db.tables.map((t) => t.clear()));
}
