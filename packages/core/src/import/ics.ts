import type { ImportedBooking } from "../types";

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function unescape(v: string): string {
  return v.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");
}

/** 20270410T093000(Z) or 20270410 -> local "YYYY-MM-DDTHH:mm". Z times are kept as written (UTC). */
function icsDate(v: string): string | undefined {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return undefined;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "00"}:${m[5] ?? "00"}`;
}

export function isIcs(text: string): boolean {
  return /^BEGIN:VCALENDAR/m.test(text);
}

/** Parse VEVENTs into drafts. Kind is guessed from the text; the user corrects it on review. */
export function parseIcs(text: string): Partial<ImportedBooking>[] {
  const out: Partial<ImportedBooking>[] = [];
  let ev: Record<string, string> | undefined;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") ev = {};
    else if (line === "END:VEVENT" && ev) {
      const startTs = ev.DTSTART ? icsDate(ev.DTSTART) : undefined;
      if (startTs && ev.SUMMARY) {
        const blob = `${ev.SUMMARY} ${ev.DESCRIPTION ?? ""}`;
        const kind: ImportedBooking["kind"] = /flight|airline/i.test(blob) ? "flight"
          : /hotel|check[- ]?in|stay/i.test(blob) ? "lodging"
          : /train|rail/i.test(blob) ? "rail"
          : /dinner|lunch|restaurant|reservation/i.test(blob) ? "restaurant" : "tour";
        out.push({
          kind,
          provider: ev.ORGANIZER?.replace(/^mailto:/i, "") ?? ev.SUMMARY,
          title: ev.SUMMARY,
          startTs,
          endTs: ev.DTEND ? icsDate(ev.DTEND) : undefined,
          location: ev.LOCATION,
          confirmationNo: ev.DESCRIPTION?.match(/(?:confirmation|booking|reservation|reference)(?:\s+(?:number|no\.?|code|reference|ref))?[\s:#-]*(?=[A-Z0-9-]*\d)([A-Z0-9-]{5,})/i)?.[1],
        });
      }
      ev = undefined;
    } else if (ev) {
      const i = line.indexOf(":");
      if (i > 0) {
        const key = line.slice(0, i).split(";")[0]!.toUpperCase();
        ev[key] = unescape(line.slice(i + 1));
      }
    }
  }
  return out;
}
