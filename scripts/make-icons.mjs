// Generates simple PNG app icons with no dependencies (a page with three red lines).
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function icon(size, maskable) {
  const bg = [0x1b, 0x1a, 0x22], paper = [0xf3, 0xe9, 0xd2], ink = [0xc0, 0x39, 0x2b];
  const s = size / 512;
  const pad = maskable ? 0.12 : 0; // keep artwork in the maskable safe zone
  const scale = (v) => (v - 256) * (1 - pad * 2) + 256;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const X = x / s, Y = y / s;
      let col = bg;
      const inPage = X >= scale(130) && X <= scale(380) && Y >= scale(120) && Y <= scale(412);
      if (inPage) col = paper;
      for (const [ly, x2] of [[220, 330], [270, 330], [320, 280]]) {
        if (Math.abs(Y - scale(ly)) < 9 * (1 - pad * 2) && X >= scale(180) && X <= scale(x2)) col = ink;
      }
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = col[0]; raw[o + 1] = col[1]; raw[o + 2] = col[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

import { existsSync, rmSync } from 'node:fs';
writeFileSync('public/icons/icon-192.png', icon(192, false));
writeFileSync('public/icons/icon-512.png', icon(512, false));
writeFileSync('public/icons/icon-maskable-512.png', icon(512, true));
// Android launcher icons (plain PNGs; the adaptive-icon XML is removed so these are used).
const res = 'android/app/src/main/res';
if (existsSync(res)) {
  const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [d, px] of Object.entries(sizes)) {
    for (const n of ['ic_launcher', 'ic_launcher_round']) writeFileSync(`${res}/mipmap-${d}/${n}.png`, icon(px, false));
    rmSync(`${res}/mipmap-${d}/ic_launcher_foreground.png`, { force: true });
  }
  rmSync(`${res}/mipmap-anydpi-v26`, { recursive: true, force: true });
}
console.log('icons written');
