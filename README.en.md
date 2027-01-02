<div align="center">

# 📖 InkLadder (墨阶)

[中文](./README.md) | **English**

<img src="Docs/社交/图片/B站封面_1280x720.png" alt="InkLadder — read English books at your own level" width="100%">

A **local-first** intensive English reading tool for desktop and mobile. It colours every word in a
text according to *your own* vocabulary — **unknown words in red, learning words in blue, and known
words keep the body text's normal colour** (the colours are customisable). Tap a word to look it up
instantly, with local TTS pronunciation, paragraph translation and AI translation.

Everything runs on your machine: no account, no cloud, no telemetry.

[![Web](https://img.shields.io/badge/Web-PWA-F7DF1E?style=flat-square&logo=pwa&logoColor=black)](web/)
![Desktop](https://img.shields.io/badge/Desktop-WPF%20%2B%20WebView2-512BD4?style=flat-square&logo=dotnet&logoColor=white)
![Android](https://img.shields.io/badge/Android-WebView-3DDC84?style=flat-square&logo=android&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-WKWebView-000000?style=flat-square&logo=apple&logoColor=white)
![Extension](https://img.shields.io/badge/Extension-Browser%20plugin-4285F4?style=flat-square&logo=googlechrome&logoColor=white)
[![Microsoft Edge Add-ons](https://img.shields.io/badge/Edge%20Add--ons-InkLadder-0078D7?style=flat-square&logo=microsoftedge&logoColor=white)](https://microsoftedge.microsoft.com/addons/detail/lomefkmmifdibhpcjiidijlpdjeionkj)
![Local-first](https://img.shields.io/badge/Local--first-offline%20%2B%20your%20own%20files-green?style=flat-square)
![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![QQ Group](https://img.shields.io/badge/QQ%20Group-1125450213-12B7F5?style=flat-square)

**▶️ [Open the web version](web/index.html)** &nbsp;·&nbsp; 🖥️ [WPF desktop app](wpf/) &nbsp;·&nbsp; 📱 [Android app](android/) &nbsp;·&nbsp; 🍎 [macOS app](macos/) &nbsp;·&nbsp; 🎨 [Theme spec](THEMES.md)

**🧩 [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/lomefkmmifdibhpcjiidijlpdjeionkj)** &nbsp;·&nbsp; [Browser extension docs](plugin/README.md)

**💬 QQ group: `1125450213`** &nbsp;·&nbsp; [🐞 Report a bug](https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=bug_report.yml) &nbsp;·&nbsp; [💡 Request a feature](https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=feature_request.yml)

</div>

---

## ✨ Highlights

- 🎨 **5 themes**, one-click switching (spec: [THEMES.md](./THEMES.md))
- 📚 **Local-first** — vocabulary, shelf, settings and API keys stay on your machine by default; one `vocab.json` is shared by the desktop app, the web version and the browser extension; optional free WebDAV cloud sync keeps multiple devices aligned
- 📖 **EPUB / MOBI / TXT / PDF** with inline images, three-colour highlighting, lemmatisation and a tap-a-word popup
- 🔤 **Offline dictionary** — bundled ECDICT (~400k words), works even when opened via `file://`
- 🌐 **Inline translation** — 8 official APIs + LibreTranslate + 3 free built-ins, auto mode falls back in order
- 🏷️ **Graded reading** — counts unknown / learning / known words and coverage, rates difficulty and lists the top 12 unknown words
- 🤖 **Bring your own LLM (BYOK)** — import your own model under Settings (13 provider presets incl. OpenAI / DeepSeek / Claude / Gemini / Ollama + custom; any relay domain is allowed) for **AI paragraph translation**, vocab-aware **AI book recommendations**, and **AI book generation** from a genre, theme and outline. **Writing strategies** can be picked one or many; 5 presets are built in and can be viewed, edited, recreated and reset to defaults
- 📊 **Vocabulary level & reading log** — a compact floating widget at the bottom-right of the shelf shows your vocabulary size, level (Lv.1–Lv.8), words needed for the next level, and the last 7 days of reading activity
- ☁️ **Cloud Sync & Backup (optional)** — *Settings → Cloud Sync & Backup*, pinned at the top: **Google Drive / OneDrive** (OAuth web login bound to the client; **both ship with built-in public login clients — click *Sign in via browser* to go straight to Google's or Microsoft's official login, no Client ID / Secret needed**) plus **Nutstore (Jianguoyun) / 123 Cloud Drive / Tianyi Cloud Drive / InfiniCLOUD / Koofr / custom WebDAV**. The provider title (e.g. *Cloud Sync · Free WebDAV*) is a clickable link to the provider's website; the archive-folder section is collapsed by default. Only **two backup buttons remain — Export backup / Import backup**: the exported JSON contains every book (text, inline images, progress, groups, stats), vocabulary, all settings, API keys, LLM and cloud-sync credentials, and importing it restores everything. Syncs settings, vocabulary (with deletion tombstones), books (content + images), reading progress / groups / stats and deletions; conflicts merge by timestamp, reading logs merge per day, shelf groups merge by id (deletions carry tombstones), and books stay visible as ungrouped if their group has not synced yet; passwords / tokens stay on this device; off by default; no third-party sync server in the middle

---

## 🖼️ Reading workflow and features

| Why a book feels too hard | Colour coding, paragraph and AI translation | Difficulty checks for video and web pages |
| --- | --- | --- |
| ![Why a book feels too hard](Docs/社交/图片/配图_02_为什么读不下去_1080x1440.png) | ![Colour coding and translation](Docs/社交/图片/配图_03_三色标记_1080x1440.png) | ![Video and web difficulty](Docs/社交/图片/配图_04_看视频先测难度_1080x1440.png) |

| AI book recommendations | AI-generated books | Free and download |
| --- | --- | --- |
| ![AI book recommendations](Docs/社交/图片/配图_05_AI找书_1080x1440.png) | ![AI-generated books](Docs/社交/图片/配图_06_AI写书_1080x1440.png) | ![Free and download](Docs/社交/图片/配图_07_免费与下载_1080x1440.png) |

<p align="center"><img src="Docs/社交/截图/阅读界面.png" width="92%" alt="InkLadder reader with colour coding, paragraph translation, AI translation and word lookup"></p>

---

## 📁 Repository layout (multiple front-ends, one codebase)

```
READ/
├── web/          Web version (HTML/CSS/JS — works in any browser, phone or desktop)
│   ├── index.html
│   ├── css/ js/ lib/ dict/ tests/ tools/
│   └── start-server.bat
├── wpf/          WPF desktop app (WPF + WebView2 shell — see wpf/构建说明.md)
│   └── InkLadder.slnx / InkLadder.sln   (VS 2022 17.10+ uses .slnx, older uses .sln)
├── android/      Android app (native WebView + embedded LocalServer Java shell — see android/README.md)
├── macos/        macOS app (native WKWebView + embedded LocalServer Swift shell — see macos/README.md)
├── plugin/       Browser extension (Chrome / Edge / Firefox)
├── Release/      Local release packages (not tracked; Chinese subfolders: web版 / pc版 / 安卓版 / mac版本 / 插件版)
├── Docs/         Documentation & promo materials (screenshots/ and 社交/ social media assets)
├── .github/workflows/build-apps.yml   CI: builds the Android APK and the macOS .app
├── THEMES.md     Theme spec + maintenance contract (shared by all front-ends)
├── HANDOVER.md   Architecture / handover notes (for developers and AI agents)
├── README.md     Chinese README
└── README.en.md  This file
```

> All four apps (WPF / Web / Android / macOS) share the same `web/` front-end. The Android and macOS shells bundle `web/` automatically at build time (excluding `tests/` and `tools/`), so front-end changes need no shell change.

---

## 🧩 Features (v0.8)

- 🎨 **5 themes**, one-click switching (spec: [THEMES.md](./THEMES.md))
- 📚 **Vocabulary**: import TXT / CSV / Excel (.xls/.xlsx) / clipboard; three-state
  marking (unknown / learning / known); batch operations; search & filter; **click any word to hear it**; **the Source column shows PC / MAC / Android / Web / Plugin and hovering reveals the exact book title & chapter**; the header checkbox selects all filtered words; the multi-select action bar is **fixed to the bottom of the screen** (reachable even deep in a long list) with a back-to-top button at the bottom-right; the old separate "Wordbook" tab is merged into Vocabulary (filter chips: All / Known / Learning / New). **Export scope is Selected > Current filter > All**, with 4 formats: **BuBeiDanCi TXT** (one plain English word per line, phrases skipped, disabled with a hint when fewer than 20 words), **MoMo TXT** (word + Tab + meaning), **Excel dictation** (背默表 + 默写纸 sheets), and **Excel full list** (word / meaning / status / source, re-importable)
- 📖 **Shelf**: **group chips + group frames + cover grid** (WeChat-Reading style)
  - **Chip bar**: `All / Ungrouped / each group / + New group` — tap any chip to enter it
  - **Group frames**: in the *All* view every group gets its own row — a frame header with
    **icon + name + book count** and a horizontally scrolling row of covers; tap the header to open it
  - **Cover grid**: opening a group shows a responsive cover grid (badge, progress bar and percentage per
    cell); “⋯” or right-click for details
  - **Group icons**: pick one of 14 presets in the create/edit dialog, or “none”
  - **Aligned information**: card rows have fixed heights (title exactly two lines, author and meta one
    line each), so progress bars and percentages line up no matter how long the titles are
  - **Reading progress**: thick rounded gradient bar (grey unread, amber reading, green finished) + percentage
  - **Details dialog**: cover, **“Continue reading” right under the progress bar**, a **segmented control**
    for the reading state (unread / reading / finished), a compact group selector, total reading time,
    last-read / added / finished timestamps
  - **Vocabulary difficulty (graded reading)**: counts **unknown / learning / known** words plus token
    coverage, rates the book (Easy ≥98%, Ideal i+1 95–98%, Challenging 90–95%, Frustrating <90%) with
    advice, and lists the **top 12 high-frequency unknown words** (one click to add them all)
  - **🔍 Find a book**: type a title/author and it opens that site's own search results
    (Project Gutenberg, Standard Ebooks, Open Library, Douban Books); a “custom source” field accepts any
    URL template with `{q}` as the keyword placeholder
- 📖 **Reader**: EPUB / MOBI / TXT / PDF (including inline images); three-colour highlighting plus
  lemmatisation; tap-a-word popup with pronunciation, dictionary meaning and online translation.
  EPUB illustrations resolve relative paths (`../images/...`), `<a><img>` and `<svg><image>`; images are shown as-is and never translated
- 🧩 **MOBI parsing (deep fixes in v0.5)**: PalmDOC *distance* back-referencing, backward-encoded
  trailing entries and multi-byte overlap — three spec-level bugs fixed. Real Kindle books (e.g.
  *Boundless*) import completely: title / author / cover / 89-chapter TOC / inline images / 680k chars
- 🔤 **Offline dictionary**: bundled ECDICT (~400k words, 25.7 MB shards). Instant phonetics, part of
  speech and Chinese definitions. Works even when `index.html` is opened via `file://` — shards are
  loaded with `<script>` tags, so no fetch/HTTP is required
- 📄 **Reading modes**: continuous scroll or page-flip (WeChat-Reading style vertical pagination with **custom keyboard shortcuts such as A/D, touch swipe, and mouse-wheel / trackpad swipe navigation; the old left/right arrow buttons are removed**); click the bottom page number to type a page and jump to it; a **floating TOC drawer that slides in from the left without squeezing the text or repaginating** (three tabs: Contents / Bookmarks / Highlights; page numbers on the right, current chapter highlighted); **page mode locks vertical page scrolling** so the wheel only flips pages; **bookmarks** (plain text buttons, no coloured emoji) you can add, remove and jump to; changing font, size or line height keeps your current page; page mode renders the first screen incrementally and paginates the rest in the background, so long books open instantly; **reading progress is computed from the whole book's content blocks**, so background pagination / lazy loading never makes the percentage drop from 40% back to 5%
- 🖍️ **Selection toolbar / sentence highlights**: selecting a sentence in the reader shows three uniformly styled icon buttons — **Translate** (translate icon) / **Ask AI** (`AI`) / **Highlight** (underlined A), with no coloured emoji; *Ask AI* performs **local colour-coded long-sentence analysis**: the model splits the sentence into subject-predicate backbone / clause / prepositional phrase / non-finite phrase / appositive / other modifier segments and returns JSON; the app renders them in a wider popup with role colours (tinted background + matching underline + legend) together with the **full Chinese translation, core backbone (English + Chinese) and a short grammar tip**; under *Settings → AI Models* there is an editable, collapsed-by-default **Long-sentence Skill** block (view, edit, save or reset the prompt; changes apply immediately and sync/back up with settings); *Highlight* underlines the sentence, saves it to the book, and lists it under the TOC's Highlights tab for jumping back or removing
- 🗂️ **Shelf experience**: books inside a group are ordered by reading recency (the book just opened moves to the top); a compact floating panel at the bottom-right shows your vocabulary size, CEFR-style level, words needed for the next level, and the last 7 days of reading activity; TOC and page controls never leak onto the shelf when switching tabs; the top navigation no longer has a separate Wordbook tab
- ⌨️ **Custom shortcuts**: Settings → Shortcuts. Click a key box and press the new key to record it
  (conflicts swap automatically; one-click reset). Page flip defaults to `←` / `→` and can be changed to
  `A` / `D`; shortcuts only fire in the reader and never while typing in an input
- 🔠 **Typography**: **six built-in English reading fonts (local woff2, offline-capable, SIL OFL 1.1)** — **Literata** (screen-first long-form serif), **Lora** (warm bookish serif), **Source Serif** (crisp modern serif), **Newsreader** (newspaper / long-read serif), **EB Garamond** (classic literary serif), **Atkinson Hyperlegible** (high-clarity sans) — plus system Georgia serif / sans-serif / KaiTi (9 choices total); **Settings → Theme** includes a **Reading font & typography** block (font / size / line height / live preview) synced both ways with the reader's Aa panel; font size, line height and family update live, and the font picker shows an English preview sentence underneath; reading progress bar that
  remembers position per mode (computed from whole-book content blocks so background layout stays stable)
- 🔊 **Read-aloud & TTS**: **sentence-by-sentence reading with the active sentence highlighted**; *Read all* **starts from the first sentence of the first block on the current page**; each paragraph has translate-icon, **AI**, and speaker-icon buttons (the speaker reads just that paragraph; click again to stop); **external TTS APIs** in Settings → TTS (Local system voice vs. External API) with built-in presets for **Xiaomi MiMo / Doubao (Volcano Speech) / Alibaba Bailian Qwen-TTS / OpenAI-compatible relays**, with preview and automatic fallback to the system voice; local voice detection fixed (retries when `getVoices()` is initially empty, merges native-shell voices, sorts & labels natural/neural voices, keeps all Windows voices, no more "no English voice detected" message); **tap-to-pronounce** also works in the vocabulary list
- 🎛️ **Streamlined Settings**: sections are ordered **Theme → TTS → Highlight colours → Translation APIs → AI Models → Shortcuts → Cloud Sync & Backup → About**; verbose descriptions removed or moved into `?` hover tips beside headings; the **Theme** section holds the 5 theme cards plus **Reading font & typography**; all translation providers fold into a collapsed **Provider & Key management** section with a live configured count; an editable **Long-sentence Skill** sits at the bottom of AI Models; "GitHub · About" renamed **About**; **the PC title bar just says "Ready"**, and the small dot beside it is the **cloud sync status (green success / red failure / amber syncing / grey idle)**; coloured emoji removed across the UI in favour of monochrome linear icons and compact text; **the top-left logo uses the app icon** (same artwork as WPF / Android / macOS / extension / favicon)
- 🌐 **Translation** (works on both front-ends):
  - 8 official APIs: **Youdao** (three fields + signature), **Tencent Cloud TMT** (SecretId/SecretKey),
    **Alibaba Bailian** (**API Key only**, defaults to qwen-plus),
    **Alibaba Machine Translation** (AccessKeyId/AccessKeySecret, enable the service first),
    **Volcano Ark · Doubao** (**API Key only**, translation model via Responses API),
    **Volcano Machine Translation** (AccessKey/SecretKey, enable the service first),
    **DeepL** (**API Key only**, Free/Pro auto-detected), **Microsoft Translator (Azure)** (**Key + optional region**)
  - 1 open-source/self-hosted option: **LibreTranslate** (enter any instance URL — local forwarding has no domain whitelist)
  - 3 free built-ins (no key needed): MyMemory (reachable from mainland China), Google, Bing
  - Auto mode tries configured official APIs in order (Youdao → Tencent → Bailian → AliMT → Ark → VolMT → DeepL → MS → Libre),
    then falls back to MyMemory
  - Collapsible provider cards, each with a **clickable “Get a key ↗” link**; expanding one card never
    stretches its neighbours
  - **API key first**: Alibaba and Volcano need just one key — no AccessKey/Secret pairs
  - **Auto-translate on word tap** (can be disabled; results are cached in memory)
  - **Complete dictionary senses for words**: tapping *Translate* fetches the full entry — Youdao reads Youdao Dictionary directly, other MT APIs are enriched with the full Youdao entry, and LLM APIs are prompted to list all common senses by part of speech. A small **Overwrite** button at the top-right of the result replaces the vocabulary meaning with all senses (old senses are cleared and locked so the offline dictionary cannot merge them back); individual senses remain clickable to merge. An **AI word translation** button sits to the right of *Cambridge Dictionary*, followed by an **Examples** button that expands the most common bilingual example sentences from the dictionary and Oxford/Collins sources (click again to collapse)
  - **Local forwarding (essential)**: browsers block direct calls to those APIs with CORS. The
    desktop app ships a forwarder; the web version gets one by launching `web/start-server.bat`
    (`tools/serve.py`). The front-end probes `/__proxy` and routes through it automatically, so the
    **web version can use official APIs too**. Forwarding **does not restrict domains** (only validates
    http/https), so custom relay stations and self-hosted model / LibreTranslate URLs work out of the box
  - Proxy support (desktop): `http://` and `socks5://` for Google/Bing
- 📝 **Per-article word list** and three-colour statistics
- 🤖 **LLM import (BYOK)**: *Settings → Large Models → ＋ Import model* — display name, provider, API protocol (OpenAI-compatible / Anthropic / Gemini), Base URL and API Key; the **⟳** button beside the model field fetches the model list; context window (8K / 16K / 32K / 64K / 128K / 200K / 1M) and creation strategies (engaging / graded / literary / concise / balanced) come preset. **Creation strategies support single or multiple selection**; click *View / Edit strategies* to inspect, edit presets, restore defaults, or add custom strategies
  - **AI paragraph translation**: every paragraph in the reader gets an **“AI”** button of the same size next to “译”; it translates via your model with its own cache
  - **Editable Long-sentence Skill**: the collapsed **Long-sentence Skill** block under AI Models ships with the pruning method, six component categories and full-translation requirements; edit the prompt, save (badge turns *Custom*) or reset to defaults. It is used by selection → *Ask AI*, syncs/backs up with settings, and the output contract is fixed to JSON (`segments`, `translation`, `skeleton`, `skeletonTranslation`, `tip`). Results render locally in six theme-aware component colours (`--sa-*` variables registered in `THEMES.md`) plus the full translation, core backbone (EN/ZH) and tip; non-JSON / legacy model output falls back to plain text
  - **✨ AI find-a-book**: the Find a Book dialog gains “Site search / ✨ AI find-a-book” tabs. A built-in prompt reads your vocabulary profile (unknown / learning / known + i+1 level) and recommends the next book that will push you forward, with a reason. Public-domain lookup (Gutendex + Open Library + Project Gutenberg) is built in — **no MCP setup needed** — and a recommendation can be imported straight to your shelf
  - **✨ AI generate a book**: left of *Import ebook* on the shelf. Fill in genre, theme, an optional outline, target word count, chapter count and difficulty (default: auto-match your vocabulary i+1); it writes the book chapter by chapter with progress and cancel support, then adds it to the shelf and opens it
  - Model settings travel with your exported settings archive; local forwarding has no domain whitelist, so relay stations and self-hosted endpoints work directly (API keys stay on this device by default; enable *Sync API keys* in cloud sync to carry them to your other devices via your own cloud drive)
- ☁️ **Cloud Sync & Backup (optional)**: cloud sync sits at the top of *Settings → Cloud Sync & Backup* with a status badge on the left and a clickable title. **Google Drive** (hidden `appDataFolder`) and **OneDrive** (Graph `special/approot`) use OAuth 2.0 + PKCE web login. **Both are ready out of the box**: public clients are built in (Google desktop client `ink` and a Microsoft public client), so clicking *Sign in via browser* opens the official consent page directly — there is no Client ID / Secret input and no advanced-settings section. WebDAV presets: **Nutstore / 123 Cloud Drive / Tianyi Cloud Drive / InfiniCLOUD / Koofr / custom WebDAV** (remote folder defaults to `InkLadder`). Click **Test connection** (probe upload/delete) and **Sync now** (or leave **Auto sync** on). Syncs settings, vocabulary (with deletion tombstones), books (content + images), reading progress, groups, stats, deletions, translation API keys and LLM configurations; conflicts merge by timestamp, reading logs merge per day, shelf groups merge by id with deletion tombstones (missing groups fall back to ungrouped instead of hiding books), and API keys / LLM models merge per field and per model id (blank values never overwrite existing ones; cleared keys are pushed back automatically). If the cloud vocabulary file is corrupt, the original is backed up on the drive and rebuilt from local words without overwriting local data or blocking book sync. Passwords / OAuth tokens stay on this device (never in `settings.json`), and sync is off until you configure it
- 🗃️ **Full backup**: *Export backup* writes `inkladder-backup-YYYY-MM-DD.json` into the `backups/` subfolder of your archive directory (next to `settings.json`, `books/` and `vocab.json`; no longer lands in system Downloads — only a plain `file://` page or extension without the local store falls back to download) containing all books (with images, progress, groups, stats), vocabulary, settings, API keys, LLM configs and cloud-sync credentials. *Import backup* replaces the library and restores everything (books on disk are cleaned up so deleted books cannot come back; cloud OAuth bindings keep working without re-login; the local archive folder path is preserved). Older v2 backups remain importable. The archive folder is a collapsed-by-default `<details>` section that auto-saves on change
- 🎨 **New brand — InkLadder (墨阶)**: new icon (deep paper tile + amber frame + three rising stair-pages + top light) across exe, window, shortcut and PWA; existing `%LOCALAPPDATA%\InkRead` and `Documents\InkRead` data are migrated automatically on first launch
- 📲 **PWA**: `manifest.json` + service worker (network-first), installable on desktop/mobile home screen
- 🎬 **Demo article**: `index.html?demo=1`

---

## 🚀 Running the web version

- **Simplest**: double-click `web/index.html`. TXT / EPUB / MOBI import and offline dictionary lookups
  all work.
- **To use official translation APIs**: double-click `web/start-server.bat` (local forwarder that
  bypasses browser CORS) or run `python web/tools/serve.py [port]`.
- **PDF import** also needs this HTTP server (the PDF parsing worker requires it).
- **Quick tour**: open `web/index.html?demo=1`.

---

## 🖥️ Running the desktop app (WPF)

- **No Visual Studio needed**: double-click `Release/pc版/InkLadder-PC-v0.8.3-win-x64.exe` (local release package; binaries are not committed to git).
- **Self-contained**: all front-end assets (including the 51 MB dictionary shards) are embedded into
  `InkLadder.dll` at build time, so no `web/` folder or external server is required at runtime. An
  embedded HTTP server on `127.0.0.1` serves them to WebView2 (giving standard behaviour for service
  workers, IndexedDB, the PDF worker and TTS) and also exposes `/__proxy` for translation APIs.
- **Building**: open `wpf/InkLadder.slnx` in VS 2022 (17.10+) or run
  `dotnet build wpf/InkLadder.slnx -c Release`; publish a self-contained single file with
  `dotnet publish wpf/InkLadder.csproj -c Release -r win-x64 -p:PublishSingleFile=true -p:SelfContained=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true`.
- **Live front-end editing**: set the `INKLADDER_WEB_DIR` environment variable to the `web` folder (the legacy `INKREAD_WEB_DIR` still works) and the shell will prefer the files on disk.
- Vocabulary/book data lives in `%LOCALAPPDATA%\InkLadder\WebView2` (auto-migrated from the old `InkRead` folder) and survives upgrades.
- **Startup log** (for blank-window issues): `InkLadder.log` next to the exe, falling back to
  `%LOCALAPPDATA%\InkLadder\inkladder-desktop.log`.

---

## 📱 Running the Android app

- **Install directly**: download the latest `InkLadder-Android-v*.apk` from [Releases](https://github.com/nailao946/inkread-english-vocabulary-reader/releases) (or grab the `InkLadder-Android-debug.apk` CI artifact — GitHub Actions “Build Android & macOS apps” builds it on every push; locally run `cd android && ./gradlew assembleDebug`), copy it to the phone and install (Android 7.0+, allow “install unknown apps”).
- **Same features as the desktop app**: the shell starts the same local server on `127.0.0.1:17890` and serves the bundled `web/` (including the 51 MB dictionary shards) to the WebView — `/__proxy` forwarding for official translation / AI APIs and `/__store` on-disk archive (default `Android/data/com.inkladder.app/files/Documents/InkLadder`, configurable in Settings) all work.
- **Native glue**: system TTS (`TextToSpeech` shimmed as `speechSynthesis`), JSON/Excel export saved to `Download/InkLadder`, file picker, JS dialogs, external links / `window.open` handed to the system browser, hardware Back button unwinds popups → word card → dictionary → shelf.
- **Build**: JDK 17 + Android SDK (platform 34, build-tools 34.0.0); `cd android && ./gradlew assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`. A `syncWebAssets` Gradle task copies `../web` (excluding `tests/`, `tools/`) at build time.

---

## 🍎 Running the macOS app

- **Use it**: download the latest `InkLadder-macOS-v*.zip` from [Releases](https://github.com/nailao946/inkread-english-vocabulary-reader/releases) (or the `InkLadder-macOS.zip` CI artifact), unzip `InkLadder.app` and move it to Applications (universal binary, macOS 12+). It is ad-hoc signed (not notarised); on first launch right-click → Open, or run `xattr -dr com.apple.quarantine /Applications/InkLadder.app`.
- **Same features as the desktop app**: embedded `127.0.0.1:17890` server (static assets + `/__proxy` + `/__store`), default archive `~/Documents/InkLadder` (auto-migrates the legacy `Documents/InkRead`); system TTS via `AVSpeechSynthesizer` (shimmed as `speechSynthesis`), exports saved to `~/Downloads` (full backup JSON goes to `<archive>/backups/` first), native file panel / `confirm` / `alert` / external links / new windows / `<a download>`, plus an Edit menu for ⌘C/⌘V/⌘A, ⌘R reload and ⌘+/⌘-/⌘0 zoom.
- **Build** (macOS 12+, Xcode Command Line Tools): `bash macos/build.sh` (host architecture) or `UNIVERSAL=1 bash macos/build.sh` (arm64 + x86_64 universal binary); outputs `macos/dist/InkLadder.app` and `macos/dist/InkLadder-macOS.zip`. No Xcode project is needed — SwiftPM builds it, the script assembles the .app, copies `web/`, ad-hoc signs and zips it; the CI `macos-latest` job runs exactly this script.

---

## 📚 Supported formats and limitations

| Format | Status |
|---|---|
| TXT | ✅ Auto-detects UTF-8 / UTF-16 / GBK·GB18030 — no mojibake |
| EPUB | ✅ Standard EPUB (ZIP + OPF + XHTML) |
| MOBI | ✅ Uncompressed / PalmDOC LZ77 (including backward trailing entries and multi-byte overlap). ❌ DRM and HUFF/CDIC (AZW3/KF8) are reported with a clear message (convert with Calibre) |
| PDF | ✅ PDFs with a text layer. ❌ Scanned image-only PDFs are reported clearly (OCR not supported yet) |

---

## 🔒 Data and privacy

By default all data (vocabulary, shelf, settings, API keys) stays **on your machine**. Nothing is uploaded unless you explicitly configure **your own cloud drive** under *Settings → Cloud Sync & Backup* (Google Drive / OneDrive / WebDAV, including Nutstore / 123 Cloud Drive / Tianyi Cloud Drive): then settings, vocabulary, books and progress are uploaded directly to your own drive over HTTPS (there is no InkLadder server in the middle). Passwords and OAuth tokens stay on this device and are never written into `settings.json`. **Exported full-backup files contain API keys and cloud-sync credentials — keep them somewhere safe.**
The only other outbound requests are the online translation and **LLM features (AI translation / AI find-a-book / AI generate a book)** you explicitly trigger: they send requests with your own API key directly to the provider you chose (or local Ollama / LM Studio), and book verification queries the public Gutendex / Open Library catalogs. Everything else is fully offline.

### ☁️ Cloud Sync & Backup (optional)

In *Settings → Cloud Sync & Backup*, the cloud-sync card is pinned at the top: the status badge comes first, the clickable title (e.g. **Cloud Sync · Free WebDAV**) opens the provider's website, and **Archive folder** is a collapsed-by-default `<details>` section that auto-saves when changed.

| Provider | How it connects | Notes |
|---|---|---|
| **Google Drive** | OAuth web login (PKCE, **built in — nothing to fill in**) | Uses the hidden `appDataFolder` space. The desktop client `ink` is built in: switch to Google Drive, click *Sign in via browser*, sign in on Google's official page and approve — no Client ID / Secret needed, and there is no advanced-settings or custom-client UI. If Google blocks the consent screen, add your account as a test user (or publish the app) under *OAuth consent screen* in [Google Cloud Console](https://console.cloud.google.com/apis/credentials) |
| **OneDrive** | OAuth web login (PKCE, **built in — nothing to fill in**) | Uses Graph `special/approot`. A Microsoft login client for **personal Microsoft accounts** is built in (redirect URI `http://localhost:17890/oauth-callback.html` is already registered): switch to OneDrive, click *Sign in via browser*, sign in on Microsoft's official page and approve — no Client ID / Secret needed and no Azure app registration required |
| **Nutstore / Jianguoyun** | WebDAV | Address prefilled; use an **app password** created under Account info → Security → Third-party apps |
| **123 Cloud Drive** | WebDAV | Enable WebDAV first; fill `https://webdav-<uid>.pd1.123pan.cn/webdav` (placeholder shown) with your account / app password |
| **Tianyi Cloud Drive** | WebDAV | Enable WebDAV first; address prefilled (`https://dav.cloud.189.cn/`); enter account / app password |
| **InfiniCLOUD** | WebDAV | 20 GB free; enter your own WebDAV URL (`https://<your-id>.teracloud.jp/dav/`) and app password |
| **Koofr** | WebDAV | 10 GB free; address prefilled; create an App password under Preferences → Password |
| **Custom WebDAV** | WebDAV | Any standard WebDAV (NAS / Nextcloud / self-hosted) supporting `GET / PUT / DELETE / MKCOL` |

> OAuth callback results are posted to the local `/__oauth` endpoint (implemented in WPF / Web / Android / macOS), and the client picks them up automatically. You can unbind at any time.

WebDAV steps: choose a provider, fill address (mostly prefilled), remote folder (default `InkLadder`), account and app password; click **Test connection** (uploads and deletes a probe file); then **Sync now** (or keep **Auto sync** on). On a second device, enter the same configuration — or sign in with the same Google / OneDrive account. Uncheck **Sync API keys** to strip translation and LLM keys from the uploaded settings.

What syncs and how conflicts resolve:
- **Settings** (theme, shortcuts, translation APIs, LLM configs, reading log, …): the newer copy by timestamp wins; reading logs merge per day (max seconds and book union).
- **Vocabulary**: additions, edits and deletions; deletions propagate via tombstones (`vocab-tombstones.json`), so an old device will not resurrect removed words; re-marking a word revives it.
- **Books**: book content and inline images (`book-<id>.json`); progress, reading state, duration, group and stats are stored separately (`meta-<id>.json`) so progress-only updates do not re-upload whole books; book deletions propagate.
- **Remote layout** is flat: `manifest.json`, `settings.json`, `vocab.json`, `vocab-tombstones.json`, `book-<id>.json`, `meta-<id>.json` (stored in `appDataFolder` on Google Drive, `approot` on OneDrive).
- Use `start-server.bat` (or the desktop / Android / macOS app) rather than opening `index.html` via `file://`, because browser CORS may block sync requests. The browser extension does not include cloud sync yet.

### 🗃️ Full backup (Export / Import)

Only two buttons live under *Cloud Sync & Backup*: **Export backup** writes `inkladder-backup-YYYY-MM-DD.json` into the `backups/` folder inside your archive directory (same place as settings, books and vocabulary; plain `file://` / extension without local store falls back to browser download) containing all books (text, images, progress, groups, stats), vocabulary, settings, API keys, LLM configs and cloud-sync credentials (including OAuth tokens). **Import backup** restores everything: it replaces books and vocabulary, cleans up old book files on disk, restores settings / AI / cloud-sync bindings (no re-login needed) while keeping the local archive folder path. Older v2 full backups and config backups are still accepted. The file is plain JSON — store it safely.

### 💾 Automatic on-disk archive

The desktop app, the Android / macOS apps and the web version launched via `start-server.bat` write your progress to real files
(WPF default `Documents\InkLadder`, macOS default `~/Documents/InkLadder`, Android default the app's external documents folder `InkLadder`; configurable under *Settings → Cloud Sync & Backup → Archive folder*):

| File | Contents |
|---|---|
| `vocab.csv` | All words with state (UTF-8 BOM — opens directly in Excel / WPS) |
| `vocab.json` | Same data, lossless for the app |
| `books/<title>.json` | Full text and reading progress of each imported book |
| `settings.json` | All settings + API keys (**copy this single file to move to another machine**) |

Writes happen when you mark a word, run batch operations, import a book or change settings
(debounced 0.7 s), plus a final flush on exit. On startup, if local storage is empty, the archive is
restored automatically.

**Browser extension:** after binding the same archive folder under *Settings → Vocabulary sync → Archive folder*,
the `plugin/` extension reads `vocab.json` without the desktop app running, and writes your marks back.
Marks written back include the **meaning** looked up on the card (new words get `meaning`, existing empty meanings are filled in), so they never cost another API call.
The desktop/web side watches `vocab.json` every 2 seconds and merges before every save, and the extension aligns quietly every minute (plus when the popup opens or an article is analysed), so both sides stay in sync; un-marking uses `vocab-tombstones.json` so an old cache on another end cannot add the word back.
It also reads `settings.json` **once** (translation API keys **and large-model / AI config**), so translation and the small **AI** paragraph button in reading mode work directly **without opening the desktop app**.
The popup has a **"Disable on this site"** button; search-engine result pages and words inside links are never coloured and never block clicks.
Word cards also support **Translate** (full dictionary senses; machine-translation engines are enriched with Youdao's complete entry), **AI word translation**, and **Examples** (up to 6 bilingual common sentences). Each sense can be merged with **＋** while **Overwrite** replaces and locks the stored meaning (`meaningLocked`) so old offline-dictionary senses no longer come back; offline and saved senses are merged line by line.

---

## 🧪 Tests

```
node tests/test-importers.mjs   # 20/20 TXT encodings, EPUB, MOBI, word lists, lemmatisation, signatures
node tests/test-bridge.mjs      # 15/15 desktop API bridge (interception, bodies, headers, status, errors, concurrency)
node tests/test-engines.mjs     # 24/24 four official engines, dispatch, auto chain, API-key-only providers, HMAC vs Node crypto
node tests/test-store.mjs       # 41/41 on-disk archive against a real server (CSV format, traversal guard, restore, three-way vocab merge)
node tests/test-dict.mjs        # 8/8  dictionary shards, lookup, lemmatisation, file:// fallback
node tests/test-shelf.mjs       # 96/96 reading state, groups + icons, reading time, throttling, group frames, orphan-group fallback, difficulty, phrases
node tests/test-ai.mjs          # 46/46 LLM import, protocols/model list, multi-select strategies, AI translation, AI find-a-book, AI book generation
node tests/test-web.mjs         # 79/79 web completeness (assets + MIME, key scripts, proxy/archive live, page structure, merged Cloud Sync & Backup section, two backup buttons, collapsed archive folder)
node tests/test-native-shell.mjs # 33/33 native shell adapter (Android/macOS bridge contract, native TTS shim, save callbacks, back-button unwinding, static wiring)
node tests/test-reader-ui.mjs   # 59/59 headless Edge E2E (flip arrow buttons removed, single-row PC toolbar, page-mode reading box fully inside the viewport and clear of the page indicator, switching from page-mode reading to Settings releases the scroll lock so Settings scrolls and restores on return, uniform word-list status/action pills, rebinding to A/D flips pages, mouse-wheel / trackpad swipe page flip, progress stays stable after background pagination, EPUB images render untranslated, full senses / overwrite / AI word translation / example sentences, GitHub feedback buttons & QQ group, page-jump input, floating slide-out TOC page numbers & highlight, bookmarks, font change keeps page, reopening a book restores the saved page with matching visible page, scroll-mode TOC & bookmarks, vocab HUD)
node tests/test-upgrade-ui.mjs  # 33/33 headless Edge E2E (page-mode scroll lock, floating TOC without squeezing text, icon-only selection Translate / Ask AI / Highlight with uniform style, Highlights tab, paragraph translate icon / AI / speaker icon, active-sentence highlight & read from current page, paragraph read, vocab click-to-pronounce / select-all / fixed batch bar / 4 export formats & scope rules, unified top-left app-icon logo & favicon, Settings order & Long-sentence Skill editing, 6 built-in reading fonts & local woff2 loading, Settings → Theme typography controls synced both ways with the reader Aa panel, Settings ? tips / collapsed providers / external TTS / two backup buttons / open archive folder, cloud sync ok/err status reporting)
node tests/test-ai-ui.mjs       # 23/23 headless Edge E2E (LLM import & strategy dialog, AI paragraph translation, AI find-a-book, AI book generation)
node tests/test-cloud.mjs       # 133/133 cloud sync (multi-device simulation: settings / field-level translation API key & LLM config merge / corrupt cloud vocabulary auto-backup and rebuild / vocabulary tombstones / books with images / progress / deletions / conflict merge / group merge + tombstones / failure retry / manifest alignment + serve.py proxy + Google Drive & OneDrive OAuth mocks + built-in Google/OneDrive client resolution + /__oauth staging)
node tests/test-cloud-ui.mjs    # 36/36 headless Edge UI (Cloud Sync & Backup, 8 providers, OAuth panel/mock bind/unbind, built-in Google & OneDrive clients with nothing to fill in, collapsed archive folder, full-backup export + overwrite import, desktop/mobile layout)
```

See [HANDOVER.md](./HANDOVER.md) for architecture, module responsibilities, data model and handover notes.

---

## 🛠️ Tech Stack

![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css3&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Service%20Worker-5A0FC8?style=flat-square&logo=pwa&logoColor=white)
![.NET 8](https://img.shields.io/badge/.NET%208-WPF-512BD4?style=flat-square&logo=dotnet&logoColor=white)
![WebView2](https://img.shields.io/badge/WebView2-Embedded%20browser-0078D6?style=flat-square&logo=microsoftedge&logoColor=white)
![Android](https://img.shields.io/badge/Android-Java%20WebView-3DDC84?style=flat-square&logo=android&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-Swift%20WKWebView-000000?style=flat-square&logo=swift&logoColor=white)
![ECDICT](https://img.shields.io/badge/ECDICT-400k%20words-3776AB?style=flat-square&logo=python&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-tests%20only-339933?style=flat-square&logo=nodedotjs&logoColor=white)

---

## Contact & feedback

- **QQ group**: **`1125450213`** (Chinese-speaking community for usage questions, feedback and feature ideas)
- **🐞 Report a bug**: [open the Chinese bug template](https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=bug_report.yml)
- **💡 Request a feature**: [open the Chinese suggestion template](https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=feature_request.yml)
- You can also browse [GitHub Issues](https://github.com/nailao946/inkread-english-vocabulary-reader/issues); the PC app and browser extension both include the same quick buttons in their About sections.

---

⭐️ From [nailao946](https://github.com/nailao946)