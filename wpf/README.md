# 墨阶 InkLadder — WPF 桌面版

本目录是 **WPF + WebView2 桌面壳**，复用 `../web/` 的全部前端代码。

## 架构

```
wpf/
  InkLadder.sln / InkLadder.csproj  WPF 工程（.NET 8, net8.0-windows）
  MainWindow.xaml                  主窗口：自绘标题栏 + WebView2 控件 + 新图标
  LocalServer.cs                   内置本地 HTTP 服务：内嵌前端 + /__proxy 转发 + /__store 存档 + /__oauth OAuth 回调暂存
  Assets/InkLadder.ico             应用图标（exe 与窗口共用）
  构建说明.md                       构建 / 发布 / 白屏排查
```

## 要点

1. 桌面壳用**内置本地服务**（`http://127.0.0.1:固定端口 17890`）加载编译时内嵌的 `web/` 资源，
   规避 `file://` 的 worker/存储限制，并让 Service Worker / IndexedDB / TTS 按标准行为工作。
2. TTS（speechSynthesis）、IndexedDB 在 WebView2 内全部可用；用户数据目录放在
   `%LOCALAPPDATA%\InkLadder\WebView2`（首次启动自动迁移旧 `InkRead` 目录），升级不丢词库。
3. 原生增强（后续可选）：文件关联（.epub/.mobi 直接打开）、系统右键菜单、全局快捷键、
   托盘图标。加原生功能时通过 `window.chrome.webview.postMessage` 与前端通信，
   并同步更新 `../THEMES.md` 的界面结构说明。

## 状态

- [x] WPF 壳工程 + 打包发布（本地发布包位于 `Release/pc版/InkLadder-PC-v0.8.1-win-x64.exe`，源码构建产物 `bin/Release/net8.0-windows/InkLadder.exe` 不入库）
- [x] 大模型 / AI 找书 / AI 生成书 / 自定义中转站转发（不限制域名，仅校验 http/https）
- [x] 品牌改名「墨阶 InkLadder」+ 新图标与旧数据自动迁移