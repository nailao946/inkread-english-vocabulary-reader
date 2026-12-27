/* 墨阶 InkLadder — Android / macOS 应用图标生成器（纯 Node 标准库，无第三方依赖）
   复用 plugin/tools/icon-art.mjs 的同一套几何（与 WPF / PWA 图标一致），生成：
     android/app/src/main/res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png
     android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png   （自适应图标前景，含安全区留白）
     macos/AppIcon.icns                                                   （icp4…ic10 / ic11…ic14 全尺寸）
   用法：node tools/gen-app-icons.mjs */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { iconShade, detailForSize } from '../plugin/tools/icon-art.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/* ---------- PNG 编码（RGBA 8bit） ---------- */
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
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

/* ---------- 渲染：icon-art 几何 + 超采样（预乘 alpha 平均，边缘平滑） ---------- */
function render(size, opts) {
  opts = opts || {};
  const scale = opts.scale || 1;                 /* 图标占画布比例（自适应前景留安全区用） */
  const ss = opts.ss || (size >= 512 ? 2 : (size >= 128 ? 3 : 4));
  const detail = detailForSize(Math.max(16, Math.round(size * scale)));
  const out = Buffer.alloc(size * size * 4);
  const n = ss * ss;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let ar = 0, ag = 0, ab = 0, aa = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const ix = (u - 0.5) / scale + 0.5;
          const iy = (v - 0.5) / scale + 0.5;
          let r = 0, g = 0, b = 0, a = 0;
          if (ix >= 0 && ix <= 1 && iy >= 0 && iy <= 1) {
            const c = iconShade(ix, iy, detail);
            r = c[0]; g = c[1]; b = c[2]; a = c[3];
          }
          ar += r * a; ag += g * a; ab += b * a; aa += a;
        }
      }
      const o = (y * size + x) * 4;
      if (aa > 0) {
        out[o] = Math.round(ar / aa);
        out[o + 1] = Math.round(ag / aa);
        out[o + 2] = Math.round(ab / aa);
        out[o + 3] = Math.round(aa / n);
      }
    }
  }
  return encodePNG(size, size, out);
}

function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log('written:', path.relative(ROOT, file), `(${data.length} bytes)`);
}

/* ---------- Android mipmaps ---------- */
const resDir = path.join(ROOT, 'android/app/src/main/res');
const densities = [
  ['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]
];
for (const [d, size] of densities) {
  write(path.join(resDir, `mipmap-${d}`, 'ic_launcher.png'), render(size, { scale: 1 }));
}
/* 自适应图标前景（108dp 画布；图形缩到 64% 居中，落在 66dp 安全区内） */
write(path.join(resDir, 'mipmap-xxxhdpi', 'ic_launcher_foreground.png'), render(432, { scale: 0.64, ss: 3 }));

/* ---------- macOS AppIcon.icns（PNG 块容器） ---------- */
function icnsTypeFor(size) {
  return { 16: 'icp4', 32: 'icp5', 64: 'icp6', 128: 'ic07', 256: 'ic08', 512: 'ic09', 1024: 'ic10' }[size];
}
function writeIcns(file) {
  const sizes = [16, 32, 64, 128, 256, 512, 1024];
  const pngs = {};
  for (const s of sizes) pngs[s] = render(s, { scale: 1 });
  const entries = [];
  const add = (type, size) => {
    const png = pngs[size];
    const head = Buffer.alloc(8);
    head.write(type, 0, 4, 'ascii');
    head.writeUInt32BE(png.length + 8, 4);
    entries.push(Buffer.concat([head, png]));
  };
  for (const s of sizes) add(icnsTypeFor(s), s);
  /* Retina 别名类型（同尺寸复用一个 PNG 块） */
  add('ic11', 32); add('ic12', 64); add('ic13', 256); add('ic14', 512);
  const body = Buffer.concat(entries);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(body.length + 8, 4);
  write(file, Buffer.concat([header, body]));
}
writeIcns(path.join(ROOT, 'macos/AppIcon.icns'));