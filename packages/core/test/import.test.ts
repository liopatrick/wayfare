import { describe, expect, it, vi } from "vitest";
import {
  importText, draftToRecords, memoryCache, parseMoney, parseDateTime, parseIcs,
  withDailyCap, fixtureExtractor, createClaudeExtractor, summarize,
} from "../src";

const FLIGHT = `Your flight confirmation
Booking reference: XK92QD
Airline: TAP Air Portugal
Flight number: TP 1234
JFK to LIS
Departs: April 9, 2027 at 21:40
Arrives: April 10, 2027 at 09:55
Total paid: $612.40`;

const HOTEL = `Thanks for booking with Casa Alfama!
Confirmation number: 88213377
Property: Casa Alfama Apartments
Address: Rua de São Pedro 12, Lisbon
Check-in: 9 April 2027, 3:00 PM
Check-out: 13 April 2027, 11:00 AM
Total price: €410,00
Free cancellation until April 5, 2027`;

const ICS = `BEGIN:VCALENDAR
BEGIN:VEVENT
DTSTART:20270412T203000
DTEND:20270412T223000
SUMMARY:Fado dinner reservation
LOCATION:Alfama\\, Lisbon
DESCRIPTION:Booking reference ABC12345
END:VEVENT
END:VCALENDAR`;

describe("parsing helpers", () => {
  it("parses money in US and EU formats", () => {
    expect(parseMoney("$1,234.50")).toEqual({ amount: 1234.5, currency: "USD" });
    expect(parseMoney("€410,00")).toEqual({ amount: 410, currency: "EUR" });
    expect(parseMoney("1.234,50 EUR")).toEqual({ amount: 1234.5, currency: "EUR" });
    expect(parseMoney("410")).toBeUndefined(); // no currency: don't guess
  });
  it("parses dates", () => {
    expect(parseDateTime("April 9, 2027 at 9:40 PM")).toBe("2027-04-09T21:40");
    expect(parseDateTime("9 April 2027, 3:00 PM")).toBe("2027-04-09T15:00");
    expect(parseDateTime("2027-04-09 12:05 AM")).toBe("2027-04-09T00:05");
  });
});

describe("importText", () => {
  it("parses a flight via template without calling the LLM", async () => {
    const extractor = vi.fn();
    const r = await importText(FLIGHT, { extractor });
    expect(r.source).toBe("template");
    expect(extractor).not.toHaveBeenCalled();
    expect(r.drafts[0]).toMatchObject({
      kind: "flight", title: "TP1234 JFK → LIS", startTs: "2027-04-09T21:40",
      endTs: "2027-04-10T09:55", confirmationNo: "XK92QD", totalAmount: 612.4, currency: "USD",
    });
  });

  it("parses lodging with cancel-by", async () => {
    const r = await importText(HOTEL);
    expect(r.drafts[0]).toMatchObject({
      kind: "lodging", startTs: "2027-04-09T15:00", endTs: "2027-04-13T11:00",
      totalAmount: 410, currency: "EUR", cancelBy: "2027-04-05T23:59", confirmationNo: "88213377",
    });
  });

  it("parses .ics", async () => {
    const r = await importText(ICS);
    expect(r.source).toBe("ics");
    expect(r.drafts[0]).toMatchObject({ kind: "restaurant", startTs: "2027-04-12T20:30", location: "Alfama, Lisbon", confirmationNo: "ABC12345" });
  });

  it("falls back to the extractor and rejects invalid drafts", async () => {
    const extractor = vi.fn().mockResolvedValue([
      { kind: "tour", provider: "GYG", title: "Sintra tour", startTs: "2027-04-11T09:00" },
      { kind: "tour", provider: "GYG", title: "Bad", startTs: "tomorrow" },
    ]);
    const r = await importText("Some unusual vendor email", { extractor });
    expect(r.source).toBe("llm");
    expect(r.drafts).toHaveLength(1);
    expect(r.rejected).toHaveLength(1);
  });

  it("returns none when nothing matches and no extractor", async () => {
    expect((await importText("hello")).source).toBe("none");
  });

  it("caches by hash so identical text never re-bills", async () => {
    const extractor = vi.fn().mockResolvedValue([{ kind: "tour", provider: "X", title: "T", startTs: "2027-04-11T09:00" }]);
    const cache = memoryCache();
    await importText("weird email", { extractor, cache });
    const second = await importText("weird email", { extractor, cache });
    expect(extractor).toHaveBeenCalledTimes(1);
    expect(second.source).toBe("cache");
  });
});

describe("draftToRecords + budget link", () => {
  it("creates linked item/booking/expense and the actual replaces the estimate", async () => {
    const { drafts } = await importText(HOTEL);
    let n = 0;
    const rec = draftToRecords(drafts[0]!, { tripId: "t", newId: () => `id${++n}`, now: "2027-03-01T00:00:00Z" });
    expect(rec.item.bookingId).toBe(rec.booking.id);
    expect(rec.item.expenseId).toBe(rec.expense!.id);
    expect(rec.expense).toMatchObject({ category: "Lodging", isEstimate: false, itemId: rec.item.id });

    const s = summarize(
      [{ id: "c", tripId: "t", name: "Lodging", targetAmount: 500 }],
      [{ id: "est", tripId: "t", itemId: rec.item.id, category: "Lodging", amount: 300, currency: "EUR", isEstimate: true }, rec.expense!],
      "EUR", {},
    );
    expect(s.totalProjected).toBe(410);
  });
});

describe("LLM helpers", () => {
  it("enforces the daily cap", async () => {
    const store = new Map<string, number>();
    const ex = withDailyCap(async () => [], { get: (k) => store.get(k) ?? 0, set: (k, n) => void store.set(k, n) }, 2, () => "d1");
    await ex("a"); await ex("b");
    await expect(ex("c")).rejects.toThrow(/limit/i);
  });

  it("fixture extractor matches by needle", async () => {
    const ex = fixtureExtractor({ Sintra: [{ kind: "tour", title: "Sintra" }] });
    expect(await ex("Sintra tickets")).toHaveLength(1);
    expect(await ex("other")).toEqual([]);
  });

  it("claude extractor sends forced tool call and reads tool_use; errors don't leak body", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ content: [{ type: "tool_use", input: { bookings: [{ a: 1 }] } }] }) });
    const out = await createClaudeExtractor({ apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch })("text");
    expect(out).toEqual([{ a: 1 }]);
    const body = JSON.parse(fetchImpl.mock.calls[0]![1].body);
    expect(body.tool_choice).toEqual({ type: "tool", name: "record_bookings" });

    const bad = vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => "secret user text" });
    await expect(createClaudeExtractor({ apiKey: "k", fetchImpl: bad as unknown as typeof fetch })("x")).rejects.toThrow("401");
  });

  it("parseIcs unfolds lines", () => {
    const r = parseIcs("BEGIN:VEVENT\nDTSTART:20270410T090000\nSUMMARY:Long\n  title\nEND:VEVENT");
    expect(r[0]!.title).toBe("Long title");
  });
});
