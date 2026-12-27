# AGENTS.md — 给后续 AI / 维护者的必读说明

> ⚠️ **改完必须上传 GitHub。** 任何对代码、样式、资源或文档的修改，最后一步都要 `git commit` 并 `git push` 到下面的仓库，否则线上不会更新。

## 仓库信息

| 项 | 值 |
|---|---|
| GitHub 仓库 | https://github.com/nailao946/inkread-english-vocabulary-reader （仓库名保留原样；软件已由“墨读 InkRead”更名为“墨阶 InkLadder”，旧链接会自动跳转） |
| 默认分支 | `main` |
| 本机目录 | `C:\Users\admin\Desktop\READ`（就是本目录，已初始化 git） |
| remote | `origin` → `https://github.com/nailao946/inkread-english-vocabulary-reader.git` |
| 认证 | 本机 Git Credential Manager 已保存 `nailao946` 的 GitHub 凭据；**不要改用 SSH**（本机 SSH key 只对 ME 仓库有权限） |

## 改完后必须执行（上传 GitHub）

```powershell
cd C:\Users\admin\Desktop\READ
git add -A
git commit -m "feat/fix/docs: 简述本次改动"
git push origin main
```

- 若 push 被拒（non-fast-forward）：先 `git pull --rebase origin main` 再 push；**禁止 force push**。
- 若凭据没自动带上：`git -c credential.helper=manager push origin main`。
- 若工作区里有不是本次任务产生的未完成改动，只 `git add` 本次相关路径，不要把别人的改动带进提交。
- 改了 `web/` 后：Android / macOS 壳无需改代码（构建时自动同步 `web/`）；若新增了桌面壳原生能力，需同步 `web/js/native-shell.js`（桥约定）、`android/` 与 `macos/` 两端实现，并更新 `android/README.md`、`macos/README.md`、`HANDOVER.md`。
- 提交前用 `git status --short` 确认只包含预期改动；推送后确认 `git status` 干净、`git log origin/main -1` 是本次提交。
- Git 提交身份：`nailao946`（仓库本地已配置）。

## 项目速览

墨阶 InkLadder —— 本地优先的英语精读 / 生词量分析工具：按自己的词汇量给文章每个词着色（生词红 / 在学蓝 / 已学黑），点词查词、本地 TTS、词库/书架/阅读器（EPUB / MOBI / TXT / PDF）。

- `web/`：Web 版（纯 HTML/CSS/JS，浏览器直接用，手机电脑通用；`web/tests/` 有测试，`web/tools/` 有词典/词频等工具脚本）；**四个壳共用这一份前端**
- `wpf/`：WPF 桌面版（WPF + WebView2 壳；`wpf/bin`、`wpf/obj` 不入库，见下）
- `android/`：Android 版（原生 WebView + Java 内置 LocalServer；`./gradlew assembleDebug` 自动把 `web/` 同步进 APK 的 `assets/web/**`，`android/app/build` 不入库；详见 `android/README.md`）
- `macos/`：macOS 版（原生 WKWebView + Swift 内置 LocalServer；`bash macos/build.sh` 或 `UNIVERSAL=1 bash macos/build.sh` 产物在 `macos/dist/`，不入库；详见 `macos/README.md`）
- `web/js/native-shell.js`：Android/macOS 原生壳适配层（`IR.shell` + 原生 TTS 垫片 + 保存桥）；原生桥协议写在其顶部注释，改任一端方法名/参数必须两端 + 适配层同步
- `.github/workflows/build-apps.yml`：CI 构建 Android APK 与 macOS `.app`（推 main 自动跑）
- `plugin/`：Chrome / Edge / Firefox 浏览器扩展（`node plugin/build.mjs` 生成 `plugin/dist/`，不入库）
- `tools/`：辅助工具（`tools/gen-app-icons.mjs` 生成 Android mipmap 图标与 `macos/AppIcon.icns`）
- `Release/`：**本机发布包统一放这里**（不入库，仅跟踪 `Release/README.md`），按中文子目录分类：`web版/`、`pc版/`、`安卓版/`、`mac版本/`、`插件版/`；出新版直接替换旧版文件，并同步更新 `Release/README.md` 中的版本号与文件名
- `Docs/`：文档与宣传资料（`Docs/screenshots/` 存界面截图，`Docs/社交/` 存文案 / 封面配图 / 视频 / 质检记录），不再在根目录单独放 `docs/` 或 `社交/`
- `THEMES.md`：5 套主题规范 + 维护契约（所有端共用，改主题要三端同步）
- `HANDOVER.md`：架构 / 交接说明（开发者和 AI 先读这个）
- `README.md`（中文主文档）/ `README.en.md`（英文）

## 不要提交（已写在 `.gitignore`）

- 构建产物：`wpf/bin/`、`wpf/obj/`、`plugin/dist/`、`plugin/data/dict/`、`android/app/build/`、`android/.gradle/`、`macos/.build/`、`macos/dist/`、`*.dll`、`*.pdb`、`**/__pycache__/`；打包进 `Release/` 后记得清理这些目录，保持仓库轻量
- 本地发布包：`Release/*`（仅 `Release/README.md` 入库）；不要把 exe / apk / zip 提交进 git
- 真实电子书：`*.mobi`、`*.epub`、`*.pdf` 等（仅保留 `web/tests/samples/` 下的小样本）
- 缓存与临时文件：`web/tools/cache/`、`plugin/tools/_cache/`、`web/tests/edge-prof-*/`、`*.log`、`.workbuddy/`
- 完整清单以仓库根目录 `.gitignore` 为准

## 文档规则（必须保持）

- `README.md` 是**中文主文档**，开头标签 `**中文** | [English](./README.en.md)`；`README.en.md` 是英文版，开头标签 `[中文](./README.md) | **English**`。
- 任何功能、用法、目录结构变化，**两份 README 同步更新**；涉及主题规范改 `THEMES.md`，涉及架构改 `HANDOVER.md`；宣传/截图资料统一更新到 `Docs/`。

## 许可

- 仓库目前**没有** `LICENSE` 文件；在用户明确决定许可证之前，不要擅自添加或更改许可条款。