#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
墨阶 InkLadder — PWA 图标生成器（纯标准库，无需 Pillow）
生成 web/icons/icon-192.png 与 web/icons/icon-512.png

设计：深纸色 (#2C2C2A) 圆角方块 + 琥珀描边 + 三级上升的阶梯书页（分级阅读 i+1）+ 小光点。
与 wpf/tools/gen-ico.mjs 使用同一套几何，保证任务栏 / exe / PWA 图标一致。
可直接重跑本脚本以重新生成图标（改尺寸/配色见下方常量）。
"""
import os
import struct
import zlib

# ---- 配色（取自 THEMES.md 深琥珀主题）----
BG       = (0x2C, 0x2C, 0x2A)   # --bg（图标四周底色）
PANEL    = (0x3A, 0x36, 0x2E)   # 圆角方块内盘
ACCENT   = (0xFA, 0xC7, 0x75)   # --accent（描边 + 阶梯书页）
LIGHT    = (0xF6, 0xE9, 0xCE)   # 暖白（光点）
INK      = (0x2C, 0x2C, 0x2A)   # 阶梯里的“文字线条”

HERE = os.path.dirname(os.path.abspath(__file__))


def write_png(path, size, pixels):
    """pixels: size*size 的 RGB 元组列表（行优先）"""
    raw = bytearray()
    for y in range(size):
        raw.append(0)  # 每行 filter 类型 0 (None)
        row = pixels[y * size:(y + 1) * size]
        for (r, g, b) in row:
            raw += bytes((r, g, b))
    compressed = zlib.compress(bytes(raw), 9)

    def chunk(typ, data):
        c = struct.pack(">I", len(data)) + typ + data
        crc = zlib.crc32(typ + data) & 0xFFFFFFFF
        return c + struct.pack(">I", crc)

    sig = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)  # 8-bit, color type 2 (RGB)
    png = sig + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def fill_round_rect(px, size, x0, y0, x1, y1, r, color):
    """归一化坐标填充圆角矩形"""
    X0, Y0, X1, Y1, R = x0 * size, y0 * size, x1 * size, y1 * size, r * size
    for y in range(int(Y0), int(Y1) + 1):
        for x in range(int(X0), int(X1) + 1):
            cx = min(max(x, X0 + R), X1 - R)
            cy = min(max(y, Y0 + R), Y1 - R)
            dx, dy = x - cx, y - cy
            if dx * dx + dy * dy <= R * R:
                px[y * size + x] = color


def fill_rect_n(px, size, x0, y0, x1, y1, color):
    """归一化坐标填充矩形"""
    X0, Y0, X1, Y1 = int(x0 * size), int(y0 * size), int(x1 * size), int(y1 * size)
    for y in range(Y0, Y1):
        for x in range(X0, X1):
            if 0 <= x < size and 0 <= y < size:
                px[y * size + x] = color


def fill_circle_n(px, size, cx, cy, r, color):
    CX, CY, R = cx * size, cy * size, r * size
    r2 = R * R
    for y in range(int(CY - R), int(CY + R) + 1):
        for x in range(int(CX - R), int(CX + R) + 1):
            if 0 <= x < size and 0 <= y < size:
                dx, dy = x - CX, y - CY
                if dx * dx + dy * dy <= r2:
                    px[y * size + x] = color


def render(size):
    px = [BG] * (size * size)
    # 1) 圆角方块：琥珀描边 + 深纸内盘
    fill_round_rect(px, size, 0.035, 0.035, 0.965, 0.965, 0.235, ACCENT)
    fill_round_rect(px, size, 0.075, 0.075, 0.925, 0.925, 0.195, PANEL)

    # 2) 三级上升的阶梯书页
    fill_rect_n(px, size, 0.205, 0.615, 0.415, 0.785, ACCENT)
    fill_rect_n(px, size, 0.405, 0.475, 0.615, 0.785, ACCENT)
    fill_rect_n(px, size, 0.605, 0.335, 0.805, 0.785, ACCENT)

    # 3) 阶梯里的文字线（大尺寸才画）
    if size >= 128:
        segs = [(0.245, 0.665, 0.375), (0.445, 0.525, 0.575), (0.645, 0.385, 0.765)]
        for xa, ya, xb in segs:
            fill_rect_n(px, size, xa, ya, xb, ya + 0.018, INK)
            fill_rect_n(px, size, xa, ya + 0.062, xb, ya + 0.080, INK)

    # 4) 最高一级上方的小光点
    fill_circle_n(px, size, 0.705, 0.225, 0.044, LIGHT)
    return px


def render_smooth(size):
    """3× 超采样后缩小，边缘更平滑（PWA 图标在高分屏上更干净）"""
    SS = 3
    big = render(size * SS)
    W = size * SS
    out = []
    n = SS * SS
    for y in range(size):
        for x in range(size):
            r = g = b = 0
            for dy in range(SS):
                row = (y * SS + dy) * W + x * SS
                for dx in range(SS):
                    pr, pg, pb = big[row + dx]
                    r += pr; g += pg; b += pb
            out.append((r // n, g // n, b // n))
    return out


def main():
    for size in (192, 512):
        px = render_smooth(size)
        out = os.path.join(HERE, "icon-%d.png" % size)
        write_png(out, size, px)
        print("written:", out, "(%dx%d)" % (size, size))


if __name__ == "__main__":
    main()