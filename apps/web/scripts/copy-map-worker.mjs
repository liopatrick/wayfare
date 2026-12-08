// Copies MapLibre's worker into public/ so it is served from a stable URL (and precached by the service worker).
// MapLibre finds its worker next to its own module file, which doesn't exist once a bundler hashes the chunks,
// so the app calls setWorkerUrl("/maplibre/maplibre-gl-worker.mjs"). Runs before dev and build; the copy is
// gitignored and always matches the installed maplibre-gl version. The service worker's content hash covers it.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(dirname(require.resolve("maplibre-gl/package.json")), "dist", "maplibre-gl-worker.mjs");
const dest = join(root, "public", "maplibre", "maplibre-gl-worker.mjs");
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(src, dest);
console.log("maplibre worker -> public/maplibre/maplibre-gl-worker.mjs");
