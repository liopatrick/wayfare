// Generates the PWA icons as PNGs with no dependencies (zlib only). Run: node scripts/gen-icons.mjs
// Design: teal field, white compass ring with a diamond needle. Content stays inside the central
// 60% so the same files work as "maskable" icons.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TEAL = [15, 118, 110];
const WHITE = [255, 255, 255];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

export function renderIcon(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const SS = 3; // supersample for smooth edges
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      let cover = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const u = ((x + (sx + 0.5) / SS) / size - 0.5) * 2; // -1..1
        const v = ((y + (sy + 0.5) / SS) / size - 0.5) * 2;
        const r = Math.hypot(u, v);
        const ring = r > 0.46 && r < 0.56;
        // diamond needle, tilted 45 degrees: |a|/0.12 + |b|/0.34 < 1 in rotated coordinates
        const a = (u + v) / Math.SQRT2, b = (v - u) / Math.SQRT2;
        const needle = Math.abs(a) / 0.11 + Math.abs(b) / 0.34 < 1;
        if (ring || needle) cover++;
      }
      const t = cover / (SS * SS);
      const o = y * (size * 3 + 1) + 1 + x * 3;
      for (let c = 0; c < 3; c++) raw[o + c] = Math.round(TEAL[c] + (WHITE[c] - TEAL[c]) * t);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
  mkdirSync(dir, { recursive: true });
  for (const [name, size] of [["icon-192.png", 192], ["icon-512.png", 512], ["apple-touch-icon.png", 180]]) {
    writeFileSync(join(dir, name), renderIcon(size));
    console.log("wrote", name);
  }
}
