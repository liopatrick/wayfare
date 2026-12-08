"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ImportedBooking, createClaudeExtractor, draftToRecords, importText, withDailyCap,
  type ImportRecords, type ImportResult,
} from "@wayfare/core";
import { dexieParseCache, getDb, saveImport } from "../../lib/db";

const KINDS = ["flight", "lodging", "rail", "tour", "restaurant"] as const;

const capStore = {
  get: (k: string) => Number(localStorage.getItem(k) ?? 0),
  set: (k: string, n: number) => localStorage.setItem(k, String(n)),
};

export default function ImportPage() {
  return <Suspense fallback={<main><p className="muted">Loading…</p></main>}><ImportView /></Suspense>;
}

function ImportView() {
  const preselected = useSearchParams().get("trip") ?? "";
  const trips = useLiveQuery(() => getDb().trips.toArray(), []);
  const [tripId, setTripId] = useState(preselected);
  useEffect(() => {
    if (!tripId && trips?.length) setTripId(trips[0]!.id);
  }, [trips, tripId]);
  const legs = useLiveQuery(() => (tripId ? getDb().legs.where("tripId").equals(tripId).first() : undefined), [tripId]);
  const [text, setText] = useState("");
  const [apiKey, setApiKey] = useState(""); // held in memory only; never persisted or sent anywhere but api.anthropic.com
  const [result, setResult] = useState<ImportResult>();
  const [drafts, setDrafts] = useState<ImportedBooking[]>([]);
  const [saved, setSaved] = useState<ImportRecords[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function run() {
    setBusy(true); setError(undefined); setResult(undefined);
    try {
      const extractor = apiKey
        ? withDailyCap(createClaudeExtractor({ apiKey }), capStore, 10, () => new Date().toISOString().slice(0, 10))
        : undefined;
      const r = await importText(text, { extractor, cache: dexieParseCache(getDb()) });
      setResult(r);
      setDrafts(r.drafts);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  function update(i: number, patch: Partial<ImportedBooking>) {
    setDrafts((d) => d.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  }

  async function confirm(i: number) {
    const parsed = ImportedBooking.safeParse(drafts[i]);
    if (!parsed.success) { setError(parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")); return; }
    if (!tripId) { setError("Choose a trip first."); return; }
    setError(undefined);
    const rec = draftToRecords(parsed.data, {
      tripId, legId: legs?.id, hash: result?.hash, newId: () => crypto.randomUUID(), now: new Date().toISOString(),
    });
    try {
      const { duplicate } = await saveImport(getDb(), rec);
      if (duplicate) { setError("This booking was already imported."); return; }
    } catch {
      setError("Couldn't save to this device (storage unavailable or full).");
      return;
    }
    setSaved((s) => [...s, rec]);
    setDrafts((d) => d.filter((_, k) => k !== i));
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    if (f.type === "application/pdf" || f.name.endsWith(".pdf")) {
      setError("PDF import isn't wired up yet. Paste the text for now.");
      return;
    }
    setText(await f.text()); // .ics, .txt, .eml
  }

  return (
    <main>
      <a href={tripId ? `/trip?id=${encodeURIComponent(tripId)}` : "/"}>← Back</a>
      <h1>Import a booking</h1>
      {trips && trips.length === 0 ? (
        <p className="warn">Create a trip first, then import bookings into it.</p>
      ) : (
        <label>Add to trip{" "}
          <select value={tripId} onChange={(e) => setTripId(e.target.value)}>
            {trips?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      )}
      <p className="muted">Paste a confirmation email or upload an .ics/.txt file. Templates handle common formats free; unusual ones can use AI with your own key.</p>

      <textarea rows={10} style={{ width: "100%" }} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste confirmation text…" />
      <div className="row">
        <input ref={fileRef} type="file" accept=".ics,.txt,.eml,.pdf" onChange={(e) => onFile(e.target.files?.[0])} />
        <input type="password" autoComplete="off" placeholder="Anthropic API key (optional)" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        <button onClick={run} disabled={busy || !text.trim()}>{busy ? "Reading…" : "Read booking"}</button>
      </div>
      <p className="muted">Your text and key stay in this browser. Text is sent only to Anthropic, and only if you add a key and no template matches. Max 10 AI reads per day.</p>

      {error && <p className="error">{error}</p>}
      {result && (
        <p className="muted">
          Source: {result.source}{result.templateName ? ` (${result.templateName})` : ""} · {drafts.length} to review
          {result.rejected.length > 0 && ` · ${result.rejected.length} unreadable`}
        </p>
      )}
      {result?.source === "none" && <p className="warn">Nothing recognized. Add an API key to try AI extraction, or add the item manually.</p>}

      {drafts.map((d, i) => (
        <section className="card" key={i}>
          <strong>Review</strong>
          <div className="row"><label>Type</label>
            <select value={d.kind} onChange={(e) => update(i, { kind: e.target.value as ImportedBooking["kind"] })}>
              {KINDS.map((k) => <option key={k}>{k}</option>)}
            </select></div>
          <div className="row"><label>Title</label><input value={d.title} onChange={(e) => update(i, { title: e.target.value })} /></div>
          <div className="row"><label>Start</label><input value={d.startTs} onChange={(e) => update(i, { startTs: e.target.value })} /></div>
          <div className="row"><label>End</label><input value={d.endTs ?? ""} onChange={(e) => update(i, { endTs: e.target.value || undefined })} /></div>
          <div className="row"><label>Confirmation</label><input value={d.confirmationNo ?? ""} onChange={(e) => update(i, { confirmationNo: e.target.value || undefined })} /></div>
          <div className="row"><label>Total</label>
            <span>
              <input type="number" value={d.totalAmount ?? ""} onChange={(e) => update(i, { totalAmount: e.target.value === "" ? undefined : Number(e.target.value) })} />
              <input size={4} maxLength={3} value={d.currency ?? ""} onChange={(e) => update(i, { currency: e.target.value.toUpperCase() || undefined })} />
            </span></div>
          {d.cancelBy && <div className="muted">Free cancellation until {d.cancelBy.replace("T", " ")}</div>}
          <button onClick={() => confirm(i)}>Add to trip</button>
        </section>
      ))}

      {saved.length > 0 && (
        <>
          <h2>Saved</h2>
          <p className="muted">Stored on this device. <a href={`/trip?id=${encodeURIComponent(tripId)}`}>View on the trip timeline →</a></p>
          {saved.map((s) => (
            <div className="card" key={s.item.id}>
              <div className="row"><span>{s.item.title}</span><span className="muted">{s.item.startTs.replace("T", " ")}</span></div>
              {s.expense && <div className="muted">Budget: {s.expense.category} · {s.expense.amount} {s.expense.currency} (actual)</div>}
            </div>
          ))}
        </>
      )}
    </main>
  );
}
