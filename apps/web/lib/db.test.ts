import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { buildItem, createTripRecords, draftToRecords, importText, summarize, type ImportedBooking } from "@wayfare/core";
import {
  WayfareDB, clearAll, deleteItem, deleteTrip, dexieParseCache, moveItem, refreshFx, replaceWeather,
  saveImport, saveItem, saveNewTrip, seedDemoIfEmpty,
} from "./db";

let db: WayfareDB;
let n = 0;
beforeEach(async () => {
  db = new WayfareDB(`test-${++n}`);
  await db.open();
});

const draft: ImportedBooking = {
  kind: "lodging", provider: "Casa", title: "Stay: Casa", startTs: "2027-04-09T15:00", endTs: "2027-04-13T11:00",
  confirmationNo: "ABC123", totalAmount: 410, currency: "EUR",
};
const mkRec = (d = draft, hash = "h1") => {
  let i = 0;
  return draftToRecords(d, { tripId: "lisbon-demo", hash, newId: () => `${hash}-${d.title}-${++i}`, now: "2027-03-01T00:00:00Z" });
};

describe("db", () => {
  it("seeds once", async () => {
    expect(await seedDemoIfEmpty(db)).toBe(true);
    expect(await seedDemoIfEmpty(db)).toBe(false);
    expect(await db.trips.count()).toBe(1);
    expect(await db.items.count()).toBeGreaterThan(0);
  });

  it("saves an import atomically and the actual replaces the estimate in the budget", async () => {
    await seedDemoIfEmpty(db);
    const rec = mkRec();
    await db.expenses.add({ id: "est", tripId: "lisbon-demo", itemId: rec.item.id, category: "Lodging", amount: 300, currency: "EUR", isEstimate: true });
    expect((await saveImport(db, rec)).duplicate).toBe(false);

    expect(await db.items.get(rec.item.id)).toBeDefined();
    expect(await db.bookings.get(rec.booking.id)).toBeDefined();
    const s = summarize(
      await db.budgetCategories.toArray(),
      await db.expenses.where("itemId").equals(rec.item.id).toArray(),
      "USD", { EUR: 1 },
    );
    expect(s.byCategory.find((c) => c.name === "Lodging")!.projected).toBe(410);
  });

  it("rolls back everything if a write fails mid-transaction", async () => {
    const rec = mkRec();
    await db.expenses.add({ ...rec.expense!, id: rec.expense!.id }); // pre-existing id forces the expense add to fail
    await expect(saveImport(db, rec)).rejects.toThrow();
    expect(await db.items.count()).toBe(0);
    expect(await db.bookings.count()).toBe(0);
  });

  it("rejects re-importing the same confirmation, but allows different drafts from one email", async () => {
    await saveImport(db, mkRec());
    expect((await saveImport(db, mkRec())).duplicate).toBe(true);
    const other = mkRec({ ...draft, title: "Flight", kind: "flight", confirmationNo: "ABC123" });
    expect((await saveImport(db, other)).duplicate).toBe(false);
  });

  it("deleting an item removes its booking and expenses", async () => {
    const rec = mkRec();
    await saveImport(db, rec);
    await deleteItem(db, rec.item.id);
    expect(await db.items.count()).toBe(0);
    expect(await db.bookings.count()).toBe(0);
    expect(await db.expenses.count()).toBe(0);
  });

  it("parse cache persists by hash and never stores raw text", async () => {
    const cache = dexieParseCache(db);
    const r1 = await importText("weird email SECRET-PASSENGER", {
      cache,
      extractor: async () => [{ kind: "tour", provider: "X", title: "T", startTs: "2027-04-11T09:00" }],
    });
    const r2 = await importText("weird email SECRET-PASSENGER", { cache });
    expect(r2.source).toBe("cache");
    expect(r2.drafts).toEqual(r1.drafts);
    expect(JSON.stringify(await db.importCache.toArray())).not.toContain("SECRET-PASSENGER");
  });

  it("creates and fully deletes a trip", async () => {
    const r = createTripRecords(
      { name: "T", destination: { placeName: "X", lat: 1, lon: 2 }, start: "2027-05-01", end: "2027-05-03", travelers: [{ name: "A", ageGroup: "adult" }], pace: "balanced", homeCurrency: "USD", budgetTotal: 900 },
      { newId: () => crypto.randomUUID() },
    );
    if (!r.ok) throw new Error(r.error);
    await saveNewTrip(db, r.value);
    const item = buildItem({ title: "Walk", type: "activity", date: "2027-05-01", startTime: "10:00", endTime: "11:00" }, { id: "w1", tripId: r.value.trip.id, now: "n" });
    if (!item.ok) throw new Error(item.error);
    await saveItem(db, item.value, { amount: 20, currency: "USD", category: "Activities" });
    expect(await db.budgetCategories.count()).toBe(4);
    await deleteTrip(db, r.value.trip.id);
    for (const t of db.tables) expect(await t.count()).toBe(0);
  });

  it("keeps the estimate in sync with the item and never overrides a booking actual", async () => {
    const mk = (title: string) => {
      const r = buildItem({ title, type: "meal", date: "2027-04-10", startTime: "19:00", endTime: "20:30" }, { id: "m1", tripId: "t", now: "n" });
      if (!r.ok) throw new Error(r.error);
      return r.value;
    };
    await saveItem(db, mk("Dinner"), { amount: 40, currency: "EUR", category: "Food" });
    await saveItem(db, mk("Dinner 2"), { amount: 55, currency: "EUR", category: "Food" });
    expect((await db.expenses.toArray()).map((e) => e.amount)).toEqual([55]);
    await saveItem(db, mk("Dinner 3"));
    expect(await db.expenses.count()).toBe(0);

    await db.expenses.add({ id: "act", tripId: "t", itemId: "m1", category: "Food", amount: 90, currency: "EUR", isEstimate: false });
    await saveItem(db, mk("Dinner 4"), { amount: 10, currency: "EUR", category: "Food" });
    expect((await db.expenses.toArray()).map((e) => e.id)).toEqual(["act"]);
  });

  it("moves an item to another day", async () => {
    await seedDemoIfEmpty(db);
    await moveItem(db, "i5", "2027-04-12", "n");
    expect((await db.items.get("i5"))!.startTs).toBe("2027-04-12T16:00");
    await moveItem(db, "does-not-exist", "2027-04-12"); // no throw
  });

  it("keeps old weather when a refresh returns nothing, and merges partial results", async () => {
    await seedDemoIfEmpty(db);
    await replaceWeather(db, "lisbon-demo", []);
    expect(await db.weather.count()).toBe(5);
    await replaceWeather(db, "lisbon-demo", [{ date: "2027-04-09", hi: 30, lo: 20, precipMm: 0, source: "forecast" }]);
    expect(await db.weather.count()).toBe(5);
    expect((await db.weather.get(["lisbon-demo", "2027-04-09"]))!.hi).toBe(30);
  });

  it("falls back to cached FX rates when the fetch fails", async () => {
    expect(await refreshFx(db, "USD", ["EUR"], async () => ({ EUR: 1.1 }))).toEqual({ EUR: 1.1 });
    expect(await refreshFx(db, "USD", ["EUR"], async () => { throw new Error("offline"); })).toEqual({ EUR: 1.1 });
    expect(await refreshFx(db, "JPY", ["EUR"], async () => { throw new Error("offline"); })).toEqual({});
  });

  it("clearAll wipes data", async () => {
    await seedDemoIfEmpty(db);
    await clearAll(db);
    expect(await db.trips.count()).toBe(0);
  });
});
