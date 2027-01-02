# 墨阶 InkLadder · 本地发布包

> 当前版本：**软件 v0.8.1** ｜ **浏览器扩展 v1.8.4** ｜ 更新日期：2027-01-02
> 本目录存放各端发布包，**二进制文件不入库**（`.gitignore` 只保留本说明）。出新版时直接替换对应子目录里的旧文件。

| 平台 | 子目录 | 当前文件 | 说明 |
| --- | --- | --- | --- |
| 网页版 | `web版/` | `InkLadder-Web-v0.8.1.zip` | 解压后双击 `start-server.bat`（官方翻译走本地转发），或直接打开 `index.html` |
| PC 版 | `pc版/` | `InkLadder-PC-v0.8.1-win-x64.exe` | Windows x64 单文件自包含（免装 .NET 8；Win11 自带 WebView2 Runtime） |
| 安卓版 | `安卓版/` | `InkLadder-Android-v0.8.1-debug.apk` | Android 7.0+，debug 签名，传到手机允许未知来源安装 |
| macOS 版 | `mac版本/` | `InkLadder-macOS-v0.8.0.zip`（v0.8.1 待 macOS / GitHub Actions 构建） | 解压得到 `InkLadder.app`，macOS 12+ 通用二进制，ad-hoc 签名首次需右键打开 |
| 插件版 | `插件版/` | `InkLadder-Plugin-Chrome-Edge-v1.8.4.zip` · `InkLadder-Plugin-Firefox-v1.8.4.zip` | 浏览器扩展；Chrome/Edge 共用同一包，Firefox 用单独包 |

## 生成方式

- **Web 版**：打包 `web/`（排除 `tests/` 与开发脚本，仅保留 `tools/serve.py`）。
- **PC 版**：`dotnet publish wpf/InkLadder.csproj -c Release -r win-x64 -p:PublishSingleFile=true -p:SelfContained=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true`。
- **安卓版**：`cd android && ./gradlew assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`（构建时自动同步 `web/`）。
- **macOS 版**：GitHub Actions 的 `InkLadder-macOS` 产物（`UNIVERSAL=1 bash macos/build.sh`）。
- **插件版**：`node plugin/build.mjs` → `plugin/dist/inkread-{chrome,edge,firefox}-v<版本>.zip`；Chrome/Edge 使用同一份 zip。

打包完成后，`wpf/bin`、`wpf/obj`、`android/app/build`、`android/.gradle`、`plugin/dist`、`plugin/data/dict` 等中间产物可直接删除，源文件保持干净。
