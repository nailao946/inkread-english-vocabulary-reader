#!/usr/bin/env node
/* gen-icons.mjs —— 生成扩展图标 PNG（零依赖：手写 PNG 编码 + 4× 超采样抗锯齿）
 *
 * 图标与 PC 桌面版 / 网页版同一套（墨阶 InkLadder：深纸底 + 琥珀阶梯书页 + 光点，绘图见 icon-art.mjs）。
 *   node plugin/tools/gen-icons.mjs
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iconShade, detailForSize } from './icon-art.mjs';

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'icons');
const SIZES = [16, 32, 48, 128];
const SS = 4;                     // 超采样倍数

/* ---------- PNG 编码 ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, rgba) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;                                     // filter: None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;  // 8bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ---------- 图标绘制（返回该点的 [r,g,b,a]） ---------- */
const shade = iconShade;

function render(size) {
  const N = size * SS;
  const acc = new Float64Array(size * size * 4);
  const detail = detailForSize(size);
  for (let sy = 0; sy < N; sy++) {
    for (let sx = 0; sx < N; sx++) {
      const c = shade((sx + 0.5) / N, (sy + 0.5) / N, detail);
      const di = Math.min(size - 1, (sy / SS) | 0) * size + Math.min(size - 1, (sx / SS) | 0);
      const w = c[3] / 255;                           // 先乘 alpha 再平均，边缘不发黑
      acc[di * 4] += c[0] * w; acc[di * 4 + 1] += c[1] * w; acc[di * 4 + 2] += c[2] * w; acc[di * 4 + 3] += c[3];
    }
  }
  const n = SS * SS;
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = acc[i * 4 + 3] / n;
    const cov = a / 255;
    out[i * 4] = cov > 0 ? Math.max(0, Math.min(255, Math.round(acc[i * 4] / n / cov))) : 0;
    out[i * 4 + 1] = cov > 0 ? Math.max(0, Math.min(255, Math.round(acc[i * 4 + 1] / n / cov))) : 0;
    out[i * 4 + 2] = cov > 0 ? Math.max(0, Math.min(255, Math.round(acc[i * 4 + 2] / n / cov))) : 0;
    out[i * 4 + 3] = Math.max(0, Math.min(255, Math.round(a)));
  }
  return out;
}

mkdirSync(OUT_DIR, { recursive: true });
for (const s of SIZES) {
  const p = resolve(OUT_DIR, `icon${s}.png`);
  writeFileSync(p, encodePng(s, s, render(s)));
  console.log('OK  ' + p);
}
console.log('\n图标已生成（' + SIZES.join('/') + 'px）。');
