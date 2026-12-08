"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { Map as MlMap, Marker } from "maplibre-gl";
import { boundsOf, type MapPoint, type MapRoute } from "@wayfare/core";
import { STYLE_URL } from "../../lib/offlineMap";

type Props = {
  points: MapPoint[];
  routes: MapRoute[];
  center?: { lat: number; lon: number };
  selectedId?: string;
  onSelect?: (id: string) => void;
};

const ROUTE_SOURCE = "wf-routes";
const ROUTE_LAYER = "wf-routes-line";

/** Numbered pins coloured by day, plus dashed connectors. All DOM is built with textContent, never HTML strings. */
export default function TripMap({ points, routes, center, selectedId, onSelect }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap>();
  const markers = useRef<Marker[]>([]);
  const mlRef = useRef<typeof import("maplibre-gl")>();
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [reason, setReason] = useState<string>();
  const [version, setVersion] = useState(0); // bumps when the map becomes ready so overlays draw

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let map: MlMap | undefined;
    (async () => {
      let ml: typeof import("maplibre-gl");
      try {
        ml = await import("maplibre-gl");
      } catch {
        if (!cancelled) { setState("error"); setReason("The map library couldn't load."); }
        return;
      }
      if (cancelled || !el.current) return;
      mlRef.current = ml;
      // The bundler renames MapLibre's chunk, so its default worker location no longer exists.
      // scripts/copy-map-worker.mjs puts the worker at this fixed path (which the service worker precaches).
      ml.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
      try {
        map = new ml.Map({
          container: el.current, style: STYLE_URL, attributionControl: { compact: true },
          center: center ? [center.lon, center.lat] : [0, 20], zoom: center ? 11 : 1.5,
        });
      } catch {
        setState("error"); setReason("Maps need WebGL, which this browser or device has disabled.");
        return;
      }
      mapRef.current = map;
      map.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
      map.on("load", () => { if (!cancelled) { setState("ready"); setVersion((v) => v + 1); } });
      // Before the first draw, an error means the style itself couldn't load (offline, nothing saved).
      map.on("error", () => {
        if (!cancelled && !map!.loaded()) { setState((s) => (s === "ready" ? s : "error")); setReason((r) => r ?? "The map couldn't load. Connect to the internet, or save this area for offline use first."); }
      });
    })();
    return () => { cancelled = true; markers.current.forEach((m) => m.remove()); markers.current = []; map?.remove(); mapRef.current = undefined; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draw routes and pins whenever the data changes.
  useEffect(() => {
    const map = mapRef.current, ml = mlRef.current;
    if (!map || !ml || state !== "ready") return;

    const data = { type: "FeatureCollection" as const, features: routes.map((r) => ({ type: "Feature" as const, properties: { color: r.color }, geometry: { type: "LineString" as const, coordinates: r.coordinates } })) };
    const src = map.getSource(ROUTE_SOURCE) as { setData(d: unknown): void } | undefined;
    if (src) src.setData(data);
    else {
      map.addSource(ROUTE_SOURCE, { type: "geojson", data });
      map.addLayer({ id: ROUTE_LAYER, type: "line", source: ROUTE_SOURCE, paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": 0.7, "line-dasharray": [2, 2] } });
    }

    markers.current.forEach((m) => m.remove());
    markers.current = points.map((p) => {
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = "map-pin" + (p.id === selectedId ? " selected" : "");
      pin.style.background = p.color;
      pin.textContent = String(p.order);
      pin.setAttribute("aria-label", `${p.day}, stop ${p.order}: ${p.title}`);
      pin.addEventListener("click", (e) => { e.stopPropagation(); onSelect?.(p.id); });
      const popup = new ml.Popup({ offset: 18, closeButton: false });
      const box = document.createElement("div");
      const t = document.createElement("strong"); t.textContent = p.title;
      const when = document.createElement("div"); when.textContent = `${p.day} · ${p.startTs.slice(11)}–${p.endTs.slice(11)}`;
      box.append(t, when);
      popup.setDOMContent(box);
      return new ml.Marker({ element: pin }).setLngLat([p.lon, p.lat]).setPopup(popup).addTo(map);
    });

    const b = boundsOf(points.map((p) => ({ lat: p.lat, lon: p.lon })));
    if (b) {
      if (b.west === b.east && b.south === b.north) map.easeTo({ center: [b.west, b.south], zoom: 14, duration: 0 });
      else map.fitBounds([[b.west, b.south], [b.east, b.north]], { padding: 60, maxZoom: 15, duration: 0 });
    } else if (center) map.easeTo({ center: [center.lon, center.lat], zoom: 11, duration: 0 });
    // selection only restyles pins; re-fitting on every click would be jarring
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, routes, state, version]);

  // Selection: restyle and open the popup without redrawing everything.
  useEffect(() => {
    markers.current.forEach((m, i) => {
      const p = points[i];
      if (!p) return;
      m.getElement().classList.toggle("selected", p.id === selectedId);
      const open = m.getPopup()?.isOpen();
      if (p.id === selectedId && !open) m.togglePopup();
      else if (p.id !== selectedId && open) m.togglePopup();
    });
    const sel = points.find((p) => p.id === selectedId);
    if (sel && mapRef.current && state === "ready") mapRef.current.easeTo({ center: [sel.lon, sel.lat], duration: 300 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return (
    <div className="map-wrap">
      <div ref={el} className="map" role="region" aria-label="Trip map" />
      {state === "loading" && <div className="map-msg">Loading map…</div>}
      {state === "error" && <div className="map-msg" role="alert">{reason}</div>}
    </div>
  );
}
