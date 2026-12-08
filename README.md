# Wayfare

A local-first trip planner where itinerary, budget, weather and a trip health score share one trip model. Portfolio prototype.

## Layout
```
apps/web        Next.js static-export PWA (trips, timeline, import, budget, weather, health score)
packages/core   Framework-free TS: types, trip/item logic, feasibility, health, budget, weather,
                import pipeline, data adapters, seed data (all unit-tested)
SPEC.md         Phase 1 spec and status
```

## Run
Requires Node 20+.
```
npm install
npm test            # core + web tests
npm run dev         # development (service worker is disabled in dev)
```

### Try it as an installed, offline app
```
npm run build -w apps/web      # static export to apps/web/out, plus sw.js
npm run preview -w apps/web    # serves it at http://localhost:3100
```
Open it once while online (the service worker precaches every page and asset), then go offline or stop the
server and reload: trips, the timeline, imports, budget and health score all keep working. Add
`--kill-switch` to the preview command to make the server refuse requests on demand (`POST /__down`).

## Design notes
- **Local-first:** data lives on the device (IndexedDB via Dexie). No backend or accounts yet.
- **Offline:** the whole build is precached under a versioned cache and served cache-first. A new build
  installs in the background and the user is asked before it takes over, so an open page never gets
  chunks from a different build. The app asks the browser for persistent storage so trips aren't evicted.
- **Network features degrade gracefully:** weather, exchange rates and place search need a connection;
  offline they fall back to saved data and say so. The service worker never touches those requests.
- **Maps:** MapLibre with free OpenFreeMap tiles. "Save map for offline" stores the area around your stops
  (about 30 MB for a city) in its own cache, which the service worker serves first; app updates never delete it.
  Map lines are straight connectors between stops, not real routes.
- **Grounded AI:** the LLM is only for parsing confirmations (bring your own key) and later drafting; venues and hours come from structured data.
- **Pure logic:** feasibility, health score and budget are pure functions, unit-tested, and reusable for a future iOS app.
- **Privacy:** raw confirmation text is hashed and never stored or logged. "Delete all my data" clears the device.

## Status
Working: trip setup, editable day timeline with drag-to-move, imports (templates, .ics, optional AI),
budget with live FX, trip health score, live weather, offline/installable PWA, and a trip map with saveable offline tiles. See SPEC.md for what's next.
