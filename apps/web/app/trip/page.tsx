"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  buildItem, categoryForType, checkDay, computeTripHealth, eachDay, fetchTripWeather, safeToSpendPerDay, searchPlaces, summarize, weatherFit,
  type Item, type ItemType, type Place,
} from "@wayfare/core";
import { deleteItem, getDb, moveItem, refreshFx, replaceWeather, saveItem } from "../../lib/db";
import { buildMapData, dayColor, tripBounds } from "@wayfare/core";
import OfflineMapPanel from "./OfflineMapPanel";

// MapLibre touches `window`, so it only loads in the browser, and only when the Map tab is opened.
const TripMap = dynamic(() => import("./TripMap"), { ssr: false, loading: () => <div className="map-wrap"><div className="map-msg">Loading map…</div></div> });

const TYPES: ItemType[] = ["activity", "meal", "transit", "flight", "lodging", "free"];
const today = () => new Date().toISOString().slice(0, 10);

export default function TripPage() {
  return <Suspense fallback={<main><p className="muted">Loading…</p></main>}><TripView /></Suspense>;
}

type Editing = { item?: Item; date: string };

function TripView() {
  const id = useSearchParams().get("id") ?? "";
  const db = getDb();
  const [editing, setEditing] = useState<Editing>();
  const [dragId, setDragId] = useState<string>();
  const [dropDate, setDropDate] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [rates, setRates] = useState<Record<string, number>>({});
    const [hiddenDays, setHiddenDays] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string>();

  const data = useLiveQuery(async () => {
    const trip = await db.trips.get(id);
    if (!trip) return null;
    return {
      trip,
      leg: (await db.legs.where("tripId").equals(id).first()),
      items: await db.items.where("[tripId+startTs]").between([id, ""], [id, "￿"]).toArray(),
      weather: await db.weather.where("tripId").equals(id).toArray(),
      categories: await db.budgetCategories.where("tripId").equals(id).toArray(),
      expenses: await db.expenses.where("tripId").equals(id).toArray(),
      bookings: await db.bookings.where("tripId").equals(id).toArray(),
    };
  }, [id]);

  const trip = data?.trip;
  const leg = data?.leg;
  const currencies = data ? Array.from(new Set(data.expenses.map((e) => e.currency))).join(",") : "";

  const refreshWeather = useCallback(async () => {
    if (!trip || !leg) return;
    setStatus("Updating weather…");
    const r = await fetchTripWeather(leg.lat, leg.lon, trip.start, trip.end, today());
    await replaceWeather(db, trip.id, r.days);
    setStatus(r.errors.length ? (r.days.length ? "Some weather data couldn't be loaded; showing what we have." : "Weather unavailable (offline?). Showing saved data.") : undefined);
  }, [db, trip, leg]);

  // Fetch weather once per visit if the trip has none for its dates yet.
  useEffect(() => {
    if (data && trip && data.weather.length === 0) void refreshWeather();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.id, data?.weather.length === 0]);

  // Exchange rates: cached ones first, then refresh in the background.
  useEffect(() => {
    if (!trip) return;
    const list = currencies.split(",").filter(Boolean);
    refreshFx(db, trip.homeCurrency, list).then(setRates);
  }, [db, trip, currencies]);

  // Map data. Hooks must run before the early returns below, so this tolerates `data` not being loaded yet.
  const mapItems = data?.items;
  const mapDays = useMemo(() => (data ? Array.from(new Set([...eachDay(data.trip.start, data.trip.end), ...data.items.map((i) => i.startTs.slice(0, 10))])).sort() : []), [data]);
  const mapData = useMemo(() => buildMapData(mapItems ?? [], mapDays), [mapItems, mapDays]);
  const visible = useMemo(() => ({
    points: mapData.points.filter((p) => !hiddenDays.includes(p.day)),
    routes: mapData.routes.filter((r) => !hiddenDays.includes(r.day)),
  }), [mapData, hiddenDays]);
  const savedArea = useMemo(
    () => tripBounds(mapData.points.map((p) => ({ lat: p.lat, lon: p.lon })), leg ? { lat: leg.lat, lon: leg.lon } : undefined),
    [mapData, leg],
  );

  if (data === undefined) return <main><p className="muted">Loading…</p></main>;
  if (data === null || !trip) return <main><Link href="/">← Trips</Link><p>Trip not found. It may have been deleted.</p></main>;

  const { items, weather, categories, expenses, bookings } = data;
  const allRates: Record<string, number> = rates; // only fetched/cached rates; never a guessed fallback
  const missingRates = Array.from(new Set(expenses.map((e) => e.currency))).filter((c) => c !== trip.homeCurrency && allRates[c] == null);
  const tripDays = eachDay(trip.start, trip.end);
  const extraDays = Array.from(new Set(items.map((i) => i.startTs.slice(0, 10)))).filter((d) => !tripDays.includes(d));
  const days = [...tripDays, ...extraDays].sort();

  let budget: ReturnType<typeof summarize> | undefined;
  try { budget = summarize(categories, expenses.filter((e) => !missingRates.includes(e.currency)), trip.homeCurrency, allRates); } catch { /* shown below */ }
  const t0 = today();
  const daysLeft = Math.max(1, eachDay(t0 > trip.start ? t0 : trip.start, trip.end).length);

  const health = computeTripHealth({ trip, items, bookings, weather, budget, missingRates, today: t0 });

  const fmt = (n: number) => `${trip.homeCurrency} ${n.toFixed(0)}`;

  async function drop(date: string) {
    setDropDate(undefined);
    if (dragId) await moveItem(db, dragId, date);
    setDragId(undefined);
  }

  return (
    <main className="wide">
      <Link href="/">← Trips</Link>
      <h1>{trip.name}</h1>
      <p className="muted">{leg?.placeName} · {trip.start} → {trip.end} · {trip.pace} pace · stored on this device</p>
      <p>
        <Link href={`/import?trip=${encodeURIComponent(trip.id)}`}>+ Import a booking</Link> ·{" "}
        <button onClick={refreshWeather}>Refresh weather</button>
      </p>
      {status && <p className="warn" role="status">{status}</p>}

      <h2>Itinerary</h2>
      <div className="split">
        <div className="split-list">
      <p className="muted">Drag an item onto another day to move it, or use Edit.</p>
      {days.map((d) => {
        const dayItems = items.filter((i) => i.startTs.slice(0, 10) === d);
        const wx = weather.find((w) => w.date === d);
        const fit = wx ? weatherFit(wx) : undefined;
        const warnings = checkDay(dayItems, { pace: trip.pace });
        return (
          <section
            className={`card${dropDate === d ? " drop" : ""}`} key={d}
            onDragOver={(e) => { if (dragId) { e.preventDefault(); setDropDate(d); } }}
            onDragLeave={() => setDropDate((x) => (x === d ? undefined : x))}
            onDrop={(e) => { e.preventDefault(); void drop(d); }}
          >
            <div className="row">
              <strong>{d}{!tripDays.includes(d) && <span className="muted"> (outside trip dates)</span>}</strong>
              {wx && fit && <span className={`tag ${fit}`}>{Math.round(wx.hi)}°/{Math.round(wx.lo)}° · {fit}{wx.source === "climate-normal" ? " · typical" : ""}</span>}
            </div>
            {dayItems.length === 0 && <div className="muted">Nothing planned.</div>}
            {dayItems.map((i) => (
              <div className="row item" key={i.id} draggable onDragStart={() => setDragId(i.id)} onDragEnd={() => { setDragId(undefined); setDropDate(undefined); }}>
                <span>{i.title}{i.source === "import" && <span className="tag"> imported</span>}</span>
                <span className="muted">
                  {i.startTs.slice(11)}–{i.endTs.slice(5, 10) !== i.startTs.slice(5, 10) ? `${i.endTs.slice(5, 10)} ` : ""}{i.endTs.slice(11)}{" "}
                  <button onClick={() => setEditing({ item: i, date: d })}>Edit</button>{" "}
                  <button aria-label={`Delete ${i.title}`} onClick={() => { if (confirm(`Delete "${i.title}"?`)) void deleteItem(db, i.id); }}>✕</button>
                </span>
              </div>
            ))}
            {warnings.map((w, k) => <div key={k} className={w.severity}>⚠ {w.message}</div>)}
            <button onClick={() => setEditing({ date: d })}>+ Add item</button>
          </section>
        );
      })}

        </div>
        <aside className="split-map">
        <section aria-label="Map view">
          <div className="daychips" role="group" aria-label="Show days on the map">
            {days.map((d, i) => {
              const on = !hiddenDays.includes(d);
              return (
                <button key={d} style={{ ["--c" as string]: dayColor(i) }} aria-pressed={on}
                  onClick={() => setHiddenDays((h) => (h.includes(d) ? h.filter((x) => x !== d) : [...h, d]))}>{d.slice(5)}</button>
              );
            })}
          </div>
          <TripMap points={visible.points} routes={visible.routes} center={leg ? { lat: leg.lat, lon: leg.lon } : undefined} selectedId={selectedId} onSelect={setSelectedId} />
          <p className="muted">Pins are numbered in time order within each day. Dashed lines connect stops in order; they are straight lines, not real routes.</p>
          {mapData.points.length === 0 && <p className="warn">No items have a place yet. Edit an item and use &quot;Place&quot; to put it on the map.</p>}
          {mapData.unlocated.length > 0 && (
            <p className="warn">
              {mapData.unlocated.length} item{mapData.unlocated.length === 1 ? "" : "s"} not on the map (no place set):{" "}
              {mapData.unlocated.slice(0, 4).map((i, k) => <span key={i.id}>{k > 0 && ", "}<button className="link" onClick={() => setEditing({ item: i, date: i.startTs.slice(0, 10) })}>{i.title}</button></span>)}
              {mapData.unlocated.length > 4 && ` and ${mapData.unlocated.length - 4} more`}
            </p>
          )}
          {selectedId && (() => { const p = mapData.points.find((x) => x.id === selectedId); return p ? <p><strong>{p.order}. {p.title}</strong> <span className="muted">{p.day} {p.startTs.slice(11)}</span></p> : null; })()}
          {savedArea && <OfflineMapPanel bounds={savedArea} />}
        </section>
        </aside>
      </div>

      {editing && trip && (
        <ItemForm
          key={editing.item?.id ?? "new"} editing={editing} tripId={trip.id} legId={leg?.id} currency={trip.homeCurrency}
          estimate={editing.item ? expenses.find((e) => e.itemId === editing.item!.id) : undefined}
          onClose={() => setEditing(undefined)}
        />
      )}

      <div className="bottom-cards">
      <section className="card" aria-label="Budget">
        <h2>Budget</h2>
        {missingRates.length > 0 && <p className="warn">No exchange rate for {missingRates.join(", ")} yet, so those expenses are left out. Connect to the internet to fetch rates.</p>}
        {budget && (
          <>
            {budget.byCategory.map((c) => (
              <div className="row" key={c.name}>
                <span>{c.name}</span>
                <span className={c.projected > c.target ? "error" : ""}>{fmt(c.projected)} / {fmt(c.target)}</span>
              </div>
            ))}
            <hr />
            <div className="row"><strong>Remaining (incl. 10% buffer)</strong><strong className={budget.remaining < 0 ? "error" : ""}>{fmt(budget.remaining)}</strong></div>
            <div className="muted">Safe to spend: {fmt(safeToSpendPerDay(budget.remaining, daysLeft))}/day</div>
          </>
        )}
      </section>

      <section className="card" aria-label="Trip health">
        <h2>Trip health</h2>
        <div className="row">
          <strong className={`score ${health.grade}`} aria-label={`Trip health ${health.score} out of 100`}>{health.score}<span className="muted">/100</span></strong>
          <span className="muted">{health.grade.replace("-", " ")}</span>
        </div>
        <div className="health-cats">
          {health.categories.map((c) => (
            <div className="row" key={c.id}>
              <span>{c.label}</span>
              <span className={c.score < 60 ? "error" : c.score < 90 ? "warn" : "muted"}>{c.score}</span>
            </div>
          ))}
        </div>
        {health.issues.length === 0
          ? <p className="muted">Nothing to fix. Checks cover your schedule, budget, lodging, weather and cancellation dates; documents, insurance and connectivity aren&apos;t tracked.</p>
          : (
            <ul className="health-issues">
              {health.issues.map((x, k) => {
                const target = x.itemIds[0] ? items.find((i) => i.id === x.itemIds[0]) : undefined;
                return (
                  <li key={k} className={x.severity}>
                    {x.message} <span className="muted">Fix: {x.fix}</span>{" "}
                    {target && <button className="link" onClick={() => setEditing({ item: target, date: target.startTs.slice(0, 10) })}>Edit &quot;{target.title}&quot;</button>}
                  </li>
                );
              })}
            </ul>
          )}
      </section>

      </div>
    </main>
  );
}

function ItemForm({ editing, tripId, legId, currency, estimate, onClose }: {
  editing: Editing; tripId: string; legId?: string; currency: string; estimate?: { amount: number; currency: string; isEstimate: boolean }; onClose: () => void;
}) {
  const db = getDb();
  const it = editing.item;
  const [title, setTitle] = useState(it?.title ?? "");
  const [type, setType] = useState<ItemType>(it?.type ?? "activity");
  const [date, setDate] = useState(it?.startTs.slice(0, 10) ?? editing.date);
  const [startTime, setStartTime] = useState(it?.startTs.slice(11, 16) ?? "10:00");
  const [endDate, setEndDate] = useState(it && it.endTs.slice(0, 10) !== it.startTs.slice(0, 10) ? it.endTs.slice(0, 10) : "");
  const [endTime, setEndTime] = useState(it?.endTs.slice(11, 16) ?? "11:00");
  const [notes, setNotes] = useState(it?.notes ?? "");
  const [cost, setCost] = useState(estimate?.isEstimate ? String(estimate.amount) : "");
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);
  const [coords, setCoords] = useState<{ lat?: number; lon?: number; label?: string }>({ lat: it?.lat, lon: it?.lon, label: it?.placeRef });
  const [error, setError] = useState<string>();
  const hasActual = !!estimate && !estimate.isEstimate;

  async function findPlace() {
    try { setPlaces(await searchPlaces(query)); setError(undefined); } catch { setError("Place search is unavailable right now."); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = buildItem(
      { title, type, date, endDate: endDate || undefined, startTime, endTime, lat: coords.lat, lon: coords.lon, placeRef: coords.label, notes },
      { id: it?.id ?? crypto.randomUUID(), tripId, legId, now: new Date().toISOString(), existing: it },
    );
    if (!r.ok) { setError(r.error); return; }
    const amount = cost.trim() === "" ? undefined : Number(cost);
    if (amount != null && (!Number.isFinite(amount) || amount < 0)) { setError("Cost must be a number, 0 or more"); return; }
    const category = categoryForType(type);
    try {
      await saveItem(db, r.value, amount && category && !hasActual ? { amount, currency, category } : undefined);
      onClose();
    } catch { setError("Couldn't save to this device (storage unavailable or full)."); }
  }

  return (
    <section className="card" aria-label={it ? "Edit item" : "Add item"}>
      <form onSubmit={submit} className="form">
        <strong>{it ? "Edit item" : "Add item"}</strong>
        <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} autoFocus /></label>
        <div className="grid2">
          <label>Type<select value={type} onChange={(e) => setType(e.target.value as ItemType)}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
          <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label>Start<input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></label>
          <label>End<input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></label>
        </div>
        <label>End date (only if it ends on a later day)<input type="date" value={endDate} min={date} onChange={(e) => setEndDate(e.target.value)} /></label>
        {hasActual
          ? <p className="muted">Cost comes from the imported booking ({estimate!.amount} {(estimate as { currency: string }).currency}).</p>
          : <label>Estimated cost ({currency})<input type="number" min="0" step="any" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="optional" /></label>}
        <label>Place (for travel-time checks)
          <span className="row">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={coords.label ?? "Search a place…"} />
            <button type="button" onClick={findPlace}>Search</button>
          </span>
        </label>
        {places.map((p) => <button type="button" className="option" key={`${p.lat},${p.lon}`} onClick={() => { setCoords({ lat: p.lat, lon: p.lon, label: p.placeName }); setPlaces([]); setQuery(""); }}>{p.placeName}</button>)}
        {coords.label && <p className="muted">Location: {coords.label} <button type="button" onClick={() => setCoords({})}>Clear</button></p>}
        <label>Notes<textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row"><button className="btn primary" type="submit">Save</button><button type="button" onClick={onClose}>Cancel</button></div>
      </form>
    </section>
  );
}
