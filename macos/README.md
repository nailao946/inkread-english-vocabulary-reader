# 墨阶 InkLadder — macOS 版

原生 WKWebView 壳 + 内置本地服务（Swift），与 WPF 桌面版 / Web 版**共用同一份 `web/` 前端**，功能对齐。无需 Xcode 工程文件：SwiftPM 编译 + `build.sh` 组装 `.app`。

## 和桌面版一致的能力

| 能力 | 实现 |
|---|---|
| 前端资源 | `build.sh` 用 `rsync` 把仓库 `web/` 同步到 `InkLadder.app/Contents/Resources/web`（排除 `tests/`、`tools/`、`start-server.bat`），运行时由内置 `LocalServer` 从 `127.0.0.1:17890`（占用顺延）提供 |
| 翻译 / AI 转发 | `/__proxy?url=`（仅 http/https、不限制域名、`x-ink-proxy` 映射为 `URLSessionConfiguration.connectionProxyDictionary`，支持 HTTP/HTTPS/SOCKS 代理、自动跟随重定向、跟随系统代理；剑桥词典小窗改写与去广告，语义与 `wpf/LocalServer.cs` 一致） |
| 磁盘存档 | `/__store/{ping,read,write,delete,list,open}`，默认 `~/Documents/InkLadder`（首次启动自动迁移旧 `~/Documents/InkRead`；可在「设置 → 云同步与备份 → 存档目录」改路径，「打开文件夹」→ Finder） |
| 云同步 OAuth 回调 | `/__oauth`（POST 暂存 `{state,code,error}`，GET `?state=` 取回或返回 pending），供 Google Drive / OneDrive 网页登录后 `oauth-callback.html` 回传并自动绑定客户端 |
| 系统朗读 / 点词发音 | `NativeBridge` 用 `AVSpeechSynthesizer` + `AVSpeechSynthesisVoice.speechVoices()`；文档开始注入 `window.__inkNativeVoices`，`web/js/native-shell.js` 把 `window.speechSynthesis` 垫到原生 TTS（含原生 pause/resume） |
| 导出 JSON / Excel | 全量备份 JSON 走 `IR.filestore.writeBackup` 优先写存档目录 `backups/`（与设置、书本、词库同目录，Toast 显示实际路径）；词表 Excel 等其余导出走 `IR.shell.saveBytes → {op:'saveFile'}` → 写 `~/Downloads`（重名自动加 ` (1)`），回执 `window.__inkNativeSaveDone`；纯 `file://` 或本地服务不可用时 `<a download>` / blob 兜底走 `WKDownloadDelegate` 存 `~/Downloads` |
| 导入文件 | `WKUIDelegate.runOpenPanelWith` → `NSOpenPanel`（支持多选） |
| JS 弹窗 | `alert` / `confirm` / `prompt` → `NSAlert`（sheet） |
| 外链 / `window.open` | 非本机地址交 `NSWorkspace.shared.open`；`createWebViewWith` 返回 nil 不弹新窗口 |
| 快捷键 | 菜单：编辑（⌘Z/⇧⌘Z/⌘X/⌘C/⌘V/⌘A）、显示（⌘R 重载、⌘+/⌘-/⌘0 缩放、⌃⌘F 全屏）、窗口（⌘M/⌘W） |
| 数据持久化 | `WKWebsiteDataStore.default()` 持久化 + 固定端口 → origin 稳定，localStorage / IndexedDB 跨重启保留 |

## 目录

```
macos/
├─ Package.swift                   swift-tools-version 5.7，macOS 12+，executableTarget InkLadder
├─ Info.plist                      CFBundleIdentifier com.inkladder.mac；NSAppTransportSecurity 允许本地与用户自配 http 接口
├─ AppIcon.icns                    由 node tools/gen-app-icons.mjs 生成（含 16–1024 全尺寸 + Retina 类型）
├─ build.sh                        编译 → 组装 .app → 拷 web/ → ad-hoc 签名 → zip
└─ Sources/InkLadder/
   ├─ main.swift                  NSApplication + SIGPIPE 忽略
   ├─ AppDelegate.swift           窗口 / WKWebView / 菜单 / 导航与 UI 代理
   ├─ LocalServer.swift           POSIX socket 最小 HTTP/1.1 服务（静态 + /__proxy + /__store + 剑桥改写）
   └─ NativeBridge.swift          WKScriptMessageHandler "inkNative" + AVSpeechSynthesizer + WKDownloadDelegate
```

## 构建

需要 macOS 12+ 与 Xcode Command Line Tools（`swift --version` 可用）：

```bash
bash macos/build.sh              # 本机架构 → macos/dist/InkLadder.app 与 macos/dist/InkLadder-macOS.zip
UNIVERSAL=1 bash macos/build.sh  # arm64 + x86_64 通用二进制（GitHub Actions 的 macos-latest 即跑这个）
open macos/dist/InkLadder.app
```

- 产物是 ad-hoc 签名（未公证）：首次打开若被 Gatekeeper 拦截，右键 →「打开」，或 `xattr -dr com.apple.quarantine /Applications/InkLadder.app`。
- 也可以直接跑 GitHub Actions 工作流 `.github/workflows/build-apps.yml` 下载 `InkLadder-macOS` 产物。
- 调试：`/Applications/Utilities/Console.app` 或 `log stream --predicate 'process == "InkLadder"'` 可看本地服务端口、导航失败、前端启动自检（`dataset.boot` / `platform` / `store`）。Safari「开发」菜单可附到 WKWebView 调试（需在系统设置开启 Safari 开发菜单）。
- 改 Swift 源码后直接重跑 `build.sh`；改前端只需重新 `build.sh`（会重新 rsync `web/`）。

## 注意事项

- 壳里用 POSIX socket（`SO_NOSIGPIPE` + `signal(SIGPIPE, SIG_IGN)`）写了一个极简 HTTP/1.1 服务，每个连接处理一个请求后关闭；`/__proxy` 上游失败时直接断开连接（与 WPF / Android 壳一致，前端 fetch 会进入错误提示）。
- 原生桥协议见 `web/js/native-shell.js` 顶部注释；改动任一端的方法名/参数必须两端 + 适配层同步。
- 适配层只在检测到 `window.InkLadderNative` 时接管，普通浏览器与 WPF 版不受影响。