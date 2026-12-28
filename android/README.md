# 墨阶 InkLadder — Android 版

原生 WebView 壳 + 内置本地服务（Java），与 WPF 桌面版 / Web 版**共用同一份 `web/` 前端**，功能对齐。

## 和桌面版一致的能力

| 能力 | 实现 |
|---|---|
| 前端资源 | 构建时 `syncWebAssets` 把仓库 `web/` 同步到 APK 的 `assets/web/**`（排除 `tests/`、`tools/`、`start-server.bat`），运行时由内置 `LocalServer` 从 `127.0.0.1:17890`（占用顺延）提供 |
| 翻译 / AI 转发 | `LocalServer` 的 `/__proxy?url=`（仅 http/https、不限制域名、`x-ink-proxy` 代理头、跟随重定向、剑桥词典小窗改写与去广告，语义与 `wpf/LocalServer.cs` 一致） |
| 磁盘存档 | `/__store/{ping,read,write,delete,list,open}`，默认 `Android/data/com.inkladder.app/files/Documents/InkLadder`（可在「设置 → 云同步与备份 → 存档目录」改路径，`open` 用 FileProvider 交给文件管理器，失败则复制路径并 Toast） |
| 云同步 OAuth 回调 | `/__oauth`（POST 暂存 `{state,code,error}`，GET `?state=` 取回或返回 pending），供 Google Drive / OneDrive 网页登录后 `oauth-callback.html` 回传并自动绑定客户端 |
| 系统朗读 / 点词发音 | `NativeBridge` 用 `TextToSpeech` 实现 `ttsVoices/ttsSpeak/ttsCancel/ttsPause/ttsResume`；`web/js/native-shell.js` 在壳内把它垫成 `window.speechSynthesis` + `SpeechSynthesisUtterance`（暂停=停当前句，恢复=重读该句） |
| 导出 JSON / Excel | 全量备份 JSON 走 `IR.filestore.writeBackup` 优先写存档目录 `backups/`（与设置、书本、词库同目录，Toast 显示实际路径）；词表 Excel 等其余导出走 `IR.shell.saveBytes → InkLadderNative.saveFile`，Android 10+ 写系统「下载/InkLadder」，更早写应用外部 Downloads 目录；完成后 Toast 实际路径 |
| 导入文件 | `WebChromeClient.onShowFileChooser`（ACTION_GET_CONTENT，支持多选） |
| JS 弹窗 | `onJsAlert` / `onJsConfirm` / `onJsPrompt` → `AlertDialog` |
| 外链 / `window.open` | 非本机地址一律交系统浏览器（`shouldOverrideUrlLoading` + `onCreateWindow`） |
| 返回键 | `onBackPressed` → `window.__inkNativeBack()`：模态框 → 词卡 → 词典 → 目录 → 字体面板 → 阅读器 → 阅读标签，都没有才退出 |
| 数据持久化 | 固定端口 → origin 稳定，WebView 的 localStorage / IndexedDB 跨重启保留（与 WPF 版 17890 一致） |

## 目录

```
android/
├─ settings.gradle / build.gradle / gradle.properties
├─ gradlew / gradlew.bat / gradle/wrapper/
└─ app/
   ├─ build.gradle                    syncWebAssets（../../web → build/generated/webAssets/web）
   └─ src/main/
      ├─ AndroidManifest.xml         仅 INTERNET 权限；明文仅允许 127.0.0.1 / localhost
      ├─ java/com/inkladder/app/
      │  ├─ MainActivity.java
      │  ├─ LocalServer.java
      │  └─ NativeBridge.java
      └─ res/                        图标由 `node tools/gen-app-icons.mjs` 生成（含自适应图标前景）
```

## 构建

环境：JDK 17、Android SDK（platform 34、build-tools 34.0.0）。设好 `ANDROID_HOME` 后：

```bash
cd android
./gradlew assembleDebug          # Windows: gradlew.bat assembleDebug
# 产物：app/build/outputs/apk/debug/app-debug.apk
```

- 前端改动无需同步：每次构建都会重新执行 `syncWebAssets`，APK 里的 `assets/web/**` 与 `web/` 逐文件一致。
- 也可以直接跑 GitHub Actions 工作流 `.github/workflows/build-apps.yml` 下载 `InkLadder-Android-debug` 产物。
- 调试：debug 包自动开启 `WebView.setWebContentsDebuggingEnabled(true)`；`adb logcat -s InkLadder` 可看本地服务端口、导航完成与前端启动自检（`dataset.boot` / `platform` / `store`）。
- 发布正式包：在 `app/build.gradle` 的 `buildTypes.release` 里加自己的 `signingConfigs` 后执行 `./gradlew assembleRelease`（当前 release 未签名，避免误分发）。

## 注意事项

- `minSdk 24 / targetSdk 34`；`android:configChanges` 已声明屏幕/键盘/字体变化不重建 Activity，旋转与分屏不丢阅读状态。
- 依赖只有 `androidx.core:core`（用 `FileProvider` 打开存档目录），无 UI 框架、无 Kotlin 运行时。
- WebView 的 UA 被设成桌面 Chrome UA：让剑桥词典等上游返回桌面排版（与桌面端一致），不影响页面自身的 viewport/CSS。
- 原生桥协议见 `web/js/native-shell.js` 顶部注释；改动任一端的方法名/参数必须两端 + 适配层同步。