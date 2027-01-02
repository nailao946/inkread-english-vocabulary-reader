# InkLadder 项目交接文档（HANDOVER）

> 面向后续接手的人 / AI 代理。读完这份文档应能独立定位代码、改动前端、构建 WPF / Android / macOS 版、跑通测试。
> **English TL;DR** at the bottom of this file.

---

## 0. 一句话说明

**墨阶 InkLadder** 是一个本地优先的英语精读工具：把英文文本里的每个词按「你的词汇量」着色
（生词红 / 在学蓝 / 已学黑），点词即查（离线词典 + 在线翻译 + TTS 发音），并记录阅读进度与时长。

**同一套前端跑在四个壳里**：
1. **Web 版**：`web/` 纯静态（HTML/CSS/JS，无构建步骤、无 node_modules）；
2. **桌面版**：`wpf/` 的 WPF + WebView2 外壳，把 `web/` 全部**内嵌**进 exe，再通过内置本地服务喂给 WebView2；
3. **Android 版**：`android/` 原生 WebView + Java 内置 LocalServer（构建时 `syncWebAssets` 把 `web/` 打进 `assets/web/`）；
4. **macOS 版**：`macos/` 原生 WKWebView + Swift 内置 LocalServer（`build.sh` 把 `web/` 拷进 `.app/Contents/Resources/web`）。
3、4 与 WPF 壳同一套端点与桥约定：`/__proxy`、`/__store`、固定 127.0.0.1:17890、`web/js/native-shell.js` 原生适配层。

---

## 1. 目录与文件职责

```
READ/
├─ web/                       Web 前端（改动 99% 发生在这里）
│  ├─ index.html              唯一页面：顶栏/书架/阅读/词库/设置 的静态骨架 + 脚本加载顺序（生词本已合并进词库）
│  ├─ manifest.json,sw.js     PWA（network-first；桌面版同样会注册）
│  ├─ css/app.css             全部样式（走 CSS 变量，主题见 THEMES.md）
│  ├─ css/cloud.css           云同步设置卡片样式（紧凑网格，跟随 5 套主题变量）
│  ├─ js/
│  │  ├─ util.js              DOM/转义/分词/词形还原/防抖；**IR.escLines()**：把字面量 \n 与真换行统一成 <br>
│  │  ├─ storage.js           IndexedDB(openDB/vocabStore/bookStore) + localStorage 设置(IR.settings)
│  │  ├─ dict.js              离线词典（ECDICT 分片：<script> 优先、fetch 兜底；IndexedDB 缓存）
│  │  ├─ themes.js            5 套主题定义与 applyTheme
│  │  ├─ importers.js         TXT/EPUB/MOBI/PDF 解析 → {title,author,cover,text,blocks,toc}
│  │  ├─ translate.js         翻译：8 家官方接口 + 3 家免费内置；签名、apiFetch(本地转发)、多行文本
│  │  ├─ ai.js               大模型统一层（IR.ai）：13 服务商预设 / 3 协议 / 上下文与策略预设 / listModels / chat / AI 段落翻译 / 词库画像 / AI 找书（Gutendex+OpenLibrary 核验与 Gutenberg 导入）/ AI 生成书
│  │  ├─ vocab.js             词库页面 + 备份/配置导入导出（IR.exportBackup/exportConfig/importBackup/importConfig）
│  │  ├─ filestore.js         磁盘存档（/__store）：settings.json / vocab.csv+json / books/*.json + 自动挂钩 + 词库删除墓碑
│  │  ├─ cloud.js             云同步与备份（IR.cloud）：WebDAV（坚果云/123云盘/天翼云盘/InfiniCLOUD/Koofr/自定义）+ Google Drive / OneDrive（OAuth 2.0 PKCE）；设置/词库/书本/进度/删书多端同步 + 设置页置顶卡片注入
│  │  ├─ settings.js          设置页（顺序：主题/发音/标注三色/翻译接口/AI 大模型+长难句拆解 Skill/快捷键/云同步与备份/关于）
│  │  ├─ reader.js            书架（分组/进度/状态/详情）、阅读器、TTS(IR.tts)、朗读队列、词表弹窗
│  │  ├─ desktop-bridge.js    仅桌面版生效的兜底通道：把翻译请求转成 WebMessage 交宿主 HttpClient
│  │  ├─ native-shell.js      Android/macOS 原生壳适配层（IR.shell）：平台识别、原生 TTS 垫片(speechSynthesis)、
│  │  │                       导出保存桥、外链/打开存档目录、Android 返回键逐级收起；浏览器/WPF 下自动空操作
│  │  └─ app.js               启动编排（IR.settings.load → openDB → vocab.reload → filestore.init+restore → 挂载 UI）
│  ├─ dict/*.js|json          ECDICT 分片（27 字母分片，共 ~51MB；**必须随仓库分发**）
│  ├─ lib/                    jszip / pdf.js / xlsx（前端依赖，全部本地）
│  ├─ oauth-callback.html      OAuth 网页登录回调页：解析 state/code/error 后 POST 给本机服务 /__oauth
│  ├─ tools/serve.py          网页版本地服务：静态 + /__proxy 翻译转发 + /__store 存档 + /__oauth OAuth 回调暂存（零依赖，Python 3.6+）
│  ├─ start-server.bat        一键启动 serve.py（纯 ASCII 提示，避免 cmd 编码乱码）
│  └─ tests/                  自动化测试（见 §7）+ 小样本 samples/
├─ wpf/                       桌面壳（.NET 8 / WPF / WebView2）
│  ├─ InkLadder.csproj          内嵌 web/** 为 EmbeddedResource（LogicalName=web/...）；无 CopyWeb 拷贝步骤；
│  │                          ApplicationIcon=Assets\InkLadder.ico（任务栏/资源管理器图标，7 尺寸 16→256）
│  ├─ Assets/InkLadder.ico      应用图标（BMP 16/24/32/48/64 + PNG 128/256）；gen-ico.mjs 生成 + 预览 PNG
│  ├─ MainWindow.xaml         自绘标题栏（深纸色+金徽标，与 web 同色系）+ WebView2 内容区 + Icon
│  ├─ MainWindow.xaml.cs      显式初始化 WebView2、导航、诊断日志、备用 WebMessage 桥、窗口按钮
│  ├─ LocalServer.cs          内置本地服务：静态(内嵌资源) + /__proxy 转发 + /__store 存档 + /__oauth 回调暂存 + 固定端口
│  └─ 构建说明.md             构建/发布/排障说明（含白屏排查顺序）
├─ android/                   Android 壳（Java 17 + Android SDK 34 + WebView，无第三方 UI 依赖，仅 androidx.core 供 FileProvider）
│  ├─ build.gradle / settings.gradle / gradle.properties / gradlew(.bat) + gradle/wrapper
│  ├─ app/build.gradle        syncWebAssets 任务把 ../../web 同步到 build/generated/webAssets/web → APK assets/web/**
│  │                          排除 tests/、tools/、start-server.bat
│  └─ app/src/main/
│     ├─ AndroidManifest.xml  仅 INTERNET；明文仅放行 127.0.0.1/localhost（network_security_config）
│     ├─ java/com/inkladder/app/
│     │  ├─ MainActivity.java WebView 设置（DOM storage、桌面 UA、多窗口、文件选择、JS 弹窗、外链、下载、返回键）
│     │  ├─ LocalServer.java  127.0.0.1:17890 起：静态(assets/web) + /__proxy + /__store + /__oauth（与 WPF LocalServer.cs 等价）
│     │  └─ NativeBridge.java window.InkLadderNative：系统 TTS(TextToSpeech)/保存到 下载/InkLadder/外链/存档目录/Toast
│     └─ res/                 mipmap 图标（tools/gen-app-icons.mjs 生成）、主题（#2C2C2A）
├─ macos/                     macOS 壳（SwiftPM 可执行目标 + build.sh 手工组装 .app；无 .xcodeproj）
│  ├─ Package.swift           macOS 12+，executableTarget InkLadder
│  ├─ Info.plist / AppIcon.icns / build.sh（swift build → 组装 .app → ad-hoc 签名 → zip）
│  └─ Sources/InkLadder/
│     ├─ main.swift           NSApplication + SIGPIPE 忽略
│     ├─ AppDelegate.swift    WKWebView、窗口、菜单（编辑/显示/窗口）、外链/弹窗/文件选择/下载代理
│     ├─ LocalServer.swift    POSIX socket 最小 HTTP 服务：静态(Resources/web) + /__proxy(URLSession) + /__store + /__oauth
│     └─ NativeBridge.swift   WKScriptMessageHandler inkNative：AVSpeechSynthesizer TTS、保存到 ~/Downloads、WKDownloadDelegate
├─ tools/
│  ├─ server-smoke/           LocalServer 的无 GUI 冒烟测试宿主（复用同一份 LocalServer.cs）
│  ├─ gen-app-icons.mjs       生成 Android mipmap 图标与 macos/AppIcon.icns（复用 plugin/tools/icon-art.mjs 几何）
│  └─ store-test/             （临时）存档测试目录，测试结束自动清理
├─ .github/workflows/build-apps.yml  CI：ubuntu 构建 Android debug APK；macos-latest 跑 UNIVERSAL=1 bash macos/build.sh；上传产物
├─ plugin/                    浏览器扩展「InkLadder Video」（Chrome/Edge/Firefox，MV3；详见其 README）
│  ├─ manifest.json           Chrome/Edge 清单（service_worker）
│  ├─ manifest.firefox.json   Firefox 清单（event page）
│  ├─ build.mjs               打包 → dist/<目标>/ + zip（自带零依赖 ZIP 写入器）
│  ├─ STORE.md                商店上架资料（文案/权限理由/隐私政策模板/截图清单/审核备注）
│  ├─ store/                  商店素材：logo-300 · promo-440x280 · marquee-1400x560 + preview.html（不进 zip）
│  ├─ gen-icons.mjs           （在 tools/ 内）生成 icons/*.png
│  ├─ data/freq-bands.json    高频词表 8107 词（双语料交集清洗，随仓库分发）
│  ├─ src/shared/             纯逻辑：text(分词/词形/等级) · freq(词频分层) · analyze · subs(字幕 json3/srv3) ·
│  │                          vocab-source(本地服务/文件) · vocab-sync(三端合并回写·纯函数) · store ·
│  │                          idb(IndexedDB 句柄持久化) · fsh(File System Access 封装) ·
│  │                          fssync(直连/离屏目录读写客户端) · api(浏览器垫片)
│  ├─ src/background/sw.js    编排：取播放器数据 → 抓字幕 → 分析 → 缓存 + 角标 + 词库回写
│  ├─ src/content/content.js  页面悬浮徽标 + 面板（Shadow DOM 隔离；可拖动、位置记忆）
│  ├─ src/offscreen/          离屏文档（`ir:fs` 中转，绕开 Service Worker 无 DOM 的限制）
│  ├─ src/popup · src/options 弹出面板 / 设置页（含「绑定存档目录」交互）
│  ├─ tests/                  test-core（307）· test-integration（358）· e2e-browser（215，真机 CDP）
│  └─ tools/                  make-freq · calibrate · gen-icons · gen-store · check-syntax
├─ Docs/                      文档与宣传资料
│  ├─ privacy.html            浏览器商店隐私政策页
│  ├─ screenshots/            README / 商店宣传图与真实界面截图
│  └─ 社交/                   三平台文案、封面配图、截图、视频与质检记录
├─ Release/                   本地发布包（不入库；仅 README.md 入库，按中文子目录分类，新版覆盖旧版）
│  ├─ web版/                  InkLadder-Web-v<版本>.zip
│  ├─ pc版/                   InkLadder-PC-v<版本>-win-x64.exe（单文件自包含）
│  ├─ 安卓版/                 InkLadder-Android-v<版本>-debug.apk
│  ├─ mac版本/                InkLadder-macOS-v<版本>.zip
│  └─ 插件版/                 InkLadder-Plugin-Chrome-Edge-v<插件版本>.zip · InkLadder-Plugin-Firefox-v<插件版本>.zip
├─ THEMES.md                  主题规范与维护契约
├─ HANDOVER.md                本文件
├─ README.md / README.en.md   中英文说明
└─ (工作区根目录可能放真实电子书样本，已在 .gitignore 中排除)
```

---

## 2. 运行时架构

### Web 版
```
浏览器 ── HTTP ──> tools/serve.py（静态 + /__proxy + /__store）
   │                        │
   ├─ IndexedDB（词库/书籍/词典分片缓存）
   ├─ localStorage（设置 settings）
   └─ 磁盘存档 <我的文档>\InkLadder（经 /__store）
浏览器 fetch ──> /__proxy?url=<翻译接口>  ──> 上游（有道/腾讯/…）   ← 绕开 CORS
```
直接双击 `index.html`（`file://`）也能用：词典走 `<script>` 分片、翻译走直连（会受 CORS 限制）、
无 `/__store`（自动退回浏览器存储）——**功能自动降级，不报错**。

### 桌面版
```
InkLadder.exe
 ├─ 启动 LocalServer（127.0.0.1，优选端口 17890，占用则顺延）
 ├─ WebView2 显式初始化（CoreWebView2Environment.CreateAsync + EnsureCoreWebView2Async）
 └─ 导航 http://127.0.0.1:17890/index.html
        └─ 前端资源由 LocalServer 从「内嵌资源」读出（磁盘目录仅开发覆盖 INKLADDER_WEB_DIR）
```
桌面版因此与网页版**共用同一套前端**，同时桌面独享：本地转发（无需 Python）、磁盘存档、系统代理跟随。

任务栏/资源管理器图标走 `Assets/InkLadder.ico`（`ApplicationIcon` + `MainWindow.Icon` 双挂），由
`wpf/tools/gen-ico.mjs` 生成（BMP 16/24/32/48/64 + PNG 128/256，共 7 尺寸），并输出 `InkLadder-preview.png` 供肉眼核对。

### Android 版（`android/`）
```
InkLadder APK
 ├─ MainActivity.onCreate：NativeBridge(TextToSpeech) → LocalServer(127.0.0.1, 17890 起) → WebView
 ├─ WebView 加载 http://127.0.0.1:17890/index.html（origin 稳定 → IndexedDB/localStorage 保留）
 │    └─ 静态资源 = APK assets/web/**（Gradle syncWebAssets 从 ../../web 同步）；/__proxy + /__store 同 WPF 语义
 └─ JS ↔ 原生（web/js/native-shell.js 检测 window.InkLadderNative）：
      ttsVoices/ttsSpeak/ttsCancel/ttsPause/ttsResume  → TextToSpeech（pause=stop+resume 整句重读）
      saveFile(name,mime,b64) → Android 10+ MediaStore「下载/InkLadder」，更早写应用外部下载目录
      openExternal / openStoreFolder(FileProvider 失败则复制路径+Toast) / toast
      __inkNativeBack() ← onBackPressed：弹窗→词卡→词典→目录→字体→阅读器→阅读标签
```
注意：系统返回键在 `onBackPressed` 里 `evaluateJavascript` 询问 `__inkNativeBack()`，返回非 true 才 `finish()`。
文件选择走 `WebChromeClient.onShowFileChooser`（ACTION_GET_CONTENT，多选）；`window.open` 走 `onCreateWindow` 临时 WebView → 外链。

### macOS 版（`macos/`）
```
InkLadder.app（SwiftPM 二进制 + Info.plist + AppIcon.icns + Resources/web）
 ├─ main.swift → AppDelegate：NSApp(.darkAqua) → 建菜单 → LocalServer(POSIX socket, 127.0.0.1:17890 起)
 ├─ WKWebView(config: 持久 default data store；文档开始注入 window.InkLadderNative / __inkNativeVoices)
 │    └─ 静态资源 = Bundle Resources/web（build.sh rsync ../web，排除 tests/tools）；/__proxy(URLSession, x-ink-proxy 代理字典)
 │         + /__store（默认 ~/Documents/InkLadder，迁移旧 InkRead）
 └─ WKScriptMessageHandler "inkNative"：ttsSpeak/… → AVSpeechSynthesizer；saveFile → ~/Downloads；
      openExternal / openStoreFolder → NSWorkspace；回调 window.__inkNativeTTSOnEvent / __inkNativeSaveDone
    WKUIDelegate：JS alert/confirm/prompt、NSOpenPanel 文件选择、window.open 外链；
    WKNavigationDelegate：外链拦截、shouldPerformDownload/WKDownloadDelegate → ~/Downloads
```
菜单必须带「编辑」菜单（剪切/拷贝/粘贴/全选），否则 WKWebView 里 ⌘C/⌘V 不生效。

---

## 3. 数据模型

### IndexedDB（库名 `inkread`，版本 2）
| ObjectStore | keyPath | 记录字段 |
|---|---|---|
| `vocab` | `word` | `{word, display, meaning, status:'unknown'\|'learning'\|'known', source, addedAt, updatedAt}` |
| `books` | `id` | `{id, title, author, description, cover, fmt, text?, blocks:[{t:'p'\|'h'\|'img',text?,src?}], toc, wordCount, addedAt, progress:0..1, grpId?, readState?, readSeconds?, lastOpenedAt?, finishedAt?, bookmarks?:[{bi,title,snippet,createdAt}]}` |
| `dict` | `letter` | 词典分片缓存 |

### localStorage `ir.settings`
```
{ theme, colors|null, tts:{voiceURI,rate,autoSpeak},
  api:{ engine:'auto'|引擎名,
        youdao:{key,apiKeys,secret}, baidu:{appid,secretKey,apiKey},
        tencent:{secretId,secretKey,region}, aliyun:{accessKeyId,accessKeySecret,region},
        huawei:{ak,sk,projectId,region}, volcano:{accessKey,secretKey,region},
        proxy:{on,url} },
  reader:{fontSize,lineHeight,fontFamily,autoTranslate, keys:{prevPage:'ArrowLeft',nextPage:'ArrowRight'}},
  shelf:{groups:[{id,name,createdAt}]}, storageDir, tocPinned,
  ai:{ models:[{id,name,provider,protocol,baseUrl,apiKey,model,contextWindow,strategy}], activeId } }
```
> 加载时 `IR.settings.load()` 对 `api.*` **逐家深合并**、对 `reader.keys` 用默认补齐（老配置升级不炸）；`ai` 缺省为 `{models:[],activeId:''}`。
> 品牌/数据目录迁移：`%LOCALAPPDATA%\InkRead` → `%LOCALAPPDATA%\InkLadder`（`MainWindow.GetUserDataFolder()`），
> `Documents\InkRead` → `Documents\InkLadder`（`LocalServer.DefaultStoreRoot()` / `serve.py default_store_root()`），仅旧目录存在且新目录不存在时移动，失败回退旧目录。
> 底层兼容标识保持不变：IndexedDB 名 `inkread`、localStorage `ir.settings`、导出 JSON `app:'inkread'`、`data-inkread-blocked`。

### 磁盘存档（默认 `我的文档\InkLadder`）
`settings.json`（＝配置文件格式）、`vocab.csv`（UTF-8 BOM 表格）、`vocab.json`、`books/<id>.json`、`logs/import-error-*.txt`。

---

## 4. 关键机制与不变量（改代码前必读）

1. **本地转发 `/__proxy?url=<encoded>`（GET/POST/PUT/DELETE/HEAD/OPTIONS/MKCOL）**
   - **不限制域名**（2026-12 用户要求，常用中转站）：`LocalServer.cs`、`serve.py`、`desktop-bridge.js`
     均不再维护域名白名单，也不再读取 `proxy-allow.txt`；只校验 `http/https` 绝对地址（`file:` 等拒绝）。
     桌面版桥接改为拦截**任意跨域 http/https** `fetch`（同源请求仍走原始 fetch）；`/__proxy` 同时给云同步（WebDAV）使用，
     WPF/macOS 的 CORS 允许 `GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS/MKCOL`，Android 无系统代理时用 `rawProxyRequest` 原生 Socket 支持 `MKCOL`（系统代理下回 501，前端跳过建目录直接尝试 PUT）。
   - 前端出口统一在 `translate.js → apiFetch()`：探测 `/__proxy?ping=1` 成功就走转发，否则直连。
   - 新增翻译引擎时三件事一起改：`settings.js` 卡片与 `filled`、`translate.js` 实现、`_engines`/auto 链（无需改转发白名单）。
2. **翻译引擎选型约定**：优先「只要一个 API Key」的服务（阿里百炼、火山方舟、DeepL、微软、LibreTranslate）；
   不要引入需要 AccessKey/Secret 对或 AK/SK+项目 ID 的接口（已按要求移除百度、华为）——
   **例外**：阿里云机器翻译（alimt，RPC V1/HMAC-SHA1）与火山机器翻译（volmt，火山 V4/HMAC-SHA256）
   是用户 2026-09-30 明确要求加的。
   卡片文案不要写"免费额度"（会过期失真）；被移除的引擎（华为/百度）的介绍文案要一并清干净。
   火山方舟：翻译模型 doubao-seed-translation-* 只支持 `/api/v3/responses`（translation_options 必填、
   source 不支持 auto，固定 en→zh）；其他模型/接入点走 chat/completions。Key 形如 ark-<uuid>-尾缀。
   设置页卡片交互（2026-09-30 用户要求）：徽标三态（未配置灰 / 已配置灰 / 测试通过绿 / 测试未通过红，
   状态存在 `s.api.<name>._testOk`，保存配置时失效）；已配置卡片自动展开但用户手动收起过
   （`_collapsed`）就不再自动展开；密码框有「显示/隐藏」切换（`.pw-box` + `data-pw-eye`）。
2. **磁盘存档 `GET/POST /__store/{ping,read,write,delete,list,open}`**
   - `root` 参数为空 → 默认「我的文档\InkLadder」；相对路径禁止 `..`、盘符。
   - 前端 `filestore.js` 通过**挂钩**实现自动存档：包装 `IR.settings.save`、`IR.vocab.mark/removeWord/bulkMark/bulkRemove`、
     `IR.bookStore.put` 与 `IR.bookStore.remove`（删除书时同步删 `books/<id>.json`，否则重启 `restore` 会把书读回来）。
     新增写库入口时务必也走这几个函数，否则不会被存档。
3. **WebView2 必须显式初始化**——`CreationProperties` 的隐式初始化在部分运行时（Edge 154 + SDK 1.0.2792.45）
   不会触发，表现为「白窗、无报错」。桌面壳一律用 `EnsureCoreWebView2Async` 并记录异常。
4. **桌面端口固定（17890）**——源（origin）稳定，localStorage / IndexedDB 才能跨重启保留。
5. **写入节流**：书籍对象很大（含正文），滚动/翻页时**只在内存更新进度**，`_saveProgressSoon()` 每 3 秒落库一次；
   阅读时长由 `_flushRead()` 每分钟落库，回到书架 / 页面隐藏 / 关闭时补落。新增高频写库逻辑必须同样节流。
6. **文本渲染统一用 `IR.escLines()`**——词典数据里存的是**字面量 `\r\n`**（不是真换行），
   直接 `esc()` 会显示成裸 `\n`（历史 bug）。
7. **书架两套布局**：`shelfFilter === 'all'` → 分组框（`_groupFrameHtml`，框内横排紧凑卡）；
   否则 → 网格（`_cardHtml(b,'full')`）。**卡片信息行高度固定**（书名 2.8em/作者 1.35em/meta 1.5em + 进度条 `margin-top:auto`），
   这样书名长短不同也不会错行——改卡片结构时务必保持固定高度。
8. **书籍难度统计**：`computeBookStats()` 按「已学=已知 / 在学=半知 / 词库外=生词」口径统计**词次**，
   `levelOf(coverage)` 给出 4 档（≥98% 轻松 / 95–98% i+1 理想 / 90–95% 教学挑战 / <90% 挫败）；
   结果缓存在 `book.stats`（含 `topUnknown` 高频生词），点「重新统计」重算。词汇口径依赖 `IR.vocab.statusMap`。
9. **分组带图标**：`shelf.groups = [{id,name,icon,createdAt}]`；`GROUP_ICONS` 为可选图标集（首项为空串＝无图标）；
   新建/编辑统一走 `openGroupDialog()`（不要再用 `prompt()`）。
10. **书架三级视图**（都在 `initShelf`）：分组条 chips（`shelfFilter`）→ `'all'` 渲染分组框（`_groupFrameHtml`）
    → 其他值渲染**封面宫格**（`_coverGridHtml`，`.sg-cell`）。事件全部走**委托**（`listEl.onclick`），
    识别 `[data-detail]` / `[data-goto]` / `[data-folder-menu]` / `.book-card|.sg-cell`。
11. **找书**：`FIND_SOURCES` 内置公版/信息站点，`openFindBook()` 用 `window.open` 打开站点自身搜索页
    （桌面壳的 `NewWindowRequested` 会转交系统浏览器）；自定义 URL 模板存 `settings.finder.custom`，`{q}` 为占位。
    **不应把影子图书馆（盗版）站内置成默认源**；自定义模板已足以让用户自行配置。
12. **UI 细节约定**：接口卡网格用 `align-items:start`（否则展开一张会拉伸同排）；弹窗内容统一走 `.modal`；
    阅读状态用 `.seg` 分段控件；滚动条已全局细圆角化（`*::-webkit-scrollbar`）。
13. **样式全部走 CSS 变量**（`--text/--bg-panel/--accent/--success/--danger` 等），不要写死颜色，
   否则主题切换会破。
14. **大模型层 `web/js/ai.js`（`IR.ai`）**：
    - 预设：`PROVIDERS`（openai/deepseek/aliyun/volcano/moonshot/zhipu/siliconflow/openrouter/anthropic/gemini/ollama/lmstudio/custom）、
      `PROTOCOLS`（openai=`chat/completions`、anthropic=`messages`、gemini=`generateContent`）、`CONTEXT_PRESETS`（8K–1M）、
      `STRATEGIES`（engaging 默认 / graded / literary / concise / balanced，均带 `name/desc/prompt`）。
    - **创作策略多选 + 可编辑**：模型记录同时保存 `strategy`（首项，兼容旧数据）与 `strategies`（数组）；
      `strategies()` 合并内置预设、`settings.ai.strategyEdits`（编辑覆盖）与 `settings.ai.customStrategies`（自定义）；
      `saveStrategy/resetStrategy/addStrategy/removeStrategy` 维护并保存；`strategyIds(input)` 统一解析旧字符串/新数组/模型对象；
      `strategyPrompt(input)` 支持多条编号拼接；`_translationSystem(input)` 融合多条策略语气。
      设置弹窗用 `.strat-chip` 多选 + `[data-ai-strategy-manage]` 展开 `[data-ai-strategy-panel]` 查看/编辑/新建/删除/恢复默认。
    - `listModels()` 支持三协议（OpenAI `/models`、Anthropic `x-api-key`+`anthropic-version`、Gemini `?key=` 过滤 generateContent）；
      `chat()` 统一三协议请求与错误提示，403 提示检查 API Key/Base URL/中转站权限（不再提 `proxy-allow.txt`）。请求走 `apiFetch`（`opts.signal` 已透传）。
    - AI 翻译：阅读器每段 `.para-tr`（译）与 `.para-tr.para-ai`（AI，同 min-width）并列，独立缓存 `_paraAiTrans`；`toggleParaTrans(..., 'ai')`。
    - AI 找书：`openFindBook()` 双标签（站点搜索 / ✨ AI 找书）；`vocabProfile()` 生成词库画像 → `recommendBooks()` 解析 JSON → `lookupBook()`（Gutendex + Open Library 核验）→ `importGutenberg()` 抓 Gutenberg 正文去头尾、建 blocks/toc/封面、存 `IR.bookStore`。**不需要 MCP**，公版检索与提示词全部内置。
    - AI 生成书：`#btnAiBook` 紧邻「导入电子书」左侧；`generateBook()` 先生成大纲 JSON，再按上下文承接逐章生成，带进度/取消，产出 `{title,author,blocks,toc,cover,wordCount,aiMeta}` 并入库。章节数 0=自动（约每 700 词一章），字数与难度（自动匹配词库 i+1）可调。
    - 模型配置存在 `settings.ai`，随设置存档导出/恢复；API Key 默认只在本机，开启云同步且勾选「同步 API Key」时随 `settings.json` 上传到用户自己的网盘。`settings.ai.sentenceSkill` 保存用户自定义的长难句拆解 Skill（空=内置默认），`_mergeAi()` 在任意一端为空时用另一端非空内容补齐。
    - 本地转发不限制模型域名，自定义中转站 / 自建服务直接可用，无需同步任何白名单。
15. **快捷键与翻页 UI（2026-12 用户要求）**：
    - 可改键定义在 `util.js` 的 `IR.KEY_ACTIONS`（目前 `prevPage` / `nextPage`，默认 `ArrowLeft` / `ArrowRight`）+ `IR.keys`（`normalize/defaults/config/label/actionFor/isTyping`），持久化在 `settings.reader.keys`。
    - 设置 → 快捷键：点击 `[data-key-bind]` 进入捕获，document 捕获阶段 keydown 录入（Esc 取消、忽略纯修饰键、冲突自动互换），`[data-keys-reset]` 恢复默认。
    - 阅读模式左右翻页箭头按钮（原 `#pageNav` / `#btnPrevPage` / `#btnNextPage`）已取消，改用快捷键、触屏左右滑动或鼠标滚轮 / 触控板滑动翻页；`_applyMode()` 只在 `!readingView.hidden && mode==='page'` 时显示 `#pageIndicator`，避免「词库 → 阅读」把页码浮到书架上。
    - 阅读器全局 keydown 只在 `readingView` 可见、非输入框、`#modalMask` 关闭时响应。
16. **EPUB 图片导入（`importers.js`）**：
    - 路径统一走 `normZipPath/dirOfZipPath/cleanZipHref` 折叠 `.` / `..`；`resolveImageEntry()` 依次尝试章节目录、OPF 目录、ZIP 根目录与同名兜底；8MB 上限，MIME 用 `sniffMime` 并以 `mimeFromName` 兜底，转 `data:` URL。
    - `htmlToBlocks` 同时支持 `<img>`（`src/data-src/xlink:href/href/recindex`）、`<a>` 等行内标签内的图片递归，以及 `<svg><image xlink:href|href>`；Node 正则降级分支同步支持。
    - 图片块 `{t:'img',src,data,alt}` 不挂 `.para-tr`（不翻译、不着色）；`reader.js` 以 `loading:'eager'` 渲染并在 `load` 后 debounce 重分页；旧版本导入的书籍 blocks 里没有图片数据，必须重新导入原 EPUB。
17. **阅读器性能 / 书架排序与词汇悬浮组件（2026-12 用户要求）**：
    - `_appendBlocks()` 在真浏览器走 innerHTML 快速路径（`_tokensHtml` / `_wordHtml`），假 DOM 测试环境保留原逐节点路径；
      `IR._lemmaCache` 缓存词形还原结果，`reader._wsCache` 缓存词状态（`openBook` / `_restyleWord` 时清理）。
    - 翻页模式首屏只渲染到上次位置（至少 60 blocks）；`_toPageMode()` 不再强制排完整本；
      `_schedulePageRest()` 用 `setTimeout` 分片（每片 ≤10ms）调用 `_extendPagesChunk()`，借助 `.page-measure` 量高新块，
      放得下就接在最后一页、放不下开新 `.reader-page`；`_stopPageRest()` 在 `openBook` / `showShelf` / 离开阅读标签 / 滚动模式停止，
      切回阅读标签且未排完时重新调度；`_updatePageUI()` 未排完显示 `1 / 12+`；`jumpToBlock()` 在翻页模式下先补排到目标 bi。
    - 分组内排序：`sortByReading(books)` 按 `lastOpenedAt` 降序、再按 `addedAt` 降序；`openBook()` 写 `book.lastOpenedAt = Date.now()`，
      点开过的书回到分组即排第一（`initShelf` 的 folder 预览与分组视图都使用它）。
    - 全局 fixed 控件显隐：`_applyTocLayout()` / `_applyMode()` 必须同时判断 `!IR.$('#readingView').hidden`，
      避免点「词库 → 阅读」时目录按钮 / 页码浮到书架。
    - 书架右下角 `#vocabHud`：#vocabHudBtn 展示 Lv 与词汇量，点开 #vocabHudPop 显示评级（`VOCAB_LEVELS` 8 档，词汇量=已学+在学）、
      距下一等级差额与进度条、最近 7 天阅读记录。`_flushRead()` 按实际秒数写 `settings.reader.readLog`（保留 60 天），
      `recentReading(7)` **只读真实每日日志**（旧数据没有日志就显示未读，绝不用书籍累计 `readSeconds` 回填当天）；
      计时只在「阅读页可见 + 阅读标签激活 + 页面在前台」时累计，切到词库/设置、切后台、回书架都会结算并停表，回来再恢复；
      `_flushRead()` 用毫秒余数累计避免每分钟取整误差；监听 `ir:vocabchange` 刷新。悬浮组件行用三列对齐（日期/周几・进度条・紧凑时长）。

18. **云同步与备份（`web/js/cloud.js`，v0.8.0，2026-12 扩展）**：
    - 配置 localStorage `ir.cloud.cfg`：`{provider,url,dir,user,pass,auto,syncKeys}`；状态 `ir.cloud.state.v1`；OAuth token `ir.cloud.oauth.v1`（按 provider 分键 `{accessToken,refreshToken,expiresAt,email,account,clientId}`，不保存 clientSecret）；网页授权 pending `ir.cloud.oauth.pending`。网盘密码 / OAuth token 只存本机，不进 `settings.json`，也不随设置同步。
    - 服务商 `PROVIDERS` 共 8 个：`gdrive`（Google Drive，OAuth，Drive API `spaces=appDataFolder`）、`onedrive`（Microsoft Graph `special/approot`）、`nutstore`（坚果云，默认 `https://dav.jianguoyun.com/dav/`）、`pan123`（123云盘，地址占位 `https://webdav-你的UID.pd1.123pan.cn/webdav`）、`tianyi`（天翼云盘，`https://dav.cloud.189.cn/`）、`infinicloud`、`koofr`、`custom`；默认 `dir=InkLadder`、`auto=true`、`syncKeys=true`。
    - 云端扁平文件（OAuth 与 WebDAV 共用同一套同步算法）：`manifest.json`（版本索引 `{app:'inkladder-cloud',version:1,settings,vocab,tombstones,books:{id:{deletedAt,metaUpdatedAt,contentUpdatedAt,contentHash}}}`）、`settings.json`、`vocab.json`、`vocab-tombstones.json`、`book-<id>.json`（`{app,kind:'book-content',version,id,updatedAt,content}`，content 不含 meta 字段）、`meta-<id>.json`（`{app,kind:'book-meta',version,id,updatedAt,meta}`）。WebDAV 只用 `GET/PUT/DELETE/MKCOL`（HEAD 仅测试连接用）；Google Drive 用 files list / media GET / multipart upload / PATCH / DELETE；OneDrive 用 `.../approot:/<name>:/content` PUT/GET 与 DELETE。
    - **Google Drive / OneDrive OAuth 2.0 + PKCE（S256）**：`startOAuth(id)` 生成 verifier/challenge/state 并存 pending + `window.open`/`IR.shell.openExternal` 打开系统浏览器；授权后浏览器跳到 `oauth-callback.html`（`location.origin + 目录`），该页解析 `state/code/error` 后 POST 到同源 `/__oauth`；客户端轮询 `GET /__oauth?state=` 取回结果，`_exchangeOAuthCode()` 用 `application/x-www-form-urlencoded` 直接到 Google / Microsoft token 端点换 token（带 `code_verifier`，不发送 `client_secret`），再拉 userinfo 得到 email/账号 id 去重。`bindOAuth()` / `disconnectOAuth()` 管理绑定；`_oauthToken()` 过期前或遇到 401 时用 refresh_token 自动刷新并重试一次。Google scope `openid email https://www.googleapis.com/auth/drive.appdata`；OneDrive scope `Files.ReadWrite.AppFolder offline_access openid profile`。**Google Drive 与 OneDrive 均只使用内置公开客户端 `BUILTIN_OAUTH_CLIENT_IDS`（Google `ink` 桌面客户端 `119384096865-59un5tc2pdnrm1cp3qsd1s05amn16rro.apps.googleusercontent.com`；OneDrive 公共客户端 `9eebbb83-0d27-404d-9d30-3e4b670c1095`）**：都是公开 Client ID + PKCE 公共客户端，不内置也不保存任何 `client_secret`；`_clientIdOf()` 固定返回内置 ID，`_clientSecretOf()` 恒为空；设置页两张 OAuth 卡片只保留「网页登录并绑定 / 断开绑定」，**不再提供高级设置、自定义 Client ID / Secret 输入**；旧版本 cfg 中的 `oauthClientIds` / `oauthClientSecrets` 与 token 中的 `clientSecret` 在读取/保存时直接清除。**开源注意：仓库里只允许出现这两个公开 Client ID，禁止提交任何 Client Secret、API Key、OAuth token、WebDAV 应用密码、本机存档目录或带这些信息的截图/备份文件。** token 失败时对 Google / Microsoft 常见错误（客户端类型、回调未登记）补充中文提示。OneDrive 使用 `/consumers` 端点（内置 Azure 应用的受支持帐户类型为「个人 Microsoft 帐户」；scope `Files.ReadWrite.AppFolder offline_access openid profile`，数据存 `special/approot`）；`oauthRedirectUri(providerId)` 对 OneDrive 把 `http://127.0.0.1:<port>` 映射为 `http://localhost:<port>/oauth-callback.html`（Azure 门户 UI 不接受 `http://127.0.0.1` 的 HTTP loopback 回调，只接受 localhost；Google 仍用 127.0.0.1）；Google Drive 上传不使用 PATCH（Android HttpURLConnection 不支持、部分代理也不放行）：始终 multipart POST 新建文件，成功后 DELETE 旧文件；`_gdList` 请求 `createdTime` 并在同名文件里取最新，即使旧文件删除失败也不会读到旧版本。
    - **四端 `/__oauth` 暂存端点**：`web/tools/serve.py`（`oauth_results`+锁，`do_OPTIONS/GET/POST` 路由）、`wpf/LocalServer.cs`（`OAuthResults` ConcurrentDictionary）、`android/.../LocalServer.java`（`OAUTH_RESULTS` ConcurrentHashMap）、`macos/.../LocalServer.swift`（`oauthResults` + NSLock）；POST JSON `{state,code?,error?}` 存原文（缺 state 400，最多保留 32 条），GET `?state=` 返回原文或 `{"pending":true,"state":...}`，均带 CORS 头。
    - **持久化顺序**：每成功上传设置/词库/书/进度后立即 `_flushManifest(manifest, ctx)`（先写 `manifest.json` 再提交本机同步基线 `state.settings.syncedAt` / `state.vocab.syncedAt` / `state.books[id]` 等）；manifest 失败则基线不提交，下次重试会重新上传。
    - **设置同步**：按时间戳比较，较新一方胜出；但以下字段始终做字段级/并集合并，不让较新一方的空值覆盖已有配置：`readLog` 按天合并（取较大时长 + 书并集）；`shelf.groups` 按分组 id 合并（带 `updatedAt`，删除写 `shelf.groupTombs` 墓碑防止旧设备复活）；`api` 每个翻译服务商逐字段合并（优先侧空白时用另一侧非空 Key/密钥补齐）；`ai.models` 按模型 id 合并并保留两端独有模型（远端空 `apiKey` 不覆盖本机 Key，按可用模型重选 `activeId`），`customStrategies` / `strategyEdits` 按 id/key 合并；`reader.keys` 取并集。合并结果若本机有云端缺少的字段（或远端 Key/模型被清空），同步流程自动补传云端；`!syncKeys` 时上传前剔除翻译密钥与 `ai.models[].apiKey`，拉取时保留本机对应密钥；`storageDir` 永不同步。`reader.initShelf()` 对 `grpId` 指向不存在分组（分组尚未同步/已删除）的书在展示层按未分组显示（不改写 `grpId`，分组稍后同步到会自动归位），确保云端书不会因分组缺失从书架消失。
    - **词库损坏自愈**：`_syncVocab` 用 `_parseVocabPayload` 兼容 BOM 与 `{entries:[...]}` / `{vocab:[...]}` 包装；若云端 `vocab.json` 不是有效数组，先 350ms 后重试一次（防上传中读到半截）；确认损坏时：本机词库非空 → 坏文件原样备份为云端 `vocab.corrupt-backup.json`，以本机词库（合并已有墓碑）重建并强制上传 `vocab.json` + 刷新 manifest，`summary.warnings` 带修复说明（手动/自动同步 toast 与状态行都会显示），不覆盖本机词条也不阻塞后续书本同步；本机词库为空 → 保持 `BADJSON` 报错，不用空词库覆盖云端。
    - **词库同步**：复用 `filestore._mergeLists` 与墓碑；网页端 `filestore.init()` 包装 `IR.vocab.removeWord/bulkRemove` 追加 `vocab-tombstones.json`（`_appendVocabTombstones`）；`_syncVocab` 开始前先 flush 并等待 `filestore._timers.vocab` 防抖写盘；若本地 `localDirty` 但内容/墓碑已与 manifest 对齐，强制刷新 manifest 版本以修正上次 manifest 失败。
    - **书本同步**：本地删书墓碑 → flush manifest → `DELETE book-<id>.json` 与 `meta-<id>.json`；`_putLocalBook`/`_removeLocalBook` 期间置 `_applying=true` 防止 `bookStore` 挂钩误标脏；正文按 `contentHash` 判断是否上传，进度/状态/分组/统计等 `META_FIELDS=['progress','bi','readState','finishedAt','lastOpenedAt','readSeconds','grpId','mode','stats','bookmarks']` 只写 `meta-<id>.json`；拉取后调用 `IR.reader.initShelf()` 刷新书架。
    - 自动同步：`IR.cloud.init()` 在 `app.js` 挂载后调用；节流最快 45s，阅读进度 `noteChange` 延迟 18s，每 5 分钟轮询，`visibilitychange`（距上次 ≥60s）与 `online` 触发。请求优先走 `/__proxy?url=`（探测 `?ping=1` 返回 `{inkproxy:1}`），Node 测试或 `file://` 直连。
    - 设置页 UI（v0.8.0）：`cloud.js` 加载时包装 `IR.settingsPage.mount`，mount 时把 `[data-cloud-card]` 插到 `.settings-section[data-sec="storage"]` 的 `<h3>` 之后（分区最上）；`.cloud-head` 顺序为 `[data-cloud-badge]` 状态徽标在左（未配置/已配置/同步中）、`<a data-cloud-title>` 标题可点击跳对应服务商官网；下方选择服务商（`<optgroup>` 分组 OAuth / WebDAV）→ 服务商字段（WebDAV 地址目录账号密码，或 OAuth 登录状态/「网页登录并绑定」/「断开绑定」，仅用内置公开客户端、无高级设置）→ 自动同步 / 同步 API Key 开关 → 测试连接 / 立即同步 → 状态行。样式在 `web/css/cloud.css`（紧凑网格，980px/560px 断点）。
    - **全量备份 v3（`web/js/vocab.js`）**：`IR.exportBackup` 导出 `{app:'inkread',version:3,kind:'full',exportedAt,settings,vocab,vocabTombstones,books,cloud:{cfg,oauth}}`（所有数据深拷贝快照，含书籍正文/图片/进度/分组/统计、词库、设置、API Key、AI 配置、云同步配置与 OAuth token），文件名 `inkladder-backup-YYYY-MM-DD.json`；`IR._saveBackupJson` 通过 `IR.filestore.writeBackup(filename,text)`（`writeTo('backups/'+filename,text)`，本地 `/__store/write` 返回完整落盘路径 `file`）**优先存入存档目录 `backups/` 子目录**（与 settings.json / books / vocab 同目录），仅 `file://` 或本地存档服务不可用时才回退原生另存/浏览器下载，存档目录存在但写入失败则直接报错不静默落到 Downloads；toast 显示实际路径（`exportConfig` 同样走此通道存到 `backups/inkladder-config-*.json`）。`IR.importBackup` 支持 File/文本：确认后整库覆盖书籍（`bookStore.clear`+`bulkPut`，并清空磁盘 `books/` 旧文件避免重启旧书复活）、覆盖词库（`vocabStore.clear`+`bulkPut`+`reload`）、恢复设置（`mergeSettings` 但保留本机 `storageDir`）、`IR.cloud.importData` 还原 cfg/OAuth token（导入后无需重新登录），重建磁盘 `settings.json`/词库/墓碑，最后 `IR.reloadAfterRestore()`；兼容旧 v2 全量备份与 config 备份。`IR.cloud.exportData/importData` 负责云同步配置快照。
    - 设置页「云同步与备份」（`settings.js` `data-sec="storage"`）：唯一大类，云同步卡片置顶；备份区只保留「导出备份 / 导入备份」两个按钮（`[data-act=export]`/`[data-act=import-bk]` + 隐藏 `[data-bk-file]`）；存档目录放进 `<details class="store-details" data-store-details>` 默认折叠，仅目录输入 `[data-store-dir]`（change 失焦自动保存）+ 状态 `[data-store-status]` + 说明，不再有单独的保存/打开/并入/还原按钮；旧 `data-sec="data"` 分区已删除。
19. **阅读器体验增强（2026-12 用户要求）**：
    - **切字体/字号/行距保持当前页**：`bindTypographyControls(root)` 给任意一组 `[data-ff]/[data-fs]/[data-lh]` 挂事件（阅读页 `#fontPanel` 与设置 → 主题的「阅读字体与排版」各绑一次），改动后 `IR.settings.save()` + `_applyFont()` + `syncTypographyUI()` 双向回填所有控件，再调 `_afterTypographyChange(scrollAnchorBi)`（`_isReaderVisible()` 为假时直接跳过，避免在设置页改字体扰动阅读页滚动）：翻页模式用当前页首个 `[data-bi]` 作锚点走 `_toPageMode(anchorBi)` 重排，滚动模式用 `_topBi()` 记录并滚回同一段；`_repaginate()` 复用锚点逻辑。`_toPageMode()` 在建页并确定 `pageIndex` 后必须同步 `pageEls.forEach(pg => pg.hidden = i !== pageIndex)`（并调用 `_updatePageUI()`/`_updateTocActive()`），否则图片加载/重排后 pageIndex 与页码正确但可见页会停在第 1 页（重开书看似永远第 1 页、左右翻页却基于原页）。
    - **底部页码跳页**：`#pageIndicator` 是按钮，点击后 `_startPageJump()` 在原位置换成 `#pageJumpInput`，回车 `jumpToPage(n)`（校验 1..总页数，后台未排完时先 `_extendPagesChunk()` 补页），Esc/失焦退出；`this._pageJumpEditing` 期间 `_updatePageUI()` 不覆盖输入框。
    - **左侧滑出目录（悬浮抽屉，不挤压正文）**：`#tocSide` 改为 `position: fixed; left: 0; top: 0; bottom: 0` 的左侧抽屉（宽 `min(308px, 86vw)`，`transform: translateX(-104%)` 收起，`#readingBody.toc-open` 滑出），不再占据文档流、不触发 `_repaginate()`；`_afterTocResize()` 只刷新页码/高亮/书签按钮。`#tocSide` 带「目录 / 书签 / 划线」三个页签（`tocTab`），`#btnTocClose` 关闭、`#tocFab` 左下角开关（打开时隐藏）。`_renderToc()` 每项含 `.toc-title` 与 `.toc-page`（`p.N`）；`_pageForBi/_refreshTocPageNumbers` 翻页取真实页码缓存、滚动按视口高度估算；`_updateTocActive()` 当前视口/页可见章节优先、否则取 `toc.bi <= _currentPosBi()` 最近章节，加 `.active`+`aria-current="location"` 并自动滚动到可见；`_tocGo()` 跳转后收起抽屉。
    - **翻页模式锁滚**：`_applyMode()` 在阅读中且 `mode==='page'` 时给 `body` 加 `reader-paged`、`#readingBody` 加 `page-mode`；CSS 锁定 `html/body` 纵向滚动，滚轮只在 `#article` 内翻页，`bindPageNav()` 的 window 级 wheel 在正文外直接 `preventDefault()`。
    - **书签**：每本书 `bookmarks=[{bi,title,snippet,createdAt}]` 按 `bi` 升序；阅读页头 `#btnBookmark` 为纯文字按钮（无彩色 emoji，状态「书签 / 已加书签」），调 `toggleBookmark()`（`_visibleBiRange()` 判断当前页/视口已有则移除，否则以 `_currentPosBi()` 为锚点并用 `_bookmarkInfo()` 生成章节标题+摘要），`IR.bookStore.put()` 落库并刷新 `on`/`aria-pressed`；书签页签 `#bookmarkList` 点击 `_tocGo(bi)` 跳转、`.bm-del` 删除（`removeBookmark`）。`cloud.js` 的 `META_FIELDS` 已含 `bookmarks`，随云同步元数据同步；全量备份按整本书 JSON 自然包含。
    - **PC 版禁 Ctrl+滚轮缩放**：WPF `MainWindow.xaml.cs` 在 `EnsureCoreWebView2Async` 后设置 `Settings.IsZoomControlEnabled=false`、`IsPinchZoomEnabled=false`、`ZoomFactor=1.0`；`web/js/desktop-bridge.js` 在检测到 `window.chrome.webview` 时追加 capture 阶段 `wheel` 监听，`e.ctrlKey` 时 `preventDefault()`（`passive:false` 双保险）。纯浏览器/移动端不受影响。
20. **翻页控件与阅读进度修复（2026-12 用户要求）**：
    - 翻页模式取消左右悬浮箭头按钮（`web/index.html` 不再有 `#pageNav` / `#btnPrevPage` / `#btnNextPage`，对应 CSS / JS 引用移除）；翻页保留自定义快捷键、触屏左右滑动，并新增 `#article` 的 `wheel` 监听（鼠标滚轮或触控板横向/纵向滑动，一次手势只翻一页，Ctrl/Meta+滚轮不拦截，译文/翻译面板内不触发）。
    - 进度统一按全书内容块计算：`_progressFromBi(bi) = bi / (blocks.length - 1)`；`_currentProgress()` 翻页模式取当前页最后一个 `[data-bi]`（最后一页且全部分页完成后为 1），滚动模式取 `_topBi()`（懒加载未完成时不会被增加的高度稀释，加载完滚动到底为 1）；`_updateProgress()`、`_showPage()` 落库、滚动监听落库统一调用它，后台增量分页（`_schedulePageRest()`）不再让进度从 40% 跌到 5%。
    - `_restoreScroll()` 老数据只有 `progress` 时按全书块数反推目标 `bi` 再定位；`toggleMode()` 滚动→翻页传 `_topBi()` 锚点，`_toScrollMode()` 按当前页首段 `bi` 滚回对应段落；书架 `_bookProgress(b)` 展示时优先按 `bi` 换算，顺带修正旧版本存错的百分比。
    - **原生返回键**：`native-shell.js` `back()` 先判断 `#readingBody.toc-open` 并点击 `#btnTocClose`。
    - **设置 → GitHub → 检测更新**：优先读 `https://github.com/<repo>/releases.atom`（网页域不占 API 限流；Web/PC 走本地转发，插件版扩展后台直连），解析第一条 `<entry>` 的 `/releases/tag/<tag>` 与链接；Atom 失败/解析不到再兜底走 `api.github.com/repos/<repo>/releases/latest`（未登录 REST API 每小时 60 次，共享出口 IP 容易 403 rate limit，错误会提示「GitHub 接口限流」）。版本比较 `parseVer/cmpVer` 去掉前缀 `v` 并逐段数字比较，兼容 `v0.8.0` / `0.8.0`。
20. **密钥永不入库**：API Key 只出现在 localStorage 与用户自己的 `settings.json`；开启云同步且勾选「同步 API Key」时，它们会随 `settings.json` 上传到用户自己的网盘（关闭该开关后上传前剔除）；OAuth token 与 WebDAV 密码只存 localStorage `ir.cloud.*`（但**全量备份 JSON 会包含它们**，UI 已提示妥善保管）。仓库与公开 Release 永不包含任何真实密钥，`.gitignore` 排除构建产物与真实电子书。
21. **UI/交互升级（2027-01-02 用户 18 项要求）**：
    - **PC 标题栏状态**：WPF `MainWindow.xaml` 的 `Ellipse` 命名 `syncDot`，状态文案只显示「已就绪」；`cloud.js._reportStatus()` 通过 `window.chrome.webview.postMessage({__inkStatus:'sync', state})` 上报 `ok / err / syncing / idle`，`MainWindow.xaml.cs` 的 `WebMessageReceived` 先识别 `__inkStatus` 再走旧 `__ink` 分支，`SetSyncState()` 把圆点染成绿/红/黄/灰并设置 Tooltip。`refreshUI()` 每次都会上报；同步成功 `state.lastSyncAt` 有值且无 `lastError` → `ok`，失败 `lastError` 非空 → `err`，未配置 → `idle`。
    - **去彩色 emoji**：index/reader/settings/cloud/vocab 中的 🔍 ✨ 🔖 ☁ 🐞 💡 📥 等均已移除，统一纯文字或单色线性 SVG（书签按钮「书签 / 已加书签」，云同步标题无 ☁）；`toc` 划线用 `.sent.hl-marked` 下划线。
    - **设置页**：`tip()` 生成 `<span class="help-tip" data-tip="...">?</span>`（CSS `::after` 悬浮提示）；翻译接口包进默认折叠 `<details class="api-manager" data-api-manager>`，`updateApiCount()` 在 `setBadge()` 时同步刷新已配置数量；「关于」页保留版本号、检测更新、GitHub 小星星/Issue/QQ 群；存档目录 `<details>` 内有 `[data-store-open]` 文件夹按钮（原生壳调 `IR.shell.openStoreFolder(root)`，否则 `IR.filestore.openFolder()`，后者返回 boolean 并在失败时 toast）。
    - **TTS（`reader.js` 末尾 `IR.tts`）**：`load()` 多次重试 `getVoices()` 并合并 `IR.shell.ttsVoices()`，保留全部系统音色并按 natural/neural 等排序标注「· 自然」；`settings.tts.engine` 为 `local` 或 `api`，外部配置存 `settings.tts.api = {provider, apiKey, baseUrl, model, voice, resourceId}`；`PROVIDERS` 含 `mimo`（`/chat/completions` + `audio`）、`doubao`（`/api/v3/tts/unidirectional`，X-Api-Key / X-Api-Resource-Id，拼接流式 `data` base64）、`aliyun`（DashScope multimodal generation）、`openai`（`/audio/speech`，兼容讯飞等中转）；全部走 `IR.translate.apiFetch`，失败 toast 后回退 `_speakLocal`。`_speakLocal` 找不到 voice 时留空 voice + lang en-US 用系统默认。
    - **句子切分/朗读**：`_splitSentences(text)` 保留原空白并按句切成 `<span class="sent" data-si>`；`speech` 重写为 `_startBi()`（翻页取当前页第一段，滚动取 `_topBi()`）、`_collect(from,to)`、`play()`（从当前页读到最后）、`playParagraph(bi)`（只读这一段，再点停止，按钮 `.para-read.on`）；`_playAt` 逐句调 `_ensureSentenceVisible(bi,si)`（翻页自动 `_extendPagesChunk` 并翻页）+ `_highlightSentence`（`.sent.reading-sentence` + 段落 `.reading-active`）。段落末尾为翻译图标 / `AI` / 朗读喇叭图标（`.para-tr`，图标来自 `READER_ICONS` 内联 SVG；朗读按钮 `.para-tr.para-read[data-read]`），三者同尺寸（`min-width/height` 一致），悬停/播放态统一用 `--accent`。
    - **划词工具条**：`index.html` 的 `#selBar` 含 `#selTransBtn`（翻译图标，`aria-label="翻译"`）、`#selAiBtn`（`AI` 两字，`aria-label="问 AI"`）、`#selMarkBtn`（A 下加横线图标，`aria-label="划线"`），三个按钮统一 `.sel-act`（同宽高 32×28 / 手机 36×32、透明底、同字体颜色与字重，悬停 `--accent`，不再有单独的 `.btn-primary` 实心按钮）；离开阅读页时 `app.js` 导航会收起 `#selBar` / 点词弹窗 / 字体面板。`bindSelection()` 在 `mouseup`（对 `e.target` 做 `closest` 保护）后按选区显示并定位，`toggleSelectionHighlight()` 取与 Range 相交的 `.sent[data-si]`，写入 `book.highlights=[{id,bi,si,text,chapter,createdAt}]` 并落库；划线列表 `_renderHighlights()` 在目录「划线」页签集中展示（点击 `jumpToBlock` + `.hl-flash`，`removeHighlight` 取消）。「问 AI」调 `IR.ai.analyzeSentence(sentence, opts)`，默认 Skill 为 `IR.ai.LONG_SENTENCE_PROMPT`（修剪法 + 六类成分 + 整句翻译/主干/难点），用户可在设置 → AI 大模型折叠块「长难句拆解 Skill」编辑并保存到 `settings.ai.sentenceSkill`（`sentenceSkill()/saveSentenceSkill()/resetSentenceSkill()`）；`analyzeSentence` 始终在 system 末尾追加 `SENTENCE_FORMAT_CONTRACT` 固定 JSON 输出约束，并用 `parseSentenceAnalysis()` 容错解析（去代码围栏、提取 JSON、角色同义词归一化为 `main/clause/prep/nonfinite/appositive/modifier`）。返回 `{text, structured, engine, model}`；`reader._renderSentenceAnalysis()` 在 `.word-popup.wp-wide` 的 `.wp-ai-body` 内本地渲染 `.sa-seg.sa-*` 六种成分色、`.sa-chip-*` 图例、`.sa-translation` 整句翻译、`.sa-skeleton-*` 核心主干（中英）与 `.sa-tip` 难点解析；`structured=null`（旧式/非 JSON 输出）时原样显示 `.wp-ai-body` 纯文本。5 套主题均定义 `--sa-main/clause/prep/nonfinite/appos/mod` 并登记在 `THEMES.md`。
    - **词库（`vocab.js` 重写）**：移除独立生词本逻辑（`index.html` 无 `#page-study`/导航入口）；平台来源 `platformLabel/sourceLabel/sourceTitle`（reader→PC/MAC/Android/Web，inkread-plugin→Plugin；`mark` 可带 `origin{book,chapter,url,bi}` 供悬浮显示出处）；点击 `.v-word` 或 Enter/Space 调 `IR.tts.speak`；`[data-check-all]` 全选当前筛选结果；`#vocabMount` 底部 `.batch-bar[data-role=batch]` 改为 `position: fixed` 屏幕底部浮条，右下 `[data-role=top]` 回到顶部；`exportScope(st)` 按「已勾选 > 状态筛选 > 全部」定范围；`openExportModal()` 4 种格式 `bbdc`（TXT 每行单词，过滤词组，不足 20 个禁用）/ `momo`（TXT 单词\t释义）/ `excel-dictation`（背默表+默写纸）/ `excel-full`（单词/释义/状态/来源）；`_saveBytes` 原生壳走 `IR.shell.saveBytes`，否则 Blob 下载；`_xlsxToVocabText` 识别「单词表/词库/背默表」表头供再次导入。
    - **设置页翻译接口**：模板里官方/免费/代理/帮助统一包进 `<details class="api-manager">`（默认折叠），原有 `data-card`/`data-api-*` hook 保留。
    - **翻页模式视口布局与滚动锁**：`body.reader-paged` 时 `main` 为 `calc(100dvh - 50px)` 的 flex 列，`#page-reader` / `#readingView` / `#readingBody.page-mode` / `.reading-scroll` 逐级 `flex:1; min-height:0`，`.article.paged` 填满剩余高度（不再用 `calc(100vh - 175px)` 硬编码）；`main` 底部留 `3.1rem`（窄屏 `5.7rem + safe-area`）给页码与固定导航，阅读框底边完整露出。翻页页内 `.reading-head` 为 `position:static`（避免吸附栏盖住图例）；`_applyMode()` 只在 `_isReaderVisible()`（阅读标签 active 且非书架）时加锁；切到词库/设置时移出 `reader-paged` / `page-mode` 并隐藏页码，`_repaginate()` 在阅读页不可见时直接跳过，切回阅读标签后重排恢复；`toggleMode()` 先进翻页布局再测量分页。
    - **内置英文阅读字体 / 设置内字体排版**：`web/fonts/` 内置 6 款本地 woff2（`literata` / `lora` / `sourceserif` / `newsreader` / `ebgaramond` / `atkinson`，仅 Latin 子集、400 字重，SIL OFL 1.1，版权与来源见 `web/fonts/FONTS.md`、`web/fonts/OFL.txt`）；`web/css/app.css` 顶部用 `@font-face` 注册为 `Ink Literata` 等避免与本机字体冲突；`reader.js` 的 `READING_FONTS` 映射 `fontFamily` 值到字体栈（未知值回退 Georgia 衬线），`FONT_GROUPS` + `fontOptionsHtml(selected)` 为 `#fontPanel` 与设置页 `[data-ff]` 生成同一套 9 个选项；`_applyFont()` 写入 `--article-font`，两处 `.fp-preview[data-ff-preview]` 直接用 `var(--article-font)` 显示英文预览；`settings.js` 的主题区在 5 个主题卡片下渲染 `.typo-block[data-role="typo"]`（字体 / 字号 / 行距 / 预览）并调 `IR.reader.bindTypographyControls(mountEl)`，`IR.settingsPage.mount()` 重挂载时重新绑定；`sw.js` 预缓存 6 个 woff2，`serve.py` 已补 `font/woff2` MIME（WPF/Android/macOS 本地服务原本已支持）。
    - **按钮选中态与品牌统一**：所有激活态统一走 `--accent` + `font-weight: 600`（导航 / chips / 设置 tab / 查找 tab / 点词弹窗操作 / 段落翻译 / 本段朗读等）；段落与划词动作使用 `READER_ICONS` / 内联 `.ui-ico` 单色线性 SVG，`AI` 保留两字；`index.html` 顶栏 Logo 由文字「阶」改为 `<img class="logo" src="icons/icon-192.png">`，head 增加 `link[rel=icon]` / `link[rel=apple-touch-icon]`，与 WPF `Assets/InkLadder.ico`、Android mipmap、macOS `AppIcon.icns`、插件 `icons/icon48.png` 同源（`plugin/tools/icon-art.mjs` 体系），`THEMES.md` 已同步登记。
    - **回归测试**：`web/tests/test-upgrade-ui.mjs`（33/33 无头 Edge E2E），覆盖翻页锁滚、目录悬浮不挤压、划词三图标按钮与样式统一、长难句本地分色与翻译/主干/难点、划线页签、段落翻译图标/AI/朗读图标同尺寸、逐句高亮与从当前页朗读、词库点词发音/批量条/导出格式与范围、顶部 Logo/favicon 统一、设置排序（主题→发音→标注三色→翻译接口→AI 大模型→快捷键→云同步与备份→关于）与长难句 Skill 编辑/保存/恢复默认/默认折叠、内置 6 款英文阅读字体选项/woff2 加载/预览同步、设置 → 主题 字体 / 字号 / 行距 / 预览与阅读页 Aa 面板双向同步、设置专项（`?` 提示/接口折叠/外部 TTS/备份双按钮/存档打开）、云同步状态上报；`sw.js` 缓存版本升至 `inkladder-v20`。macOS 本地无法重建 Release，仅更新源码与 CI 流程；WPF/Android 依各自构建链打包。

---

## 5. 常用命令

```bash
# 前端语法检查（无构建步骤，改完刷新即可）
node --check web/js/reader.js

# 网页版：本地服务（静态 + 转发 + 存档）
python web/tools/serve.py 8642          # 或双击 web/start-server.bat

# 桌面版
dotnet build wpf/InkLadder.slnx -c Release
wpf/bin/Release/net8.0-windows/InkLadder.exe
dotnet publish wpf/InkLadder.csproj -c Release -r win-x64 -p:PublishSingleFile=true -p:SelfContained=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o <临时目录>   # 自包含单文件 → 复制到 Release/pc版/
# 打包完成后可清理 wpf/bin、wpf/obj、android/app/build、android/.gradle、plugin/dist、plugin/data/dict（均在 .gitignore 内）

# 无 GUI 冒烟测试内置服务（复用 LocalServer.cs）
cd tools/server-smoke && dotnet run --project server-smoke.csproj -- "..\..\web" "port.txt"

# Android 版（JDK 17 + Android SDK platform 34 / build-tools 34.0.0）
cd android && ./gradlew assembleDebug          # → app/build/outputs/apk/debug/app-debug.apk（自动同步 ../web）

# macOS 版（需在 macOS 上执行；无需 Xcode 工程）
bash macos/build.sh                            # 本机架构 → macos/dist/InkLadder.app + InkLadder-macOS.zip
UNIVERSAL=1 bash macos/build.sh                # arm64 + x86_64 通用二进制（CI 用）

# 重新生成 Android / macOS 应用图标
node tools/gen-app-icons.mjs

# 全部测试（见 §7）
```

**开发时改前端即时生效**：设 `INKLADDER_WEB_DIR=<repo>\web` 再启动 exe，桌面壳会优先读磁盘文件；
不设则读内嵌资源（需重新 `dotnet build` 才会更新）。

**日志位置**：exe 同级 `InkLadder.log`（不可写 → `%LOCALAPPDATA%\InkLadder\inkladder-desktop.log`），
含运行时版本 / 端口 / 内嵌资源数 / 导航结果 / 前端启动自检（`dataset.boot`）。
导入失败详情写入 `<存档目录>\logs\import-error-*.txt`。

---

## 6. 已知坑（踩过的）

| 现象 | 根因 | 处理 |
|---|---|---|
| 桌面版纯白窗口 | WebView2 隐式初始化不触发；或虚拟主机映射（`https://app.inkread`）异常 | 显式初始化；改用 localhost 本地服务加载（已实施） |
| 重开桌面版数据全丢 | LocalServer 曾用随机端口 → origin 变化 → localStorage/IndexedDB 视为新源 | 固定端口 17890 |
| 点词释义显示 `\n` 文本 | 词典分片里是字面量 `\r\n` | `IR.escLines()` |
| 网页版测试翻译必失败 | 浏览器 CORS（上游不返回跨域头） | 走 `/__proxy` 本地转发（桌面自带 / 网页用 start-server） |
| 启动弹「前端启动异常」 | 自检把 `ExecuteScriptAsync` 返回值当普通字符串匹配，但它是 JSON 转义串 | 只取标记值判断（`boot`） |
| 导入失败原因不明 | 报错信息缺上下文 | 报错自带〔文件·大小·扩展名〕/〔MOBI 头部自检〕+ 落盘日志 |
| KF8/AZW3 无法导入 | HUFF/CDIC 压缩未实现（DRM 亦无解） | 明确提示转 EPUB；若要原生支持需先拿到样本再实现 |
| Android 白屏 / 所有静态资源 404 | `syncWebAssets` 的 `into` 目录少了一层 `web/`，APK 里变成 `assets/index.html` 而 `LocalServer` 读 `assets/web/...` | Sync 目的目录必须是 `<assets 根>/web`（`build.gradle` 已写死并验证 APK 内 81 个 `assets/web/**` 文件） |
| Android 打包时 `TextToSpeech.Voice` 找不到 | 音色类是 `android.speech.tts.Voice`（不是 `TextToSpeech.Voice`）；`getVoices()` 返回 `Set<Voice>` | 用 `Voice` + `Set`（已修） |
| macOS 里 ⌘C/⌘V 没反应 | 程序化建的 NSMenu 缺少「编辑」菜单 | `AppDelegate.buildMenu()` 必须加 undo/redo/cut/copy/paste/selectAll（已加） |
| macOS 打包后缺前端 / 白屏 | `build.sh` 忘了把 `web/` 拷到 `Contents/Resources/web`（`Bundle.main.resourceURL` 下） | `build.sh` 用 `rsync ../web/` 同步并排除 tests/tools（已有，CI 验证） |
| 原生壳 `speechSynthesis` 不存在（Android WebView） | Android WebView 不实现 Web Speech 合成 | `native-shell.js` 在原生壳注入 `SpeechSynthesisUtterance` + `speechSynthesis` 垫片，转系统 TTS；不在浏览器里安装 |
| Android 导出 JSON/Excel 没文件 | WebView 里 `<a download>` 的 blob: 链接不可靠 | `IR.downloadJson` / `IR.exportVocabExcel` 检测 `IR.shell.canSave` 走 `saveFile` 桥；blob 兜底 `__inkNativeDownloadBlob` |

---

## 7. 测试清单（改完必跑）

| 命令 | 覆盖 |
|---|---|
| `node web/tests/test-importers.mjs` | TXT 编码 / EPUB / MOBI（PalmDOC 回溯、尾随裁剪、多字节重叠）/ 词表 / 词形还原 / 签名 |
| `node web/tests/test-shelf.mjs` | 阅读状态推断、分组增删改与图标、阅读时长累计、进度节流、分组框/网格渲染、词频统计与阶梯档位 |
| `node web/tests/test-web.mjs`（需先起 serve.py） | **web 端完整性**：index.html 引用资源可达性与 MIME、关键脚本齐全、转发/存档可用、转发不再限制域名、创作策略多选编辑、页面结构、云同步与备份单一分区/仅两个备份按钮/存档折叠、新特性就位、CSS 对齐规则 |
| `node web/tests/test-engines.mjs` | 翻译引擎注册与分派、auto 链顺序、HMAC/hex/base64 与 Node crypto 对拍、多行渲染 |
| `node web/tests/test-ai.mjs` | **大模型层**：预设/模型增删改、策略多选与编辑/自定义、三协议 listModels&chat、403/401 提示、AI 翻译、词库画像、AI 找书、公版书导入、生成书与取消、长难句可编辑 Skill/JSON 解析/非 JSON 降级（纯 mock，53/53） |
| `node web/tests/test-ai-ui.mjs` | **AI 端到端（无头 Edge + CDP + 本地 mock 模型）**：设置导入 ⟳、策略多选/编辑/新建、保存、段落 AI 翻译、AI 找书与导入、生成书自动入架（自起 serve.py 8668 与 mock 8799，临时目录不碰真实存档） |
| `node web/tests/test-reader-ui.mjs` | **阅读器端到端（无头 Edge + CDP，59/59）**：词库→阅读不浮目录按钮/页码、左右翻页箭头按钮已取消、PC 顶部操作栏单行不换行、翻页模式阅读框完整在视口内且不被页码遮挡、从翻页阅读直接切设置页解除 body/html 滚动锁可滚动并可切回恢复、本篇高频词行内三枚状态/操作按钮统一胶囊不变形、设置改键 A/D 并实际翻页、鼠标滚轮/触控板滑动翻页、后台分页完成进度不倒退、EPUB 插图渲染且无翻译按钮、分组按阅读顺序排序、词汇悬浮组件、长书增量分页与目录跳转、翻页模式切字体/字号保持当前页（页码与可见页同步）、重开书恢复上次页且重排后不回第 1 页、点击页码输入跳页、目录左侧滑出推挤正文/页数/高亮/跳转、书签添加/跳转/删除、滚动模式目录页数与高亮/书签（自起 serve.py 8670 + CDP 9248，临时目录） |
| `node web/tests/test-cloud.mjs` | **云同步集成（133/133）**：Node vm 模拟多设备跑真实 `filestore.js` + `cloud.js` + 本地 mock WebDAV（409 建目录规则）：设置/阅读日志合并/分组合并与删除墓碑/翻译接口 Key 与大模型配置字段级合并且空值不覆盖已有（旧版清空后自动补传）/云端词库损坏自动备份并用本机词库修复（含包装格式兼容与空本机保护）/词库墓碑/书本图片/进度/删书与复活/manifest 对齐/失败重试/坏 manifest 与高版本保护；`serve.py` 代理 MKCOL/PUT/GET/HEAD/DELETE/Authorization/OPTIONS 与 `/__oauth` 暂存 + `oauth-callback.html`；OAuth 假服务（Google token/userinfo/Drive appDataFolder multipart 上传与 Graph approot）：Google & OneDrive 内置公开客户端且免 Secret 换 token、旧版自定义 Client ID / Secret 被忽略并清理、PKCE 授权 URL、换 token、绑定/断开、测试连接、首次同步、第二设备拉取、401 自动 refresh、过期刷新、导出/导入云同步配置、error/坏授权码错误路径 |
| `node web/tests/test-cloud-ui.mjs` | **云同步浏览器 E2E（36/36）**：无头 Edge + CDP，设置页「云同步与备份」单一分区、卡片置顶、徽标在标题前且标题为外链、8 个服务商切换、Google Drive & OneDrive 内置客户端免填写且无高级设置/Client ID/Secret 输入、OAuth 模拟绑定/断开、存档目录 details 默认折叠且自动保存、备份只留导出/导入两个按钮、全量备份导出到存档目录 `backups/` + 篡改后覆盖导入（含磁盘旧书清理）、桌面/390px 手机布局不溢出、无 JS 异常（动态端口 + 临时 profile/存档目录） |
| `node web/tests/test-upgrade-ui.mjs` | **18 项 UI + 设置排序/长难句分色/内置字体/主题字体排版回归 E2E（33/33）**：翻页锁滚、目录悬浮抽屉不挤压正文、段落翻译图标/AI/朗读图标同尺寸、划词 翻译/问AI/划线 三个统一图标按钮、长难句本地六色成分渲染+整句翻译/主干/难点、划线页签、逐句高亮与从当前页朗读、本段读、词库点词发音/全选/固定批量条/4 种导出格式与范围/20 词限制、顶部 Logo 与 favicon 统一、设置排序与长难句 Skill 编辑/恢复默认、内置 6 款英文阅读字体选项/woff2 本地加载/阅读字体变量与预览同步、设置 → 主题 字体/字号/行距/预览与阅读页 Aa 面板双向同步、设置 关于/`?` 提示/翻译接口折叠/外部 TTS/备份双按钮/存档打开、云同步状态 ok/err 上报（自起 serve.py 8671 + CDP 9250，临时目录） |
| `node web/tests/test-store.mjs`（需先起 serve.py） | 存档：CSV 格式/转义/BOM、settings/书籍读写、路径穿越防护、启动还原、自动挂钩 |
| `node web/tests/test-proxy.mjs`（需先起 serve.py） | 转发：静态 MIME、有道经转发、任意域名放行（取消白名单）、非法协议拒绝、目录穿越 |
| `node web/tests/test-bridge.mjs` | 桌面 WebMessage 桥协议（拦截/体/头/状态/错误/并发/中文/无白名单跨域中转站） |
| `node web/tests/test-dict.mjs` | 词典分片、lookup、词形还原、file:// 降级 |
| `node web/tests/test-native-shell.mjs` | **原生壳适配层**：Android/macOS 桥约定、TTS 垫片（speak/onend/cancel/pause/voices）、保存回执、Android 返回键逐级收起、浏览器空操作、index/sw/vocab/settings 静态接线 |
| Android 构建校验（本机或 CI） | `cd android && ./gradlew assembleDebug`：Java 编译 + APK 内 `assets/web/**` 与 `web/` 逐文件一致（排除 tests/tools/start-server.bat） |
| `bash macos/build.sh`（macOS / CI `macos-latest`） | SwiftPM 编译 + 组装 `InkLadder.app` + 通用二进制 + zip 产物 |
| `node web/tests/mobi-repro.mjs [文件]` | 用真实 MOBI 复现导入问题（诊断工具） |
| `node plugin/tests/test-core.mjs` | **扩展核心**：分词/词形还原/覆盖率/等级档位/词频分层/站点识别/字幕解析（json3+srv3）/词表解析/三端词库合并回写 |
| `node plugin/tests/test-integration.mjs` | **扩展集成**：两份 manifest 字段与资源存在性、import 依赖图、HTML 资源、离屏文档接线、端到端分析管线、商店资料与品牌图 |
| `node plugin/tests/e2e-browser.mjs` | **扩展真机 E2E**：Edge + CDP 假视频页 + 假墨阶本地服务，跑通「注入→抓字幕→比对词库→面板→存档目录直连→胶囊拖动与位置记忆（视频页 + 文章页）→晚渲染正文重试」 |
| `node plugin/tools/check-syntax.mjs` | 扩展源码语法检查（把 .js 按 ESM 解析） |

---

## 8. 待办 / 后续建议

- **KF8(AZW3)/HUFF-CDIC 支持**：需先取得一个真实 KF8 样本才能实现并验证（无样本不写未验证代码）。
- **书架拖拽分组**：目前通过详情弹窗指派分组，可加「拖书到分组条」。
- **分组多级**（文件夹 → 分组）：数据结构预留（`shelf.groups` 数组），加 `parentId` 即可。
- **阅读统计图表**：`readSeconds/lastOpenedAt/finishedAt` 已在记录里，可直接做阅读时长趋势。
- **词典分片瘦身**：`dict/*.js` 与 `dict/*.json` 两份内容重复（51MB），可只留其一。
- **WPF 壳原生菜单**（导入/设置快捷键）与托盘图标。

---

## 9. 约定

- 提交前跑 §7 的相关测试；`node --check` 保证语法。
- 新增第三方前端依赖 → 必须放进 `web/lib/`（本地文件），不要引 CDN（要求离线可用）。
- 新增翻译服务 → 同时改「`settings.js` 卡片 + `translate.js` 实现 + `_engines`/auto 链」（本地转发不限制域名，无需改白名单）。
- 报错文案要能自证问题（带文件/参数/错误码），不要只说「失败」。
- 主题、三色、字号等一律走 CSS 变量与设置项，不要硬编码。

---

## 10. 浏览器扩展 `plugin/`（InkLadder Video）

把墨阶的「词汇分级」能力延伸到**视频**：在哔哩哔哩 / YouTube 上算一个视频的**生词量、等级、i+1 推荐**。

- **词库来源四选一，优先级从高到低**：
  1. **存档目录直连（推荐，v1.3.0 起）**：用 File System Access 绑定 `存档目录`（就是桌面/网页版写的那个
     `vocab.json` 所在目录），**不需要启动桌面版**，也不依赖任何本地服务。选中目录后句柄存进 IndexedDB
     （`inkread-video` 库 `h` store），Service Worker / 选项页 / 离屏文档三处共用。
  2. **本地服务**：复用本项目 `/__store`（已带 `Access-Control-Allow-Origin: *`），探测 17890（桌面版）/
     8642（网页版）起始端口 → 读 `settings.json` 拿自定义 `storageDir` → 读 `vocab.json`。墨阶没开就没有这条。
  3. **导入文件**：墨阶没开时的兜底 —— 导入「导出备份 JSON / vocab.json / vocab.csv / 纯词表 txt」。
  4. **旧版导入快照**：更早语法的导入结果直接当词库用。
- **MV3 取目录的坑 & 解**：Service Worker 没有 DOM，`showDirectoryPicker` 只能在有 UI 的上下文调。
  因此：选项页负责 `showDirectoryPicker` 拿句柄 → 写 IndexedDB；后台/离屏要读文件时，**通过离屏文档
  （`chrome.offscreen.createDocument`，reason `BLOBS`，页面 `src/offscreen/offscreen.html`）转发 `ir:fs` 消息**去执行
  `runOp()`（`status|list|exists|read|write`）。三级降级：直连 → 离屏 → 不支持（Firefox）→ 回退到本地服务/导入。
  离屏创建失败带 60s 冷却。目录操作每次 5s 超时。
- **三端同步、共用一个 `vocab.json`**：插件不再只读——在视频里标的词会**回写**到同一个 `vocab.json`。
  - 合并逻辑是纯函数 `plugin/src/shared/vocab-sync.js`（Node 可测）：`marksToChanges()` 把 `iv.marks.words`
    转成变更集 → `upsertEntries()` 按词 `upsert`，已存在的词**只更新 `status` + `updatedAt`、保留其它字段**，
    新词追加完整记录（`source='inkread-plugin'`）。写前用 `wouldChange()` 判空，**无变化不落盘**（幂等）。
    `stringifyVocab()` 用 1 空格缩进，跟 `web/js/filestore.js` 保持字节级一致；`parseVocabText()` 兼容 BOM 与
    `{vocab:[…]}` 两种形状。
  - 网页/桌面版在**每次启动 `restore()`** 时调 `web/js/filestore.js#mergeVocab()`：按每词 `updatedAt` 双向合并，
    磁盘更新→并入本地，本地更新→回写磁盘；没变化不写。全程自动（v0.8.0 起设置页不再提供手动「并入磁盘词库」按钮，存档目录也折叠收进「云同步与备份」）。
  - 合并口径以 `updatedAt` 新旧为准（新的赢），因此三端任一处改动，其它两端下次启动/手动同步即对齐。
  - **v1.7.0 实时双向同步 + 释义 + 墓碑**：`filestore.saveVocab()` 写盘前先调 `_syncVocabInner({write:false})` 吸收磁盘新增/更新（修「插件新增词被 PC 旧缓存整份覆盖」的 194 vs 183）；`watchVocab()` 每 2s（可见时）比对 `vocab.json` 原文，变了就合并并 `IR.vocab.reload()`（`app.js` 的 `ir:vocabchange` 监听现在会重渲染词库/生词本列表）。同时间戳字段不同时收敛（状态取磁盘、释义优先非空）。插件侧 `sw.js#refreshVocabQuiet()` 在 `alarms`（1 分钟）、弹窗 `vocabStatus`、`analyzeArticle`（5s 节流）时静默拉最新词库并对账。`marks.js` 词标记新增 `meaning`，`markSet` 接收内容脚本卡片查到的释义，`upsertEntries(list, changes, now, meanings)` 新词写入 `meaning`、已有词为空时补全（不覆盖已有释义）；`reconcileMarksWithVocab` / `dirPushMarks` 用 `marksMeanings()` 带释义推送。
  - **取消标记防回弹**：插件删除「词库原本没有」的词时写 `<存档目录>/vocab-tombstones.json`（`[{word,at}]`，`addTombstones/clearTombstones`）；两端合并时 `tombAt >= ts` 的词被移除，重新标记（时间晚于墓碑）自动清墓碑。`vocab-tombstones.json` 是内部同步文件，不影响 `vocab.json` 格式。
  - **v1.8.0 插件同步 PC/Web 单词卡片能力**：`plugin/src/shared/translate.js` 移植 `isSingleWord` / `_wordPrompt` / `_youdaoDict`（`dict.youdao.com/jsonapi` 完整词条 + 缓存）/ `_parseYoudaoDict` / `_parseYoudaoExamples` / `wordExamples` / `_enrichWord`（机翻单词补全为「XX · 有道词典全义」；大模型按词性输出全义）；`sw.js` 新增 `translateWord` / `aiTranslateWord` / `wordExamples` / `setWordMeaning` 消息与 `attachSenseToEntry` / `getSenseInfo` / `applyWordMeaning`；`vocab-sync.js` 新增 `meaningLines` / `mergeMeanings` / `meaningsFromEntries` / `setEntryMeaning`（保留多行与 `meaningLocked`）；`store.js` 的 `setVocab` 额外缓存释义表 `meanings`、`getSenses/putSense/clearSense` 做未连桌面端时的本机兜底；`marks.js` 词标记保留 `meaningLocked` 且 `meaning` 上限放宽到 4000；`article.js` 阅读模式 / 内联卡片与 `content.js` 视频字幕卡片统一增加「翻译 / AI 单词翻译 / 例句 / 覆盖 / 单条＋并入」与多行样式；设置页关于区加 GitHub 仓库/Release/检测更新。单测见 `plugin/tests/*`。**v1.8.1 修复**：`article.js` 的 `onPageClick` 是 document 捕获监听，Shadow DOM 里 `e.target` 被重定向成宿主节点，点内联卡片按钮会被误判为「点空白」而 `hidePageCard()`，导致卡片保持 `hidden`、按钮看似无反应；新增 `inOwnUi`（用 `composedPath()` 判断点击是否落在 `refs.card` / `refs.selbar` / `refs.wrap` 内部）直接放行。**v1.8.2 优化**：`sw.js` 的 `readPcSettings` 读取 `settings.json` 的 `storageDir` 后从自定义根重读；`importPcSettings` / `_cfgSigOf` / `iv.pcCfgSig` 让 PC 全部 Key 与大模型自动刷新（签名不变不覆盖插件手动修改）；`article.js` / `content.js` / `popup.js` 偏好写入后经 `settingsPatched` 广播跨页面同步；popup 与文章/视频悬浮面板精简为「当前评级 + 三格指标 + 关键按钮」；设置页等级口径 `<details>` 默认折叠；关于页去海鸥与邮箱，反馈统一 GitHub Issues。
  - **AI 段落翻译（v1.7.0）**：`options`/`store.DEFAULT_SETTINGS.ai` 与 `settings.json → settings.ai` 同形，`importConfigFromDir`/`pcImportApiFromBase` 一并导入（`saveImportedAi`/`normalizeAiCfg`）；`sw.js#runAiTranslate` 支持 OpenAI 兼容 / Anthropic / Gemini 三协议直连（`ai.models` 中 `activeId` 对应的模型），`manifest*.json` 的 `host_permissions` 加了 `http://*/*`、`https://*/*`、`permissions` 加 `alarms`。`content/article.js` 每段末尾「译」旁加 `.para-tr.para-ai`（小「AI」），`toggleParaTrans(btn, 'ai')` 走 `_paraAiTrans` 独立缓存与 `{type:'aiTranslate'}` 消息；未导入大模型时错误提示引导去 PC 端配置后「立即同步」。
- **写回开关**：选项里 `link.writeBack`（默认开）。关掉就退回只读行为，只读不写。
- **翻译配置一次性直读（v1.6.0）**：`sw.js#importConfigFromDir()` 从绑定目录读 `settings.json → settings.api`
  （与 `store.DEFAULT_SETTINGS.api` 同形，写入 `api.importedAt`）；首次从目录/本地服务读到词库时自动导入一次，
  设置页「从存档目录读取配置」可手动重读。`runTranslate` 改为后台直连（`proxyBase: ''`，不再走 `/__proxy`），
  翻译引擎域名写进 `manifest*.json` 的 `host_permissions`，自定义 LibreTranslate 走 `optional_host_permissions`
  （用户点「连通性测试」时才申请）。
- **站点排除（v1.6.0）**：纯函数在 `src/shared/sites.js`（`normalizeHost` / `isSearchHost` / `isRedirectLinkUrl` /
  `matchBlockedSite` / `isSiteExcluded`）；`content/article.js` 里有一份**同口径内联副本**（内容脚本不能 import ESM，
  改规则两边同步）。搜索引擎结果页与搜索/广告跳转页整页 `bail()`；`SKIP_TAGS` 加了 `A`，链接内词不上色、
  `onPageClick` 遇到 `span.closest('a[href]')` 放行。`store.js` 新增 `blockedSites: []`：popup 的「此网站不启用」
  切换后 `settingsChanged` + `tabs.reload`，options 显示「已停用的网站」并可一键清空；视频内容脚本同样受它约束（`stopForSite`）。
- **图标（v1.6.0）**：`tools/icon-art.mjs` 统一绘制（深墨圆角方块 + 金色翻开书页 + 朱红生词 + 墨滴），
  `gen-icons.mjs` / `gen-store.mjs` 都 import 它，改图标只改这一处。
- **权限与手势限制**：FSA 目录句柄的读写权限需要**用户手势**里 `requestPermission`；Firefox 无 FSA，
  直连那条不可用（离屏文档也不支持），自动降级到本地服务/导入。
- **口径必须一致**：`plugin/src/shared/text.js` 的分词正则、`lemmas()`、覆盖率公式、
  `levelOf()` 四档阈值，全部**逐行照搬** `web/js/util.js` + `web/js/reader.js`。
  改任何一边，另一边必须同步——否则「视频等级」和「书籍难度」就没法比较了。
- **字幕来源**：YouTube 的**真根因是 PoToken** —— 2024–2025 起 `/api/timedtext` 要求 `pot`，
  缺了返回 **200 + 空 body**（不抛错，静默退化成「只读标题」）。取轨优先级：
  `#movie_player.getAudioTrack().captionTracks`（**会话已签名**，多带有效 pot）→ `getPlayerResponse()`
  → `ytInitialPlayerResponse` → 都没有时用 **InnerTube `/youtubei/v1/player`（ANDROID 客户端）** 再要一份。
  每条轨经 `ytCaptionUrls` 生成候选（json3 → 去 pot 标记 → 原样 → 去 pot 原样）逐个试；
  通道为「内容脚本**页面上下文**（同源带 Cookie）→ SW 直连」，页面尝试带 **AbortController 硬超时**、
  SW 侧对消息再加**竞速超时**（**任何一条通道卡住都不挂死分析**）。
  凭据只用 `same-origin` / `omit`，**不用** `include`（对不回显凭据的跨域目标会长时间挂起）。
  面板头部标出 `播放器签名轨/播放器响应/InnerTube 兜底` + `页面通道/后台通道`。
  ⚠️ `ytCaptionUrls` / `stripPot` 是纯函数（`src/shared/subs.js`），改动须同步单测。
  哔哩哔哩走页面内嵌 `__INITIAL_STATE__.videoData.subtitle`（免登录）→ 兜底 `api.bilibili.com/x/player/v2`。
  取播放器数据优先 `scripting.executeScript({world:'MAIN'})`，且**只有真拿到 playerResponse 或签名轨才置 `ok`**，
  否则回退内容脚本扫 `<script>`（FF<128 也走这条）。
- **多行文本必须走 `escLines`**：内容脚本里 `esc()` 只做 HTML 转义；词典释义（ECDICT）里存的是
  **字面量 `\n`（反斜杠+n）**，要用 `escLines()`（与 `web/js/util.js#escLines` 同口径）把字面量 `\n` 与
  真实换行都转成换行，否则界面上会原样显示 `\n`。
- **悬浮胶囊位置**：默认**右侧垂直居中**；`ui.pos={x,y}` 按**视口可用空间比例**存（换分辨率不跑偏）；
  拖动用 pointer 事件 + 4px 抖动阈值区分点击；面板按胶囊所在半屏决定 `data-side`、按上方空间决定
  `data-v`（向上/向下展开）；设置页有「重置到右侧居中」。
- **上架资料在 `plugin/STORE.md`**（文案 / 权限理由 / 隐私政策模板 / 截图清单 / 审核备注 / 提交步骤），
  商店图由 `node plugin/tools/gen-store.mjs` 生成到 `plugin/store/`（300 店标 / 440×280 / 1400×560）。
  `store/` 与 `STORE.md` 属开发件，**不进 zip**（`build.mjs` 只收 `src/`、`icons/`、`data/`）。
- **客观难度**另有一条与用户无关的尺子：`data/freq-bands.json`（8107 词，双语料交集清洗）
  按排名分 5 档算「常用词占比」。阈值由 `tools/calibrate.mjs` 实测校准。
- **无构建步骤**：改完 `src/` 在扩展管理页点「重新加载」。`node plugin/build.mjs` 出 `dist/`。
  提交前跑三个测试：`test-core` / `test-integration` / `e2e-browser`。

---

## English TL;DR

**InkLadder** is a local-first intensive English reading app. One front-end (`web/`, plain
HTML/CSS/JS, no build step) runs in two shells: a browser, and a WPF + WebView2 desktop app
(`wpf/`) that embeds the entire front-end into `InkLadder.dll`.

Key facts:
- **Desktop**: `LocalServer.cs` serves embedded assets on `http://127.0.0.1:17890` and provides
  `/__proxy` (CORS bypass for translation APIs — whitelist mirrored in `web/tools/serve.py`) and
  `/__store` (on-disk archive under `Documents\InkLadder`: `settings.json`, `vocab.csv`, `books/*.json`).
- **WebView2 must be initialised explicitly** (`EnsureCoreWebView2Async`) — implicit init silently
  fails on some runtimes and shows a blank window. The port is fixed so `localStorage`/IndexedDB
  survive restarts.
- **Data model**: IndexedDB stores `vocab` / `books` / `dict`; preferences in `localStorage`
  (`ir.settings`), deep-merged per API provider on load.
- **Gotchas**: dictionary shards store *literal* `\r\n` (use `IR.escLines()`); high-frequency
  progress writes must be throttled (books embed full text); translation needs the local proxy;
  never hardcode colours (use CSS variables / themes).
- **Tests** (`node web/tests/*.mjs`) cover importers, shelf, engines, store, proxy, bridge, dict.
- **Open items**: KF8/HUFF-CDIC support (needs a sample), drag-and-drop grouping, multi-level
  folders, reading-stat charts, deduplicating `dict/*.js` vs `dict/*.json`.
