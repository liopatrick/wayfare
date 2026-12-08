"use client";

import { useEffect, useState } from "react";
import { offlineMessage, requestPersistentStorage, watchForUpdate } from "../lib/pwa";

/** Registers the service worker, requests durable storage, and shows offline / update banners. */
export default function Pwa() {
  const [online, setOnline] = useState(true);
  const [waiting, setWaiting] = useState<{ postMessage(m: unknown): void }>();
  const [persisted, setPersisted] = useState<boolean>();

  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);

  useEffect(() => {
    void requestPersistentStorage(navigator.storage).then(setPersisted);
  }, []);

  useEffect(() => {
    // Production only: in `next dev` a worker would serve stale code and fight hot reload.
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let reloading = false;
    const onController = () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    };
    const hadController = !!navigator.serviceWorker.controller;
    // Reload once when an accepted update takes over, so the page and its chunks come from the same build.
    if (hadController) navigator.serviceWorker.addEventListener("controllerchange", onController);
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((reg) => {
        watchForUpdate(reg, hadController, setWaiting);
        void reg.update().catch(() => undefined); // check for a new build on each load
      })
      .catch(() => undefined); // unsupported or blocked (e.g. private mode): the app still works online
    return () => navigator.serviceWorker.removeEventListener("controllerchange", onController);
  }, []);

  const offline = offlineMessage(online);
  return (
    <>
      {offline && <div className="banner" role="status">{offline}</div>}
      {waiting && (
        <div className="banner update" role="status">
          A new version is ready.{" "}
          <button onClick={() => waiting.postMessage("SKIP_WAITING")}>Update now</button>
        </div>
      )}
      {persisted === false && (
        <div className="banner subtle" role="note">
          Your browser may clear this app&apos;s data if the device runs low on space. Installing Wayfare to your home screen usually prevents that.
        </div>
      )}
    </>
  );
}
