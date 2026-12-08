const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const pad = (n: number) => String(n).padStart(2, "0");

export function parseTime(s: string): string | undefined {
  const m = s.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?/i);
  if (!m) return undefined;
  let h = Number(m[1]);
  const ap = m[3]?.toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (h > 23) return undefined;
  return `${pad(h)}:${m[2]}`;
}

/** Returns local "YYYY-MM-DDTHH:mm" or undefined. Handles ISO, "April 9, 2027", "9 April 2027". */
export function parseDateTime(input: string, defaultTime = "00:00"): string | undefined {
  const s = input.trim();
  const time = parseTime(s) ?? defaultTime;

  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}T${time}`;

  const mdy = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
  const mdyMonth = mdy ? MONTHS[mdy[1]!.slice(0, 3).toLowerCase()] : undefined;
  if (mdy && mdyMonth) return `${mdy[3]}-${pad(mdyMonth)}-${pad(Number(mdy[2]))}T${time}`;

  const dmy = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/);
  const dmyMonth = dmy ? MONTHS[dmy[2]!.slice(0, 3).toLowerCase()] : undefined;
  if (dmy && dmyMonth) return `${dmy[3]}-${pad(dmyMonth)}-${pad(Number(dmy[1]))}T${time}`;

  return undefined;
}

export function addMinutes(ts: string, minutes: number): string {
  const [d, t] = ts.split("T");
  const [y, mo, da] = d!.split("-").map(Number);
  const [h, mi] = t!.split(":").map(Number);
  const ms = Date.UTC(y!, mo! - 1, da!, h!, mi!) + minutes * 60000;
  return new Date(ms).toISOString().slice(0, 16);
}

const SYMBOLS: Record<string, string> = { "€": "EUR", "£": "GBP", "$": "USD" };
const CODES = ["EUR", "USD", "GBP", "CAD", "AUD", "CHF", "JPY", "SEK", "NOK", "DKK", "CZK", "PLN", "MXN", "NZD", "SGD", "HKD", "THB", "INR"];

export function parseMoney(s: string): { amount: number; currency: string } | undefined {
  const num = s.match(/\d[\d.,]*/);
  if (!num) return undefined;
  const sym = s.match(/[€£$]/)?.[0];
  const code = s.match(new RegExp(`\\b(${CODES.join("|")})\\b`))?.[1];
  const currency = code ?? (sym ? SYMBOLS[sym] : undefined);
  if (!currency) return undefined;

  let raw = num[0].replace(/[.,]+$/, "");
  const lastDot = raw.lastIndexOf(".");
  const lastComma = raw.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    // the later separator is the decimal mark
    raw = lastDot > lastComma ? raw.replace(/,/g, "") : raw.replace(/\./g, "").replace(",", ".");
  } else if (lastComma >= 0) {
    raw = /,\d{2}$/.test(raw) ? raw.replace(",", ".") : raw.replace(/,/g, "");
  }
  const amount = Number(raw);
  return Number.isFinite(amount) ? { amount, currency } : undefined;
}

/** Find "Label: value" on a line. `labels` are regex fragments. */
export function field(text: string, labels: string[]): string | undefined {
  const re = new RegExp(`^[ \\t>*-]*(?:${labels.join("|")})[ \\t]*[:\\u2013-][ \\t]*(.+?)[ \\t]*$`, "im");
  return text.match(re)?.[1];
}

/** SHA-256 hex via Web Crypto (browser and Node 20+). */
export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
