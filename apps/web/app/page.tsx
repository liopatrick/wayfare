"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { clearAll, deleteTrip, getDb, seedDemoIfEmpty } from "../lib/db";

export default function TripsList() {
  const db = getDb();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Seed once per device. Without this flag, "Delete all my data" would be undone by the next load.
    const first = !localStorage.getItem("wayfare-seeded");
    localStorage.setItem("wayfare-seeded", "1");
    (first ? seedDemoIfEmpty(db) : Promise.resolve(false)).then(() => setReady(true));
  }, [db]);

  const trips = useLiveQuery(async () => (ready ? (await db.trips.toArray()).sort((a, b) => a.start.localeCompare(b.start)) : undefined), [ready]);

  if (trips === undefined) return <main><p className="muted">Loading…</p></main>;

  return (
    <main>
      <h1>Wayfare</h1>
      <p className="muted">Your trips live on this device. Nothing is uploaded.</p>
      <p><Link className="btn primary" href="/new">+ New trip</Link></p>

      {trips.length === 0 && (
        <section className="card">
          <p>No trips yet.</p>
          <button onClick={() => seedDemoIfEmpty(db)}>Load the Lisbon demo trip</button>
        </section>
      )}

      {trips.map((t) => (
        <section className="card" key={t.id}>
          <div className="row">
            <Link href={`/trip?id=${encodeURIComponent(t.id)}`}><strong>{t.name}</strong></Link>
            <button
              aria-label={`Delete ${t.name}`}
              onClick={() => { if (confirm(`Delete "${t.name}" and all its bookings and expenses?`)) deleteTrip(db, t.id); }}
            >Delete</button>
          </div>
          <div className="muted">{t.start} → {t.end} · {t.pace} pace · {t.homeCurrency}</div>
        </section>
      ))}

      <p className="muted">
        <button onClick={async () => { if (confirm("Delete all trips and data on this device?")) await clearAll(db); }}>Delete all my data</button>
      </p>
    </main>
  );
}
