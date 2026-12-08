"use client";

import { useEffect, useRef, useState } from "react";
import type { Bounds } from "@wayfare/core";
import { clearSavedMaps, saveMapArea, savedMapBytes, type SaveProgress } from "../../lib/offlineMap";

const fmtMb = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

/** Save the trip's map area for offline use. Needs a connection once; after that the map works with none. */
export default function OfflineMapPanel({ bounds }: { bounds: Bounds }) {
  const [phase, setPhase] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [progress, setProgress] = useState<SaveProgress>({ done: 0, total: 0, failed: 0 });
  const [message, setMessage] = useState<string>();
  const [bytes, setBytes] = useState<number>();
  const ctl = useRef<AbortController>();
  const supported = typeof caches !== "undefined";

  const refreshSize = () => { if (supported) void savedMapBytes(caches as never).then(setBytes).catch(() => undefined); };
  useEffect(refreshSize, [supported]);
  useEffect(() => () => ctl.current?.abort(), []);

  async function save() {
    ctl.current = new AbortController();
    setPhase("saving"); setMessage(undefined); setProgress({ done: 0, total: 0, failed: 0 });
    const r = await saveMapArea({ bounds, caches: caches as never, signal: ctl.current.signal, onProgress: setProgress });
    if (r.ok) {
      setPhase("done");
      const detail = r.plan.reduced ? " The area was large, so the most detailed zoom levels were left out." : "";
      setMessage(`Saved for offline use (zoom ${r.plan.minZ}–${r.plan.maxZ}).${detail}${r.failed ? ` ${r.failed} files couldn't be saved and may show as blank squares.` : ""}`);
    } else {
      setPhase(r.cancelled ? "idle" : "error");
      setMessage(r.error);
    }
    refreshSize();
  }

  if (!supported) return <p className="muted">This browser can&apos;t save maps for offline use.</p>;

  return (
    <div className="card" aria-label="Offline map">
      <strong>Offline map</strong>
      <p className="muted">
        Save the map around your stops so it works without a signal. It downloads only the area shown here
        (roughly your stops plus a few kilometres) and uses {bytes != null ? `${fmtMb(bytes)} so far` : "some storage"}.
      </p>
      {phase === "saving" ? (
        <>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
            <div style={{ width: progress.total ? `${(progress.done / progress.total) * 100}%` : "5%" }} />
          </div>
          <p className="muted">{progress.total ? `Saving ${progress.done} of ${progress.total} files…` : "Preparing…"}</p>
          <button onClick={() => ctl.current?.abort()}>Cancel</button>
        </>
      ) : (
        <div className="row">
          <button className="btn primary" onClick={save}>{phase === "done" ? "Update saved map" : "Save map for offline"}</button>
          {(bytes ?? 0) > 0 && <button onClick={async () => { await clearSavedMaps(caches); setPhase("idle"); setMessage("Saved maps removed."); refreshSize(); }}>Remove saved maps</button>}
        </div>
      )}
      {message && <p role="status" className={phase === "error" ? "error" : "muted"}>{message}</p>}
    </div>
  );
}
