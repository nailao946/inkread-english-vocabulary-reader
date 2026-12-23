/* icon-art.mjs —— 墨阶 InkLadder 图标矢量绘制（与 PC 端 wpf/tools/gen-ico.mjs 同一套）
 *
 * 设计（与桌面版 / 网页版 / PWA 完全一致）：
 *   深纸色圆角方块 + 琥珀描边，内部是三级上升的阶梯书页（分级阅读 i+1、一步步进阶）与一颗暖白光点。
 *   - 所有坐标归一化 0..1；返回该点 [r,g,b,a]（alpha 0–255）。
 *   - detail：0 = 小尺寸省略书页文字线；1 = 每级一条线；2 = 每级两条线（>=96px 用）。
 *   改图标请同步 wpf/tools/gen-ico.mjs 与 web/icons/make_icons.py（三端必须同一套）。
 */

/* ---------- 品牌配色（与 wpf/tools/gen-ico.mjs 一致） ---------- */
export const PALETTE = {
  PANEL: [0x2C, 0x2C, 0x2A],    // 深纸底
  PANEL2: [0x3A, 0x36, 0x2E],   // 阶梯暗部 / 渐变
  ACCENT: [0xFA, 0xC7, 0x75],   // 琥珀（描边 + 阶梯书页）
  LIGHT: [0xF6, 0xE9, 0xCE],    // 暖白（光点）
  INK: [0x2C, 0x2C, 0x2A]       // 页内文字线条
};
const { PANEL, PANEL2, ACCENT, LIGHT, INK } = PALETTE;

/* ---------- 几何 ---------- */
const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy <= r * r;
};
const inRect = (x, y, x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const inCircle = (x, y, cx, cy, r) => {
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy <= r * r;
};

/* ---------- 单像素着色 ---------- */
export function iconShade(x, y, detail) {
  const d = (detail === undefined) ? 2 : detail;
  if (!inRoundRect(x, y, 0.035, 0.035, 0.965, 0.965, 0.235)) return [0, 0, 0, 0];   // 圆角方块外透明
  if (!inRoundRect(x, y, 0.075, 0.075, 0.925, 0.925, 0.195)) return [...ACCENT, 255]; // 琥珀描边

  let col = y > 0.55 ? PANEL2 : PANEL;

  /* 三级上升的阶梯书页：左低右高，象征分级阅读一步步往上走 */
  const s1 = inRect(x, y, 0.205, 0.615, 0.415, 0.785);
  const s2 = inRect(x, y, 0.405, 0.475, 0.615, 0.785);
  const s3 = inRect(x, y, 0.605, 0.335, 0.805, 0.785);
  if (s1 || s2 || s3) col = ACCENT;

  /* 阶梯里的「文字线」：小尺寸省略，避免糊成一团 */
  if (d && col === ACCENT) {
    const segs = [
      [0.245, 0.665, 0.375], [0.445, 0.525, 0.575], [0.645, 0.385, 0.765]
    ];
    for (const [xa, ya, xb] of segs) {
      if (inRect(x, y, xa, ya, xb, ya + 0.018)) col = INK;
      if (d === 2 && inRect(x, y, xa, ya + 0.062, xb, ya + 0.080)) col = INK;
    }
  }

  /* 最高一级上方的小光点：像翻到下一本书的灵感 / 进度星 */
  if (inCircle(x, y, 0.705, 0.225, 0.044)) col = LIGHT;

  return [...col, 255];
}

/* 尺寸 → 细节档（与 wpf/tools/gen-ico.mjs 的 detail 规则一致） */
export function detailForSize(size) {
  return size >= 48 ? (size >= 96 ? 2 : 1) : 0;
}