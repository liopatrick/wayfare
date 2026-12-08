import { ImportedBooking, type Booking, type Expense, type Item } from "../types";
import { isIcs, parseIcs } from "./ics";
import type { Extractor } from "./llm";
import { addMinutes, sha256 } from "./parse";
import { templates } from "./templates";

export type DraftSource = "template" | "ics" | "llm";

export type ImportResult = {
  hash: string;
  source: DraftSource | "cache" | "none";
  drafts: ImportedBooking[];
  /** Drafts that failed schema validation, with reasons, so the UI can show "couldn't read X". */
  rejected: { reason: string }[];
  templateName?: string;
};

/** Cache keyed by hash of raw text, so identical imports never call the LLM twice. */
export type ParseCache = {
  get(hash: string): Promise<ImportedBooking[] | undefined>;
  set(hash: string, drafts: ImportedBooking[]): Promise<void>;
};

export function memoryCache(): ParseCache {
  const m = new Map<string, ImportedBooking[]>();
  return { get: async (h) => m.get(h), set: async (h, d) => void m.set(h, d) };
}

function validate(raw: unknown[]): Pick<ImportResult, "drafts" | "rejected"> {
  const drafts: ImportedBooking[] = [];
  const rejected: { reason: string }[] = [];
  for (const r of raw) {
    const p = ImportedBooking.safeParse(r);
    if (p.success) drafts.push(p.data);
    else rejected.push({ reason: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
  }
  return { drafts, rejected };
}

export type PipelineDeps = { extractor?: Extractor; cache?: ParseCache };

/**
 * raw text -> .ics | template | LLM fallback -> Zod validation -> drafts for the review screen.
 * Raw text is hashed and then dropped; only the hash and parsed drafts are returned.
 */
export async function importText(text: string, deps: PipelineDeps = {}): Promise<ImportResult> {
  const hash = await sha256(text.trim());

  const cached = await deps.cache?.get(hash);
  if (cached) return { hash, source: "cache", drafts: cached, rejected: [] };

  const finish = async (source: DraftSource, raw: unknown[], templateName?: string): Promise<ImportResult> => {
    const v = validate(raw);
    if (v.drafts.length) await deps.cache?.set(hash, v.drafts);
    return { hash, source: v.drafts.length || v.rejected.length ? source : "none", templateName, ...v };
  };

  if (isIcs(text)) {
    const r = await finish("ics", parseIcs(text));
    if (r.drafts.length) return r;
  }

  for (const t of templates) {
    if (!t.matches(text)) continue;
    const draft = t.extract(text);
    if (!draft) continue;
    const r = await finish("template", [draft], t.name);
    if (r.drafts.length) return r; // templates that produce invalid output fall through to the LLM
  }

  if (deps.extractor) return finish("llm", await deps.extractor(text));
  return { hash, source: "none", drafts: [], rejected: [] };
}

const CATEGORY: Record<ImportedBooking["kind"], string> = {
  flight: "Transport", rail: "Transport", lodging: "Lodging", tour: "Activities", restaurant: "Food",
};
const ITEM_TYPE: Record<ImportedBooking["kind"], Item["type"]> = {
  flight: "flight", rail: "transit", lodging: "lodging", tour: "activity", restaurant: "meal",
};
const DEFAULT_MINUTES: Record<ImportedBooking["kind"], number> = {
  flight: 120, rail: 120, lodging: 30, tour: 120, restaurant: 90,
};

export type ImportRecords = { item: Item; booking: Booking; expense?: Expense };

/**
 * Atomically-created records from a user-confirmed draft. The expense is an actual (isEstimate: false)
 * linked to the item, so the budget replaces any earlier estimate for it.
 */
export function draftToRecords(
  draft: ImportedBooking,
  ctx: { tripId: string; legId?: string; hash?: string; newId: () => string; now: string },
): ImportRecords {
  const itemId = ctx.newId();
  const bookingId = ctx.newId();
  const expenseId = draft.totalAmount != null && draft.currency ? ctx.newId() : undefined;
  const end = draft.endTs ?? addMinutes(draft.startTs, DEFAULT_MINUTES[draft.kind]);

  return {
    item: {
      id: itemId, tripId: ctx.tripId, legId: ctx.legId, type: ITEM_TYPE[draft.kind], title: draft.title,
      startTs: draft.startTs, endTs: end > draft.startTs ? end : addMinutes(draft.startTs, DEFAULT_MINUTES[draft.kind]),
      notes: draft.location, bookingId, expenseId, source: "import", verifiedAt: ctx.now, updatedAt: ctx.now,
    },
    booking: {
      id: bookingId, tripId: ctx.tripId, provider: draft.provider, confirmationNo: draft.confirmationNo,
      cancelBy: draft.cancelBy, rawTextHash: ctx.hash, parsedJson: draft,
    },
    expense: expenseId
      ? { id: expenseId, tripId: ctx.tripId, itemId, category: CATEGORY[draft.kind], amount: draft.totalAmount!, currency: draft.currency!, isEstimate: false }
      : undefined,
  };
}
