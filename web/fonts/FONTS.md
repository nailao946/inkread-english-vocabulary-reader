# 内置英文阅读字体

本目录的 `.woff2` 是墨阶 InkLadder 内置的英文阅读字体（仅 Latin 子集，约 17–24 KB/款，随 Web 版 / PC / Android / macOS / 插件版一起离线分发）。全部字体采用 **SIL Open Font License 1.1**，许可全文见同目录 `OFL.txt`。

| 文件 | 字体 | 设计 / 气质 | 上游版权声明 |
|---|---|---|---|
| `literata-latin-400.woff2` | Literata | Google Play 图书同款屏幕阅读衬线：字面稳、长读不累 | Copyright 2017 The Literata Project Authors (https://github.com/googlefonts/literata) |
| `lora-latin-400.woff2` | Lora | 温暖的书卷衬线，笔画圆润、节奏舒服 | Copyright 2011 The Lora Project Authors (https://github.com/cyrealtype/Lora-Cyrillic), with Reserved Font Name "Lora". |
| `sourceserif4-latin-400.woff2` | Source Serif 4 | Adobe 开源屏幕衬线，清晰现代、大小字号都稳 | Copyright 2014 The Source Serif 4 Project Authors (https://github.com/adobe-fonts/source-serif) |
| `newsreader-latin-400.woff2` | Newsreader | 为报刊 / 长篇阅读设计，优雅且高可读 | Copyright 2020 The Newsreader Project Authors (http://github.com/productiontype/Newsreader) |
| `ebgaramond-latin-400.woff2` | EB Garamond | 经典 Garamond 书籍字体，文艺古典 | Copyright 2017 The EB Garamond Project Authors (https://github.com/octaviopardo/EBGaramond12) |
| `atkinsonhyperlegible-latin-400.woff2` | Atkinson Hyperlegible | Braille Institute 制作的易读无衬线，字母区分度高 | Copyright 2020 Braille Institute of America, Inc. |

## 来源与使用方式

- 下载自 Google Fonts（`fonts.googleapis.com` / `fonts.gstatic.com`），每款仅取 `latin` 子集、400 常规字重（用于正文阅读；粗体由浏览器合成）。
- `web/css/app.css` 顶部通过 `@font-face` 以 `Ink Literata` / `Ink Lora` / `Ink Source Serif` / `Ink Newsreader` / `Ink EB Garamond` / `Ink Atkinson` 引入，避免与本机同名系统字体冲突；中文等非拉丁字符自动回退到系统字体。
- 阅读器字体下拉 `[data-ff]` 与 `reader.js` 的 `READING_FONTS` 一一对应；`sw.js` 预缓存这 6 个文件，离线可用。
- 未修改字体文件本体；如替换或新增字体，请保持 OFL 1.1 许可并在本文件补充版权声明。
