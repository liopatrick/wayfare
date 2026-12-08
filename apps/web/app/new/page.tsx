"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createTripRecords, nightsBetween, searchPlaces, suggestBudget, isValidDate, type Place } from "@wayfare/core";
import { getDb, saveNewTrip } from "../../lib/db";

const INTERESTS = ["food", "history", "museums", "hiking", "beach", "nightlife", "shopping", "formal", "viewpoints"];
type Traveler = { name: string; ageGroup: "adult" | "child" | "senior" };

export default function NewTrip() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState<Place>();
  const [results, setResults] = useState<Place[]>([]);
  const [searchError, setSearchError] = useState<string>();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [travelers, setTravelers] = useState<Traveler[]>([{ name: "", ageGroup: "adult" }]);
  const [pace, setPace] = useState<"relaxed" | "balanced" | "packed">("balanced");
  const [interests, setInterests] = useState<string[]>([]);
  const [currency, setCurrency] = useState("USD");
  const [budget, setBudget] = useState("");
  const [budgetTouched, setBudgetTouched] = useState(false);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [searching, setSearching] = useState(false);

  // Explicit search only (the geocoder's usage policy forbids search-as-you-type).
  // Only the typed query leaves the device, and only to the geocoder.
  async function runSearch() {
    if (query.trim().length < 3) { setSearchError("Type at least 3 letters."); return; }
    setSearching(true); setSearchError(undefined);
    try {
      const r = await searchPlaces(query);
      setResults(r);
      if (!r.length) setSearchError("No matches. Try a bigger city or add the country.");
    } catch {
      setSearchError("Place search is unavailable right now. Check your connection and try again.");
    } finally { setSearching(false); }
  }

  // Suggest a budget from trip length until the user types their own.
  useEffect(() => {
    if (budgetTouched || !isValidDate(start) || !isValidDate(end)) return;
    setBudget(String(suggestBudget(nightsBetween(start, end), travelers.length)));
  }, [start, end, travelers.length, budgetTouched]);

  const setTraveler = (i: number, patch: Partial<Traveler>) => setTravelers((t) => t.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const r = createTripRecords(
      {
        name, destination: place ?? { placeName: "", lat: 0, lon: 0 }, start, end,
        travelers, pace, interests, homeCurrency: currency, budgetTotal: Number(budget),
      },
      { newId: () => crypto.randomUUID() },
    );
    if (!r.ok) { setError(r.error); return; }
    setSaving(true);
    try {
      await saveNewTrip(getDb(), r.value);
      router.push(`/trip?id=${encodeURIComponent(r.value.trip.id)}`);
    } catch {
      setError("Couldn't save to this device (storage unavailable or full).");
      setSaving(false);
    }
  }

  return (
    <main>
      <Link href="/">← Trips</Link>
      <h1>New trip</h1>
      <form onSubmit={submit} className="form">
        <label>Trip name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Lisbon long weekend" /></label>

        <label>Destination
          {place ? (
            <span className="row"><strong>{place.placeName}</strong><button type="button" onClick={() => { setPlace(undefined); setQuery(""); }}>Change</button></span>
          ) : (
            <span className="row">
              <input
                value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a city or region…" autoComplete="off"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void runSearch(); } }}
              />
              <button type="button" onClick={runSearch} disabled={searching}>{searching ? "Searching…" : "Search"}</button>
            </span>
          )}
        </label>
        {searchError && <p className="warn">{searchError}</p>}
        {!place && results.map((r) => (
          <button type="button" className="option" key={`${r.lat},${r.lon}`} onClick={() => { setPlace(r); setResults([]); if (!name) setName(r.placeName.split(",")[0] ?? ""); }}>{r.placeName}</button>
        ))}

        <div className="grid2">
          <label>Start<input type="date" value={start} onChange={(e) => { setStart(e.target.value); if (!end || end < e.target.value) setEnd(e.target.value); }} /></label>
          <label>End<input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>

        <fieldset>
          <legend>Travelers</legend>
          {travelers.map((t, i) => (
            <div className="row" key={i}>
              <input aria-label={`Traveler ${i + 1} name`} value={t.name} placeholder="Name" onChange={(e) => setTraveler(i, { name: e.target.value })} />
              <select aria-label={`Traveler ${i + 1} age group`} value={t.ageGroup} onChange={(e) => setTraveler(i, { ageGroup: e.target.value as Traveler["ageGroup"] })}>
                <option value="adult">Adult</option><option value="child">Child</option><option value="senior">Senior</option>
              </select>
              {travelers.length > 1 && <button type="button" onClick={() => setTravelers((x) => x.filter((_, k) => k !== i))}>Remove</button>}
            </div>
          ))}
          {travelers.length < 12 && <button type="button" onClick={() => setTravelers((x) => [...x, { name: "", ageGroup: "adult" }])}>+ Add traveler</button>}
        </fieldset>

        <label>Pace
          <select value={pace} onChange={(e) => setPace(e.target.value as typeof pace)}>
            <option value="relaxed">Relaxed (2 activities/day)</option>
            <option value="balanced">Balanced (3/day)</option>
            <option value="packed">Packed (4/day)</option>
          </select>
        </label>

        <fieldset>
          <legend>Interests</legend>
          <div className="chips">
            {INTERESTS.map((i) => (
              <label key={i} className="chip">
                <input type="checkbox" checked={interests.includes(i)} onChange={(e) => setInterests((x) => (e.target.checked ? [...x, i] : x.filter((y) => y !== i)))} /> {i}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid2">
          <label>Home currency<input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} /></label>
          <label>Total budget ({currency || "—"})<input type="number" min="1" step="any" value={budget} onChange={(e) => { setBudget(e.target.value); setBudgetTouched(true); }} /></label>
        </div>
        <p className="muted">The budget is split 40% lodging, 30% food, 15% activities, 15% transport. You can change this later.</p>

        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary" type="submit" disabled={saving}>{saving ? "Creating…" : "Create trip"}</button>
      </form>
    </main>
  );
}
