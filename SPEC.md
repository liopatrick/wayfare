# Wayfare — Phase 1 Spec

Solo portfolio build. Fully local-first (no backend), import-only, web-first PWA, near-zero API cost.

## Principles
1. The trip is the unit. Itinerary, budget, weather and health score share one model.
2. Business logic lives in `packages/core` (framework-free TS) so a future Capacitor/Expo iOS app reuses it.
3. Device is the source of truth (IndexedDB via Dexie). No accounts in Phase 1.
4. AI is grounded: the LLM extracts or drafts, structured data validates. It never invents venues.
5. Privacy: raw confirmation text is never logged; deleted after parsing unless the user opts to keep it.

## Screens
| Screen | Purpose |
|---|---|
| Trips list | Create/open trips, demo trip button |
| Trip setup | Destination (geocode), dates, travelers, pace, interests, home currency |
| Timeline + map | Day columns, drag-and-drop, per-item time/cost/notes, MapLibre pins, warning badges |
| Import | Paste/upload text, PDF or .ics -> review screen -> save as item + booking + expense |
| Budget | Category targets, estimates vs actuals, FX, quick-add expense, safe-to-spend |
| Trip health | 0-100 readiness score from schedule feasibility, budget, lodging coverage, weather and cancel-by dates, each issue with a fix |
| Weather | Per-day forecast / climate normals, weather-fit tags |
| Share/Export | Read-only static HTML/PDF export (no server in Phase 1) |

## Core modules (`packages/core`) — status
- [x] `types` — Zod schemas, incl. strict `ImportedBooking`
- [x] `feasibility` — overlap, tight transfer, opening hours, overpacked, jet-lag
- [x] `health` — pure `computeTripHealth`; only scores data the app tracks (no documents/insurance checks)
- [x] `budget` — estimate-to-actual replacement, FX, buffer, safe-to-spend
- [x] `weather` — weather-fit tag, Open-Meteo URL builder
- [x] `seed/lisbon` — demo trip
- [x] `import` — generic templates (flight, lodging, rail, reservation), .ics parser, Claude tool-use extractor with daily cap and fixtures, hash cache, Zod validation, draft -> item/booking/expense (PDF text extraction and per-provider templates still to do)
- [ ] `data` adapters — Open-Meteo, Frankfurter, Nominatim/Photon, OSRM, Nager.Date with cache + rate limit

## Client storage (Dexie tables) — implemented in `apps/web/lib/db.ts`
Also done: trip setup form (`/new`, geocoded destination via explicit Nominatim search), trips list, per-trip page (`/trip?id=`) with add/edit/delete items, drag-to-move between days, estimated costs kept in sync with items, live weather (forecast within 15 days, 5-year climate normals beyond), cached FX rates, plug types by country, trip picker on import. Browser-verified against the live APIs in a dev server.
Offline/PWA done: static export, build-time service worker (precache of all pages and assets under a content-hashed version, cache-first, all-or-nothing install, user-approved updates, never touches cross-origin APIs), manifest with generated icons, offline banner, persistent-storage request. Verified in a browser with the server refusing every request: pages load, a booking imports and saves, and it shows after a reload.
Offline caveats: weather, FX and place search need a connection; a currency never fetched has no rate until the first online visit; Safari may evict site data after weeks of non-use unless the app is installed to the home screen.
Map done: List/Map toggle on the trip page, numbered pins coloured per day (time order), dashed straight-line connectors (not real routes), per-day filter chips, popups, unplaced-items notice, MapLibre + OpenFreeMap tiles. "Save map for offline" downloads the style, fonts, sprites and tiles (zoom 5-14, capped at 400 tiles, about 32 MB for central Lisbon) into a separate cache (wf-map-v1) that app updates never delete; the service worker serves saved files first. Browser-verified: pins, filters, selection, saving, and the style loading from the saved cache. NOT verified: a true no-network run of the tiles themselves (the tile host stayed reachable), non-Latin place names offline (only the first 3 glyph ranges are saved).
Not done: reordering within a day, editing trip details/budget targets, PDF import, Trip Health score.
Earlier status: tables, demo seed (once per device), atomic import save with duplicate detection, cascading item delete, persistent parse cache (hash only, never raw text), "delete all my data". Home page reads via live queries. Not yet: trip creation UI, editing items, multiple trips.

`trips, travelers, legs, items, bookings, expenses, budgetCategories, weather, fxCache, placeCache`
Indexes: `items` by `[tripId+startTs]`; caches keyed by request hash with `fetchedAt` TTL.

## Import pipeline
1. Normalize input (PDF text via pdf.js, .ics via parser, or pasted text).
2. SHA-256 hash; if seen, reuse parsed result.
3. Try regex templates; on miss call Claude Haiku with the `ImportedBooking` JSON schema.
4. Validate with Zod; show review screen; user edits/confirms.
5. Atomically write item + booking + expense (actual replaces estimate).

LLM calls need a server-side key. Phase 1 options: (a) bring-your-own-key stored locally and called from the browser, or (b) a tiny serverless route with a daily cap. Demo mode uses fixtures.

## Free data sources
Open-Meteo (weather + archive normals), Frankfurter (FX), Nominatim/Photon (geocode, cached, 1 req/s), Overpass (POIs/hours), OSRM demo (travel time, haversine fallback), Nager.Date (holidays), REST Countries + a curated JSON for entry/tipping.

## Out of scope
Booking, price tracking, bank import, live flight status, real-time co-editing, accounts, native apps.

## Acceptance for Phase 1
- Create a trip, add items, see per-day weather tag and feasibility warnings.
- Import a pasted flight/hotel email via template or LLM and see it on the timeline and in the budget.
- Works offline after first load.
- `packages/core` has unit tests for feasibility, health, budget.

## Backlog
Trip Health score, "fill my gap" suggestions (Overpass-grounded), polls, Supabase sync (last-write-wins op log), Capacitor iOS wrap.
