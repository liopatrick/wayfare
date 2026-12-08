// Runs after `next build`: writes out/sw.js with this build's precache list and version.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlan, renderSw } from "./sw-plan.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "out");
if (!existsSync(join(out, "index.html"))) {
  console.error("out/index.html not found. Run `next build` first (next.config must use output: 'export').");
  process.exit(1);
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
}

const files = walk(out).map((abs) => ({
  path: relative(out, abs).split("\\").join("/"),
  hash: createHash("sha256").update(readFileSync(abs)).digest("hex"),
  size: statSync(abs).size,
}));

const plan = buildPlan(files);
const template = readFileSync(join(root, "sw", "sw.template.js"), "utf8");
writeFileSync(join(out, "sw.js"), renderSw(template, plan));

const bytes = files.filter((f) => plan.precache.some(([u]) => u === "/" + f.path)).reduce((s, f) => s + f.size, 0);
console.log(`sw.js written: version ${plan.version}, ${plan.precache.length} files precached (${(bytes / 1024).toFixed(0)} KB)`);
