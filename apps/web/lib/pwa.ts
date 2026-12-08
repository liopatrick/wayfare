/** Small, testable helpers for the PWA shell. Browser APIs are passed in so tests can fake them. */

export type StorageLike = {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
};

/**
 * Ask the browser not to evict this origin's IndexedDB under storage pressure. Without it, a
 * "local-first" app can silently lose every trip. Returns true only if storage is now persistent.
 */
export async function requestPersistentStorage(storage: StorageLike | undefined): Promise<boolean> {
  if (!storage?.persist) return false;
  try {
    if (storage.persisted && (await storage.persisted())) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}

export type SwRegistrationLike = {
  waiting: { postMessage(m: unknown): void } | null;
  installing: { state: string; addEventListener(t: "statechange", cb: () => void): void } | null;
  addEventListener(t: "updatefound", cb: () => void): void;
};

/**
 * Calls onUpdateReady(worker) whenever a new service worker has finished installing and is waiting.
 * `hadController` must be true when the page is already controlled; on a first-ever install the
 * worker activates by itself and there is nothing to prompt about.
 */
export function watchForUpdate(reg: SwRegistrationLike, hadController: boolean, onUpdateReady: (w: { postMessage(m: unknown): void }) => void): void {
  if (hadController && reg.waiting) onUpdateReady(reg.waiting);
  reg.addEventListener("updatefound", () => {
    const w = reg.installing;
    if (!w) return;
    w.addEventListener("statechange", () => {
      if (w.state === "installed" && hadController && reg.waiting) onUpdateReady(reg.waiting);
    });
  });
}

/** Human message for the connectivity banner. */
export function offlineMessage(online: boolean): string | undefined {
  return online ? undefined : "You're offline. Your trips, bookings and budget are all still here. Weather, exchange rates and place search need a connection.";
}
