// Draws the tray icon (a gold ring around a black core) into src/main/assets/tray.png.
// Run: node scripts/make-tray-icon.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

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
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function ringIcon(size) {
  const c = (size - 1) / 2;
  return png(size, (x, y) => {
    // 4x supersampling for smooth edges
    let gold = 0, core = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const dx = x + (sx + 0.5) / 4 - 0.5 - c, dy = (y + (sy + 0.5) / 4 - 0.5 - c) * 1.0;
      const r = Math.hypot(dx, dy) / (size / 2);
      if (r < 0.55) core++;
      else if (r < 0.92) gold++;
    }
    const g = gold / 16, k = core / 16;
    const a = Math.round((g + k) * 255);
    if (!a) return [0, 0, 0, 0];
    const mix = g / (g + k);
    return [Math.round(0xd4 * mix + 0x0b * (1 - mix)), Math.round(0xa0 * mix + 0x0e * (1 - mix)), Math.round(0x56 * mix + 0x0c * (1 - mix)), a];
  });
}
const out = path.join(__dirname, '..', 'src', 'main', 'assets');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'tray.png'), ringIcon(32));
console.log('wrote', path.join(out, 'tray.png'));
