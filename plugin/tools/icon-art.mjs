/* icon-art.mjs —— 墨读 InkRead 扩展图标矢量绘制（零依赖，供 gen-icons / gen-store 共用）
 *
 * 设计：深墨圆角方块 + 暖金光晕 + 翻开的金色书页（右页一点朱红「生词」）+ 书上方一滴墨。
 *   - 深墨底对应「墨读」，金色书页对应「精读」，朱红小段对应插件给生词上的红标。
 *   - 所有坐标归一化 0..1；返回该点 [r,g,b,a]（alpha 0–255）。
 */

const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
const clamp01 = v => Math.min(1, Math.max(0, v));

const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy <= r * r;
};

/* 凸多边形（顺时针或逆时针都行） */
const inPoly = (x, y, pts) => {
  let pos = false, neg = false;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
    const d = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (d > 0) pos = true; else if (d < 0) neg = true;
    if (pos && neg) return false;
  }
  return true;
};

const mirrorPts = pts => pts.map(([x, y]) => [1 - x, y]);

/* ---------- 品牌色 ---------- */
const BG_TOP = [34, 39, 52];      // #222734
const BG_BOT = [12, 14, 20];      // #0c0e14
const GOLD_HI = [255, 227, 152];  // #ffe398
const GOLD_MID = [246, 198, 78];  // #f6c64e
const GOLD_LO = [208, 134, 30];   // #d0861e
const ACCENT = [229, 72, 77];     // #e5484d 朱红（生词色）

/* 书页（左页；右页镜像）：书脊处略低、外沿略高，翻开的 V 形 */
const PAGE_L = [[0.482, 0.345], [0.205, 0.305], [0.205, 0.685], [0.482, 0.725]];
const PAGE_R = mirrorPts(PAGE_L);

/* 页内文字行（左页 3 行，右页 2 行 + 1 段朱红） */
const LINES = [
  /* [x0, x1, y, 颜色] */
  [0.255, 0.436, 0.425, null],
  [0.255, 0.436, 0.505, null],
  [0.255, 0.385, 0.585, null],
  [0.564, 0.745, 0.425, null],
  [0.564, 0.745, 0.505, null],
  [0.564, 0.655, 0.585, null]
];
const RED_LINE = [0.672, 0.745, 0.585];

/* 墨滴：圆 + 上尖 */
const DROP_C = [0.5, 0.222], DROP_R = 0.033;
const inDrop = (x, y) =>
  Math.hypot(x - DROP_C[0], y - DROP_C[1]) <= DROP_R ||
  inPoly(x, y, [[0.5, 0.146], [0.474, 0.214], [0.526, 0.214]]);

export function iconShade(x, y) {
  /* 圆角方块底 */
  if (!inRoundRect(x, y, 0.035, 0.035, 0.965, 0.965, 0.215)) return [0, 0, 0, 0];

  /* 深墨底：斜向渐变 + 左上暖光 */
  let col = mix(BG_TOP, BG_BOT, clamp01(x * 0.35 + y * 0.85));
  const glow = Math.max(0, 1 - Math.hypot(x - 0.5, y - 0.54) / 0.52);
  col = mix(col, [92, 66, 22], glow * 0.34);

  /* 内侧细描边（金色，10%） */
  if (!inRoundRect(x, y, 0.035 + 0.016, 0.035 + 0.016, 0.965 - 0.016, 0.965 - 0.016, 0.215 - 0.016)) {
    return [...mix(col, GOLD_HI, 0.16), 255];
  }

  /* 书页：金渐变（上亮下深），靠书脊略暗 */
  if (inPoly(x, y, PAGE_L) || inPoly(x, y, PAGE_R)) {
    const edgeDist = Math.abs(x - 0.5);                 /* 距书脊 */
    const shade = clamp01((y - 0.30) / 0.42);
    let pc = mix(GOLD_HI, GOLD_MID, clamp01(shade * 1.6));
    pc = mix(pc, GOLD_LO, clamp01((shade - 0.45) * 1.8));
    pc = mix(pc, GOLD_LO, clamp01(0.085 - edgeDist) / 0.085 * 0.35);

    /* 页内文字行（深墨细线，圆头） */
    const th = 0.0135;
    for (const [x0, x1, ly] of LINES) {
      if (inRoundRect(x, y, x0, ly - th, x1, ly + th, th)) return [...mix(BG_BOT, GOLD_LO, 0.15), 255];
    }
    /* 朱红「生词」 */
    if (inRoundRect(x, y, RED_LINE[0], RED_LINE[2] - th, RED_LINE[1], RED_LINE[2] + th, th)) {
      return [...mix(ACCENT, [255, 255, 255], clamp01(y < RED_LINE[2] ? 0.12 : 0)), 255];
    }
    return [...pc, 255];
  }

  /* 墨滴 */
  if (inDrop(x, y)) {
    const d = Math.hypot(x - DROP_C[0], y - DROP_C[1]);
    const c = mix(GOLD_HI, GOLD_MID, clamp01(d / DROP_R * 0.8));
    return [...c, 255];
  }

  return [...col, 255];
}