<div align="center">

# 📖 墨阶 InkLadder

**中文** | [English](./README.en.md)

<img src="Docs/社交/图片/B站封面_1280x720.png" alt="墨阶 InkLadder —— 按你的词汇量，把英文原版书读下去" width="100%">

一款**本地优先**的电脑/手机英语精读工具：以你自己的词汇量为基准，给文章里的每个词着色——
**生词红色、在学蓝色，已学词保持正文原来的字体颜色**（三色可自定义）；点词即查，配合本地 TTS 发音、段落翻译和 AI 翻译。

[![Web](https://img.shields.io/badge/Web-PWA-F7DF1E?style=flat-square&logo=pwa&logoColor=black)](web/)
![Desktop](https://img.shields.io/badge/Desktop-WPF%20%2B%20WebView2-512BD4?style=flat-square&logo=dotnet&logoColor=white)
![Android](https://img.shields.io/badge/Android-WebView-3DDC84?style=flat-square&logo=android&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-WKWebView-000000?style=flat-square&logo=apple&logoColor=white)
![Extension](https://img.shields.io/badge/Extension-Browser%20plugin-4285F4?style=flat-square&logo=googlechrome&logoColor=white)
[![Microsoft Edge Add-ons](https://img.shields.io/badge/Edge%20Add--ons-%E5%A2%A8%E9%98%B6%20InkLadder-0078D7?style=flat-square&logo=microsoftedge&logoColor=white)](https://microsoftedge.microsoft.com/addons/detail/lomefkmmifdibhpcjiidijlpdjeionkj)
![Local-first](https://img.shields.io/badge/Local--first-offline%20%2B%20your%20own%20files-green?style=flat-square)
![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![QQ 交流群](https://img.shields.io/badge/QQ%20%E4%BA%A4%E6%B5%81%E7%BE%A4-1125450213-12B7F5?style=flat-square)

**▶️ [打开 Web 版](web/index.html)** &nbsp;·&nbsp; 🖥️ [WPF 桌面版](wpf/) &nbsp;·&nbsp; 📱 [Android 版](android/) &nbsp;·&nbsp; 🍎 [macOS 版](macos/) &nbsp;·&nbsp; 🎨 [主题规范](THEMES.md)

**🧩 [Microsoft Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/lomefkmmifdibhpcjiidijlpdjeionkj)** &nbsp;·&nbsp; [浏览器扩展说明](plugin/README.md)

**💬 QQ 交流群：`1125450213`** &nbsp;·&nbsp; [🐞 提交 Bug](https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=bug_report.yml) &nbsp;·&nbsp; [💡 提交建议](https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=feature_request.yml)

</div>

---

## ✨ 亮点

- 🎨 **5 套主题**，一键切换（规范见 [THEMES.md](./THEMES.md)）
- 📚 **本地优先**：词库 / 书架 / 设置 / API key 全部留在本机，一个 `vocab.json` 桌面版、网页版、浏览器扩展三端共用
- 📖 **EPUB / MOBI / TXT / PDF 全部支持**（含书内图片），三色着色 + 词形还原 + 点词弹窗
- 🔤 **离线词典**：内置 ECDICT（40 万词），`file://` 直接打开也能查
- 🌐 **划词翻译**：8 家官方接口 + LibreTranslate + 3 家免费内置，自动模式按顺序兜底
- 🏷️ **阶梯阅读**：统计全书生词/在学/已学与词次覆盖率，自动给出难度档与高频生词 Top 12
- 🤖 **大模型（BYOK）**：设置里导入自己的模型（OpenAI / DeepSeek / Claude / Gemini / Ollama 等 13 种预设 + 自定义，中转站不限制域名），支持 **AI 段落翻译**、根据词库推荐下一本书的 **AI 找书**、按题材/大纲/字数生成并入库的 **AI 生成书**；**创作策略**可单选或多选，内置 5 套并支持查看、编辑、新建与恢复默认
- 📊 **词汇等级与阅读记录**：书架右下角悬浮小组件，一眼看到当前词汇量、评级（Lv.1–Lv.8）、距下一等级还差多少词，以及最近 7 天阅读记录

---

## 🖼️ 阅读流程与功能一览

| 为什么读不下去 | 三色标记、段落与 AI 翻译 | 视频和网页也能测难度 |
| --- | --- | --- |
| ![为什么读不下去](Docs/社交/图片/配图_02_为什么读不下去_1080x1440.png) | ![三色标记与翻译](Docs/社交/图片/配图_03_三色标记_1080x1440.png) | ![视频和网页难度](Docs/社交/图片/配图_04_看视频先测难度_1080x1440.png) |

| AI 找书 | AI 写书 | 免费与下载 |
| --- | --- | --- |
| ![AI 找书](Docs/社交/图片/配图_05_AI找书_1080x1440.png) | ![AI 写书](Docs/社交/图片/配图_06_AI写书_1080x1440.png) | ![免费与下载](Docs/社交/图片/配图_07_免费与下载_1080x1440.png) |

<p align="center"><img src="Docs/社交/截图/阅读界面.png" width="92%" alt="墨阶 InkLadder 阅读界面：三色标记、段落翻译、AI 翻译与点词查词"></p>

---

## 📁 目录结构（多端并行）

```
READ/
├── web/          Web 版（HTML/CSS/JS，浏览器直接用，手机电脑通吃）
│   ├── index.html
│   ├── css/ js/ lib/ dict/ tests/ tools/
│   └── start-server.bat
├── wpf/          WPF 桌面版（WPF + WebView2 壳，见 wpf/构建说明.md）
│   └── InkLadder.slnx / InkLadder.sln   （VS 2022 17.10+ 用 slnx，老版本用 sln）
├── android/      Android 版（原生 WebView + 内置 LocalServer Java 壳，见 android/README.md）
├── macos/        macOS 版（原生 WKWebView + 内置 LocalServer Swift 壳，见 macos/README.md）
├── plugin/       浏览器扩展版（Chrome / Edge / Firefox）
├── Release/      本地发布包（不入库；按中文子目录分 web版 / pc版 / 安卓版 / mac版本 / 插件版）
├── Docs/         文档与宣传资料（含 screenshots/ 与 社交/ 全套社媒物料）
├── .github/workflows/build-apps.yml   CI：构建 Android APK 与 macOS .app
├── THEMES.md     5 套主题规范 + 维护契约（所有端共用）
├── HANDOVER.md   架构 / 交接说明
├── README.md     本文件
└── README.en.md  English README
```

> 四端（WPF / Web / Android / macOS）共用同一份 `web/` 前端：Android 与 macOS 壳在构建时自动把 `web/` 全量打进安装包（排除 `tests/`、`tools/`），**改前端不用改壳**。

---

## 🧩 当前版本 v0.8（多网盘云同步 + 全量备份 + AI 阅读工作台）

- 🎨 **5 套主题**，一键切换（规范见 [THEMES.md](./THEMES.md)）
- 📚 **词库**：TXT / CSV / Excel(.xls/.xlsx) / 剪贴板导入；三态标记；批量操作；搜索筛选；**点击单词即发音**；**来源列显示 PC / MAC / Android / Web / Plugin，鼠标悬浮可看具体书名与章节**；表头复选框全选当前列表；多选后的批量操作条**固定在屏幕底部**（滚到列表深处也能直接操作），右下角带回到顶部按钮；「生词本」已并入词库（顶部按 全部 / 已学 / 在学 / 生词 筛选）。**导出词表按「已勾选 > 当前筛选 > 全部」确定范围**，支持 4 种格式：**不背单词 TXT**（每行一个纯英文单词，自动跳过词组，不足 20 个禁用并提示）、**默默记单词 TXT**（单词 + Tab + 释义）、**Excel 背默格式**（背默表 + 默写纸两个工作表）、**Excel 完整词表**（单词 / 释义 / 状态 / 来源，可再次导入）
- 📖 **书架**：**分组条 + 分组框 + 封面宫格**（微信读书式）+ 封面（EPUB/MOBI 自动提取）+ 作者 + 词数
  - **分组条**：`全部 / 未分组 / 各分组 / ＋新建分组`，点任意一项进入该分组
  - **分组框**：「全部」视图里每个分组单开一行——框内横排该书封面，框头显示**图标 + 名称 + 本数**；
    点框头即进入该组
  - **封面宫格**：点进分组后是封面宫格（自动换列），每格显示封面、状态徽章、进度条与百分比；
    右上角「⋯」或右键看详情
  - **分组图标**：新建/编辑弹窗里可从 14 个图标中选，或选「无图标」
  - **信息对齐**：书卡的书名固定两行、作者/元信息固定单行 → 无论书名长短，进度条与百分比都在同一水平线上
  - **阅读进度**：加粗圆角渐变进度条（未读灰 / 在读琥珀 / 已读绿）+ **已读百分比**；点进度或「详情 ›」看详情
  - **阅读详情**：封面、**进度条下方即「继续阅读」**、阅读状态用**分段控件**（未读/在读/已读）一键切换、
    紧凑的分组选择、累计阅读时长、最后阅读 / 加入 / 读完时间
  - **词汇难度（阶梯阅读法）**：统计全书 **生词 / 在学 / 已学** 词数 + 词次覆盖率（可理解度），
    自动给出难度档（轻松 ≥98% / 适中 i+1 95–98% / 偏难 90–95% / 困难 <90%）与阅读建议，
    并列出**高频生词 Top 12**（一键加入生词本，先攻高频词收益最大）
  - **🔍 找书**：输入书名/作者，直接打开站点自己的搜索结果（Project Gutenberg、Standard Ebooks、
    Open Library、豆瓣读书），也可在「自定义搜索源」里填任意站点 URL 模板（`{q}` 代表关键词）
- 📖 **阅读器**：EPUB / MOBI / TXT / PDF（含书内图片）；三色着色 + 词形还原 + 点词弹窗。EPUB 图片支持相对路径（`../images/...`）、`<a><img>` 与 `<svg><image>`，图片原样显示、不参与翻译
- 🧩 **MOBI 解析（v0.5 深度修复）**：PalmDOC distance 回溯、backward-encoded 尾随条目、多字节字符重叠
  三处规范级 bug 修复——真实 Kindle 书（如 Boundless）**完整导入**：标题/作者/封面/89 章目录/书内图片/68 万字正文
- 🔤 **离线词典（M3）**：内置 ECDICT（40 万词，25.7MB 分片），点词秒出**音标/词性/中文释义**
  **双击 index.html（file://）也能用**——分片用 `<script>` 标签加载，不依赖 fetch/HTTP
- 📄 **阅读模式**：滚动 / 翻页（微信读书式竖向分页 + **A/D 等自定义快捷键、触屏左右滑动、鼠标滚轮 / 触控板滑动翻页**，不再显示左右箭头按钮）；点击底部页码可输入页码直达；**目录从左侧滑出为悬浮抽屉（不挤压正文、不触发重新分页；带 目录 / 书签 / 划线 三个页签，右侧标注页数、当前章节高亮）**；**翻页模式锁定整页纵向滚动**，鼠标滚轮只用于翻页；**书签**（纯文字按钮，不用彩色图标）可添加/删除/点击跳转；**切字体/字号/行距保持当前页**；长书翻页模式首屏增量渲染（打开不卡，后台分片排版完剩余章节）；**阅读进度按全书内容块计算**，后台分页/懒加载不会让百分比从 40% 跌回 5%
- 🖍️ **划词工具条 / 句子划线**：阅读时选中句子弹出 **翻译 / 问 AI / 划线** 三个统一风格的图标按钮（翻译图标 / 「AI」/ 带下划线的 A，不用彩色 emoji）；「问 AI」升级为**本地分色长难句拆解**：模型按主干 / 从句 / 介词短语 / 非谓语 / 同位语 / 其他修饰切分句子并返回 JSON，本地在加宽弹窗里按成分着色（同色下划线 + 淡背景 + 图例），同时显示**整句中文翻译、核心主干（中英）与难点解析**（不再只是纯文本修剪）；设置 → AI 大模型里新增可折叠的「**长难句拆解 Skill**」，可查看、编辑、保存或恢复默认提示词（保存后立即生效，随设置同步/备份）；「划线」给句子加下划线并写入书籍，可在目录「划线」页签集中查看、点击跳转、再次取消
- 🗂️ **书架体验**：分组内按阅读顺序自动排列（刚打开/读过的书自动排第一）；右下角小型悬浮词汇组件，点开显示当前词汇量、等级（CEFR）、距下一等级还差多少词与最近 7 天阅读记录；书架及切换「词库 → 阅读」时不会浮出目录/页码；顶栏已去掉「生词本」入口（已合并进词库）
- ☁️ **云同步与备份（可选，全部免费直连）**：设置 → **云同步与备份**（分区最顶部）。支持 **Google Drive / OneDrive**（OAuth 网页登录绑定到客户端，登录一次后自动同步；**两款均已内置公开登录客户端，点「网页登录并绑定」直接打开 Google / Microsoft 官方登录页，无需填写 Client ID / Secret**）、**坚果云 / 123云盘 / 天翼云盘 / InfiniCLOUD / Koofr / 自定义 WebDAV**；卡片标题前是状态徽标（未配置 / 已配置）、标题如「云同步 · 免费 WebDAV」可直接点击跳到对应服务商网页；存档目录默认折叠、自动本地保存。**全部存档与配置只保留「导出备份 / 导入备份」两个按钮**：导出的一个 JSON 文件包含全部书籍（正文 / 图片 / 进度 / 分组 / 统计）、词库、设置、API Key、AI 与云同步配置，直接导入即可完整复原（备份自动存到存档目录下的 `backups` 文件夹，与设置、书本、词库同目录，不再落到系统下载）。多端同步**设置、词库（含删除）、书籍正文与图片、阅读进度/分组/统计、删书、翻译接口与大模型配置**，冲突按时间戳合并、阅读日志按天合并、书架分组按 id 合并（删除带墓碑），翻译接口 Key 与大模型按字段/模型 id 合并（空白不覆盖已有，旧设备清空后自动补回），云端词库文件损坏时自动备份原文件并用本机词库修复（不覆盖本机、不卡死书本同步），缺失分组时书仍按未分组可见；密码 / token 只存本机，默认关闭，不经过任何第三方同步服务器（数据直达你自己的网盘）
- ⌨️ **自定义快捷键**：设置 → 快捷键，点击按键框后直接按下新按键即可自动录入（支持改键、冲突自动互换、一键恢复默认）；翻页默认 `←` / `→`，可改成 `A` / `D` 等；只在阅读界面生效，输入框内不误触
- 🔠 **字体排版**：**内置 6 款英文阅读字体（本地 woff2，离线可用，SIL OFL 1.1）**：**Literata**（Google Play 图书同款屏幕长读）、**Lora**（温暖书卷）、**Source Serif**（清晰现代）、**Newsreader**（报刊长文）、**EB Garamond**（古典优雅）、**Atkinson Hyperlegible**（易读无衬线），加上系统衬线（Georgia）/ 无衬线 / 楷体共 9 种；**设置 → 主题** 里直接有「阅读字体与排版」（字体 / 字号 / 行距 / 预览），与阅读页 Aa 面板双向同步；字号 / 行距 / 字体实时调整，字体下拉下方带英文预览句；**阅读进度条**（底部百分比，双模式记忆；按全书内容块计算，后台排版/懒加载时保持稳定）
- 🔊 **朗读与 TTS**：**逐句朗读 + 当前朗读句高亮**；「朗读全文」**从当前页第一段第一句开始**往下读（不再从头开始）；段落末尾有翻译图标、**AI** 与朗读图标按钮（喇叭图标只读本段，再点停止）；**外部 TTS API**：设置 → TTS 可选「本地系统语音」或「外部 API」，内置 **小米 MiMo / 豆包·火山语音合成 / 阿里云百炼 Qwen-TTS / OpenAI 兼容（含讯飞等中转）** 预设，填 Key 即可试听，失败自动回退系统语音；本地音色识别修复（`getVoices()` 异步为空时多次重试 + 原生壳音色合并 + 自然/增强音色优先排序并标注「· 自然」，保留全部 Windows 自带音色，不再显示「未检测到英语角色」）；**点词自动发音**（词库点击单词也会发音）
- 🎛️ **设置页精简**：分区固定按「主题 → 发音 → 标注三色 → 翻译接口 → AI 大模型 → 快捷键 → 云同步与备份 → 关于」排序；冗余长说明删掉或收进标题旁 `?` 悬浮提示；**主题区含 5 套主题卡片 + 阅读字体与排版**；翻译接口全部收进默认折叠的「接口与 Key 管理」（计数徽章实时更新）；AI 大模型底部带可编辑的「长难句拆解 Skill」；「GitHub · 关于」改名「关于」；存档目录带文件夹图标按钮可直接打开存档目录；**PC 标题栏左上角只显示「已就绪」，旁边小圆点为云同步状态（成功绿 / 失败红 / 同步中黄 / 未同步灰）**，下方不再堆说明文字；全站去彩色 emoji 图标，统一使用单色线性图标与紧凑文字；**左上角 Logo 直接使用应用图标**（与 WPF / Android / macOS / 插件 / favicon 同源）
- 🌐 **划词翻译**（双端可用）：
  - 官方接口 8 家：**有道智云**（三字段 + 签名）、**腾讯云 TMT**（SecretId/SecretKey）、
    **阿里云百炼**（**只要一个 API Key**，默认 qwen-plus）、
    **阿里云机器翻译**（AccessKeyId/AccessKeySecret，需先开通通用版服务）、
    **火山方舟 · 豆包**（**只要一个 API Key**，默认豆包翻译模型走 Responses 接口）、
    **火山机器翻译**（AccessKey/SecretKey，需先开通服务）、
    **DeepL**（**只要一个 API Key**，Free/Pro 自动判断）、**微软翻译 Azure**（**Key + 可选区域**）
  - 开源自建 1 家：**LibreTranslate**（填地址即可，自建域名直接可用，本地转发不限制域名）
  - 免费内置 3 家（无需 Key）：MyMemory（国内直连）、谷歌、必应
  - 自动模式：已配置的官方接口依次试（有道 → 腾讯 → 阿里百炼 → 阿里机器翻译 → 火山方舟 → 火山机翻 → DeepL → 微软 → Libre），失败兜底 MyMemory
  - 接口卡片：徽标三态（已配置灰色 / 测试通过绿色 / 测试未通过红色），密码框可点「显示」切换明文，手动收起的卡片不会被自动展开
  - 每张接口卡可折叠，卡内提供**可点击的「去获取 Key ↗」直达链接**；
    展开一张卡不会影响其他卡（网格顶部对齐，不再互相拉伸）
  - **能用 API Key 的都用 API Key**：阿里、火山只需一个 Key，不用 AccessKey/Secret 对
  - **点词自动翻译**：点单词弹窗后自动出译文（设置里可关；带内存缓存）
  - **单词完整词典义项**：单词弹窗点「翻译」时自动取完整词条——有道直接读有道词典，其他机翻接口用有道完整义项补全，大模型接口按词性输出全部常见义项；翻译结果右上角有「覆盖」小按钮，可一键用全部义项完全替换词库原释义（旧释义清空并锁定，重开不会被离线词典旧义并回来）；单条释义仍可点击并入。弹窗「剑桥词典」右侧新增 **AI 单词翻译** 按钮（调用已导入的大模型），其右侧还有 **例句** 按钮：点一下展开最常见的中英双语例句（取自词典释义与牛津/柯林斯例句），再点收起
  - **本地转发（关键）**：浏览器直连翻译接口会被 CORS 拦截。桌面版自带转发服务；
    网页版双击 `web/start-server.bat`（`tools/serve.py`）即可——本地服务提供 `/__proxy` 转发端点，
    前端探测到就自动改走它，因此**网页版同样能用官方接口**。转发**不限制域名**（仅校验 http/https），
    自定义中转站、自建模型服务 / LibreTranslate 直接填 URL 即可，无需任何白名单文件
  - 代理访问：桌面版可填本地代理（`http://` 或 `socks5://`）让谷歌/必应走加速线路
  - **桌面版内置 API 转发桥**（js/desktop-bridge.js + 宿主 HttpClient）：官方接口在桌面版不会被浏览器 CORS 拦截；网页版才有 CORS 限制
  - 保存 / 测试按钮 + 连接状态显示（官方接口 + 免费引擎各带独立测试）
- 📝 **本篇生词清单**、统计三色（生词红/在学蓝/已学灰）
- 🤖 **大模型（BYOK · 导入你自己的模型）**：设置 → 大模型 →「＋ 导入大模型」，填写显示名称、服务商、调用协议（OpenAI 兼容 / Anthropic / Gemini）、Base URL、API Key，模型输入框右侧的 **⟳** 一键拉取模型列表；上下文窗口（8K / 16K / 32K / 64K / 128K / 200K / 1M）与创作策略（强钩子 / 分级阅读 / 文学 / 简洁 / 均衡）均有预设。**创作策略支持单选或多选**，点「查看 / 编辑策略」可展开查看、编辑内置提示词、恢复默认或新建自定义策略
  - **AI 段落翻译**：阅读器每段「译」按钮旁有同尺寸的 **「AI」** 按钮，调用你的模型翻译该段（独立缓存，与翻译平台互不影响）
  - **✨ AI 找书**：找书弹窗新增「站点搜索 / ✨ AI 找书」双标签。内置提示词读取你的词库画像（生词 / 在学 / 已学与 i+1 难度），推荐适合你进阶的下一本书并给出中文理由；内置 Gutendex + Open Library + Project Gutenberg 公版书检索（无需配置 MCP），可一键导入公版书到书架，也可跳转浏览器搜索
  - **✨ AI 生成书**：书架「导入电子书」左侧。填写类型、题材、自拟大纲、目标字数（1,500–12,000+）、章节数（自动或 3–20 章）、难度（默认自动匹配词库 i+1），按创作策略分章生成一本英文小书，带进度条 / 可取消，完成后自动加入书架并打开
  - 模型配置会随「设置」一起写入存档；本地转发不限制模型域名，中转站 / 自建服务直接可用（API Key 默认只保存在本机，开启云同步并勾选「同步 API Key」时随设置同步到自己的网盘）
  - **长难句拆解 Skill（可编辑）**：AI 大模型分区下方折叠块「长难句拆解 Skill」默认内置「修剪法」+ 六类成分识别 + 整句翻译要求，可直接修改提示词、保存（徽章变「自定义」）或恢复默认；划词「问 AI」时生效并随设置云同步/全量备份。输出格式由软件固定约束为 JSON（`segments` + `translation` + `skeleton` + `skeletonTranslation` + `tip`），拆解结果在本地渲染为**六种成分色**（主干 / 从句 / 介词短语 / 非谓语 / 同位语 / 其他修饰，5 套主题各有 `--sa-*` 变量并在 `THEMES.md` 登记），同时展示整句翻译、核心主干（中英）和难点解析；模型若返回旧式/非 JSON 文本则自动降级为纯文本显示
- 🎨 **品牌升级：墨阶 InkLadder**：新图标为深纸底 + 琥珀描边 + 三级上升的阶梯书页与顶光，WPF exe / 窗口 / 桌面快捷方式 / PWA 图标全套统一；首次启动自动迁移旧 `%LOCALAPPDATA%\InkRead` 与 `Documents\InkRead` 数据，旧词库与进度不丢
- 🖥️ **桌面版（M4）**：WPF + WebView2 壳（`wpf/`，内置本地服务加载前端，免 VS 直接双击 exe）；禁用 Ctrl+滚轮与触控板捏合缩放整页（正文字号用阅读器「Aa」面板调）
- 📲 **PWA（M4）**：`manifest.json` + Service Worker（network-first，改动即时生效），可安装到桌面/手机主屏
- 🎬 **示例文章**：`index.html?demo=1`

---

## 🚀 如何运行（Web 版）

- **最简单**：双击 `web/index.html`。TXT / EPUB / MOBI / 词库导入 + **离线词典查词** 全部可用。
- **要用官方翻译接口**：双击 `web/start-server.bat`（内置本地转发服务，绕开浏览器 CORS）。
  浏览器不允许网页直连官方接口，本地服务代为转发，因此**网页版也能用官方接口**。
  也可手动运行：`python web/tools/serve.py [端口]`。
- **PDF 导入建议**：同样用 `web/start-server.bat`，PDF 解析 worker 需要 HTTP 环境。
- **快速体验**：打开 `web/index.html?demo=1` 自动载入示例文章。

---

## 🖥️ 如何运行（WPF 桌面版）

- **免 VS**：直接双击 `Release/pc版/InkLadder-PC-v0.8.3-win-x64.exe`（本地发布包，仓库不提交二进制）。
- **自包含**：前端资源（含 51MB 词典分片）在编译时全部内嵌进 `InkLadder.dll`，
  运行时不需要 web 文件夹、不依赖外部服务器；内置本地服务把内嵌资源以 `http://127.0.0.1:端口`
  提供给 WebView2（因此 Service Worker / IndexedDB / PDF Worker / TTS 均为标准行为），
  同一服务还提供 `/__proxy` 转发端点，桌面版可直接使用官方翻译接口。
- **要编译**：VS 2022 打开 `wpf/InkLadder.slnx`（17.10+）或 `InkLadder.sln`（老版本），F5 运行；
  或命令行 `dotnet build wpf/InkLadder.slnx -c Release`。
  发布自包含单文件：`dotnet publish wpf/InkLadder.csproj -c Release -r win-x64 -p:PublishSingleFile=true -p:SelfContained=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true`。
- **开发时想改前端即时生效**：设环境变量 `INKLADDER_WEB_DIR` 指向 `web` 目录（仍兼容旧 `INKREAD_WEB_DIR`），桌面壳会优先用磁盘文件。
- 词库/生词数据存 `%LOCALAPPDATA%\InkLadder\WebView2`（首次启动自动从旧 `InkRead` 目录迁移），升级不丢。
- **启动日志**（排查白屏等问题）：exe 同级 `InkLadder.log`（不可写时退回 `%LOCALAPPDATA%\InkLadder\inkladder-desktop.log`），
  日志含 WebView2 运行时版本、本地服务端口、内嵌资源数、导航结果与前端启动自检。
- **新图标**：`wpf/Assets/InkLadder.ico` 由 `node wpf/tools/gen-ico.mjs` 生成，并同时嵌入 exe 与窗口。

---

## 📱 如何运行（Android 版）

- **直接安装**：到 [Releases](https://github.com/nailao946/inkread-english-vocabulary-reader/releases) 下载最新的 `InkLadder-Android-v*.apk`（也可用 CI 产物 `InkLadder-Android-debug.apk`，GitHub Actions「Build Android & macOS apps」每次推送自动构建；本地 `cd android && ./gradlew assembleDebug`），传到手机安装即可（要求 Android 7.0+，需允许「安装未知来源应用」）。
- **和桌面版功能一致**：壳内同样启动 `127.0.0.1:17890` 的本机服务，把内嵌的 `web/`（含 51MB 词典分片）原样提供给 WebView；`/__proxy` 官方翻译 / AI 接口转发、`/__store` 磁盘存档（默认 `Android/data/com.inkladder.app/files/Documents/InkLadder`，可在设置里改路径或点「打开文件夹」）全部可用。
- **原生补齐**：系统 TTS（`TextToSpeech`，垫成 `speechSynthesis`）、导出 JSON/Excel 保存到系统「下载/InkLadder」、文件选择、JS 弹窗、外链/`window.open` 交给系统浏览器、硬件返回键逐级收起（弹窗 → 词卡 → 词典 → 返回书架）。
- **要编译**：需 JDK 17 + Android SDK（platform 34、build-tools 34.0.0）；`cd android && ./gradlew assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`。构建时 `syncWebAssets` 自动同步 `../web`（排除 `tests/`、`tools/`）。

---

## 🍎 如何运行（macOS 版）

- **直接使用**：到 [Releases](https://github.com/nailao946/inkread-english-vocabulary-reader/releases) 下载最新的 `InkLadder-macOS-v*.zip`（也可用 CI 产物 `InkLadder-macOS.zip`），解压得到 `InkLadder.app`，拖进「应用程序」（通用二进制，要求 macOS 12+）。未做公证的 ad-hoc 签名首次打开需右键 →「打开」，或执行 `xattr -dr com.apple.quarantine /Applications/InkLadder.app`。
- **和桌面版功能一致**：内置 `127.0.0.1:17890` 本地服务（静态资源 + `/__proxy` + `/__store`），默认存档目录 `~/Documents/InkLadder`（自动迁移旧 `Documents/InkRead`）；系统 TTS 走 `AVSpeechSynthesizer`（垫成 `speechSynthesis`），导出文件存到 `~/Downloads`（全量备份 JSON 优先存存档目录 `backups/`），文件选择 / `confirm` / `alert` / 外链 / 新窗口 / `<a download>` 均有原生实现，编辑菜单支持 ⌘C/⌘V/⌘A、⌘R 重载、⌘+/⌘-/⌘0 缩放。
- **要编译**（macOS 12+，Xcode Command Line Tools）：`bash macos/build.sh`（本机架构）或 `UNIVERSAL=1 bash macos/build.sh`（arm64 + x86_64 通用二进制），产物在 `macos/dist/InkLadder.app` 与 `macos/dist/InkLadder-macOS.zip`。无需 Xcode 工程文件，SwiftPM 编译后自动组装 .app、拷贝 `web/`、ad-hoc 签名并打包 zip；CI 的 `macos-latest` 任务即跑此脚本。

---

## 📚 支持的电子书格式与限制

| 格式 | 支持情况 |
|---|---|
| TXT | ✅ 自动识别 UTF-8 / UTF-16 / GBK·GB18030，**不会乱码** |
| EPUB | ✅ 标准 EPUB（ZIP + OPF + XHTML） |
| MOBI | ✅ 无压缩 / PalmDOC LZ77（含 backward 尾随条目、多字节重叠，实测真实 Kindle 书全对）；❌ DRM、HUFF/CDIC（AZW3/KF8）明确提示（建议转 EPUB） |
| PDF | ✅ 有文本层的 PDF；❌ 扫描图片版（无文本层）会明确提示，需 OCR（暂不支持） |

---

## 🔒 数据与隐私

默认所有数据（词库 / 书架 / 设置 / API key）只保存在**本机**，不上传。只有你主动在「设置 → 云同步与备份 → 云同步」里配置**自己的网盘**（Google Drive / OneDrive / WebDAV，或 123云盘 / 天翼云盘 / 坚果云等）并开启同步后，上述数据才会通过 HTTPS 直接上传到你自己的网盘目录（不经过墨阶服务器，墨阶也没有服务器）；网盘密码 / OAuth token 只存本机，不进 `settings.json`，也不随设置同步。**导出的全量备份文件包含 API Key 与云同步凭据，请自行妥善保管。**
除此之外，唯一的外发请求是你主动使用的在线翻译与 **大模型（AI 翻译 / AI 找书 / AI 生成书）**——这些请求会带着你填写的 API Key 直接发往你选择的模型服务商（或本地 Ollama / LM Studio），用于找书核验时会查询 Gutendex / Open Library 公版书目；其余功能完全离线。

### ☁️ 云同步与备份（可选）

设置 → **云同步与备份**：云同步卡片自动置顶，状态徽标（未配置 / 已配置）在最左，标题（如「云同步 · 免费 WebDAV」「云同步 · Google Drive」）可点击直接打开对应服务商网页；下面的**存档目录**默认折叠（`▸ 存档目录（高级 · 自动本地存档）`），输入新路径后失焦自动保存。

| 服务商 | 接入方式 | 说明 |
|---|---|---|
| **Google Drive** | OAuth 网页登录（PKCE，**已内置登录，无需填写**） | 存在网盘的隐藏应用专属目录 `appDataFolder`（不占可见空间、不污染你的网盘）。已内置桌面客户端「ink」：切到 Google Drive 后直接点 **「网页登录并绑定」**，在 Google 官方页面登录并同意授权即可自动绑定，**不需要填写 Client ID / Secret**，卡片里也没有高级设置或自定义客户端入口。如果 Google 提示授权被阻止，在 [Google Cloud Console](https://console.cloud.google.com/apis/credentials) 的「OAuth 同意屏幕」把登录账号加为测试用户（或发布应用） |
| **OneDrive** | OAuth 网页登录（PKCE，**已内置登录，无需填写**） | 存在 Microsoft Graph 应用专属目录 `special/approot`。已内置 Microsoft 登录客户端（**个人 Microsoft 帐户**，回调地址 `http://localhost:17890/oauth-callback.html` 已登记）：切到 OneDrive 后直接点 **「网页登录并绑定」**，在 Microsoft 官方页面登录并同意授权即可自动绑定，**不需要填写 Client ID / Secret，也不需要自己注册 Azure 应用** |
| **坚果云** | WebDAV | 地址已预填；密码填网页端「账户信息 → 安全选项 → 第三方应用管理」生成的**应用密码** |
| **123云盘** | WebDAV | 先在 123云盘开通 WebDAV 服务，按卡片占位符填 `https://webdav-你的UID.pd1.123pan.cn/webdav` 与账号 / 应用密码 |
| **天翼云盘** | WebDAV | 需先在云盘开通 WebDAV 服务，地址已带出 `https://dav.cloud.189.cn/`，填账号 / 应用密码 |
| **InfiniCLOUD** | WebDAV | 20GB 免费；填自己的地址（`https://你的ID.teracloud.jp/dav/`）和账号 / 应用密码 |
| **Koofr** | WebDAV | 10GB 免费；地址已预填；在网页版 Preferences → Password 生成 App password |
| **自定义 WebDAV** | WebDAV | 任何标准 WebDAV（NAS / Nextcloud / 自建），需支持 `GET / PUT / DELETE / MKCOL` |

> Google Drive 与 OneDrive 内置的只是公开的 OAuth 客户端 ID（Google 为桌面客户端 `ink`，OneDrive 为公共客户端，均配合 PKCE，不内置、不保存任何 Client Secret）；授权码换 token 直接发生在你的设备与 Google / Microsoft 之间，回调页 `oauth-callback.html` 把结果交给本机服务的 `/__oauth` 暂存（WPF / Web / Android / macOS 四端均已内置），客户端轮询取回后完成绑定。OAuth token 只存在本机，绑定后可随时「断开绑定」；设置页只保留「网页登录并绑定 / 断开绑定」，不再提供自定义 Client ID / Secret 或高级设置。

WebDAV 配置步骤：选服务商 → 填地址（大多已带出）→ 远程目录（默认 `InkLadder`）→ 账号 / 应用密码 → **测试连接**（写入并删除一个探针文件）→ **立即同步**（或保持「自动同步」）。首次同步把本机数据推到云端，另一台设备填同一套配置（或登录同一个 Google / OneDrive 账号）即可拉齐。取消「同步 API Key」后，云端设置里会剔除翻译接口与大模型 Key。

同步内容与规则：
- **设置**：主题、快捷键、翻译接口、大模型、阅读日志等全部设置；按修改时间取较新一份，阅读日志按天合并两边时长/书目。
- **词库**：新增/修改/删除都同步；删除通过墓碑机制传播，旧设备不会把已删词重新加回来；重新标记的词会复活。
- **书本**：导入或 AI 生成的书籍正文与书内图片（`book-<id>.json`）；阅读进度、状态、累计时长、分组、统计单独存 `meta-<id>.json`，只改进度时不会重传整本书；删书会同步删除且不会复活。书架分组随设置按 id 合并（删除写墓碑），手机端本地较新的设置不会把云端分组覆盖成空；即使分组尚未同步到，书也会按未分组显示，不会从书架消失。
- **网盘目录是扁平文件**：`manifest.json`、`settings.json`、`vocab.json`、`vocab-tombstones.json`、`book-<id>.json`、`meta-<id>.json`；Google Drive 存在 `appDataFolder`，OneDrive 存在 `approot`，内容完全一致。
- 浏览器直接双击 `index.html`（无本地服务）时浏览器 CORS 可能拦住同步请求，请用 `start-server.bat` / 桌面版 / Android / macOS 版。浏览器插件版暂未接入云同步。

### 🗃️ 全量备份（导出备份 / 导入备份）

「云同步与备份」里只保留两个按钮：

- **导出备份**：生成 `inkladder-backup-YYYY-MM-DD.json`，**自动保存到存档目录下的 `backups` 文件夹**（与 `settings.json`、`books/`、`vocab.json` 同目录；纯 `file://` 直接打开、没有本地服务或浏览器插件环境才回退到下载，提示会显示实际保存路径）。一个文件包含整个软件的全部数据——**全部书籍**（正文、书内图片、阅读进度、分组、统计）、**词库**（含墓碑）、**全部设置**、**API Key**、**AI 大模型配置**和**云同步配置 / OAuth token**。文件是明文的，请妥善保管。
- **导入备份**：选择任意一个导出过的备份文件即可**完整复原**：整库覆盖书籍与词库、清理磁盘上旧的书籍文件（避免重启后旧书复活）、恢复设置 / AI 配置 / 云同步绑定（含 Client ID 与 OAuth token，导入后无需重新登录），并保留本机的存档目录路径不被覆盖。旧版 v2 全量备份与配置备份也能导入。

### 💾 磁盘存档（自动，重开即还原）

桌面版、Android / macOS 版与 `start-server.bat` 启动的网页版都会把进度真正写到磁盘文件（WPF 默认 `我的文档\InkLadder`，
macOS 默认 `~/Documents/InkLadder`，Android 默认应用外部文档目录 `InkLadder`，可在「设置 → 云同步与备份 → 存档目录」改成任意目录）：

| 文件 | 内容 |
|---|---|
| `vocab.csv` | 生词 / 在学 / 已学全量表格（UTF-8 BOM，Excel、WPS 双击即开） |
| `vocab.json` | 同上，供程序无损读回 |
| `books/<书名>.json` | 每本已导入书籍的正文与阅读进度 |
| `settings.json` | 全部设置 + 翻译接口 Key（**换端只需替换这个文件**） |

写入时机：标记单词状态、批量操作、导入书籍、修改设置（防抖 0.7s）、退出前补存一次。
**启动时不再只是「本机为空才还原」，而是与磁盘做一次双向合并**（见下），所以另端的改动重开本端就能拿到。
直接双击 `index.html` 时无本地服务，自动退回浏览器存储。

换设备 / 重装请用「云同步与备份」里的 **导出备份 / 导入备份**（一个文件含全部书籍、词库、设置、AI 与云同步配置）。

### 🔗 一个 `vocab.json`，三端共用（桌面版 / 网页版 / 浏览器扩展）

`<存档目录>\vocab.json` 是**唯一的词库真相**：桌面版（WPF）、网页版（`start-server`）、以及
`plugin/` 里的浏览器扩展都读写同一个文件，不需要任何同步服务。

- **合并规则**（`web/js/filestore.js#mergeVocab`，也是扩展侧写回的口径）：
  逐词比 `updatedAt`，谁改得晚听谁的；磁盘有、本机没有的词并入本机；本机较新的词写回磁盘。
  **永远不会用另一端的旧数据覆盖较新的编辑**，也不会丢掉任一端独有的词。
- **桌面版 / 网页版**：启动时自动合并；网页版/桌面版**每 2 秒检查并实时拉取**磁盘上的词库改动（保存前也会先合并磁盘，避免本机旧缓存把插件刚写的词覆盖掉），全程自动，无需手动按钮。
- **浏览器扩展**：在「设置 → 词库联动 → 存档目录直连」里绑定同一个目录后，**不启动桌面版也能读词库**；
  扩展里标记的词会立刻写回 `vocab.json`（可用开关关掉），**并带上卡片里查到的释义**（新词直接写入 `meaning`、旧词为空时补全，下次不再耗 API 翻译）；
  取消标记通过墓碑文件 `vocab-tombstones.json` 生效，不会被别的端旧缓存加回来；扩展每分钟还会静默对齐一次（打开弹窗 / 进文章时也会即时拉取）。
  同一目录里的 `settings.json` 也会被**一次性读取**（翻译接口的 API Key、大模型配置等），之后**不打开桌面版也能直译与 AI 段落翻译**；
  阅读模式每段末尾有「译」与小「AI」按钮；弹出面板有「此网站不启用」，搜索引擎结果页与超链接内的词不上色、不拦截点击。
  单词卡片还支持「翻译」取**完整词典义项**（机翻接口用有道完整词条补全）、「AI 单词翻译」、「例句」展开中英双语常见例句（最多 6 条），
  每条释义可「＋」并入词库，右上角「覆盖」可完全替换并锁定词库释义（`meaningLocked`，不再被离线词典旧义盖回）；离线词典与词库释义按行合并展示。
- 合并只针对 `vocab.json`（程序无损读回的那份）；`vocab.csv` 是给人看的表格，手改不会自动回流。

---

## 🧪 测试

```
node tests/test-importers.mjs   # 19/19：TXT 编码、EPUB、MOBI（PalmDOC 回溯+尾随裁剪+多字节重叠）、词表、词形还原、翻译签名
node tests/test-bridge.mjs      # 15/15：桌面版 API 转发桥（拦截/请求体/请求头/状态码/错误路径/并发配对/中文安全）
node tests/test-engines.mjs     # 72/72：各家引擎注册与分派、auto 链顺序、自定义顺序、HMAC 与 Node crypto 对拍
node tests/test-store.mjs       # 41/41：磁盘存档（真实写文件）——CSV/转义/BOM、settings/书籍读写、路径穿越防护、
                                #        启动还原、自动挂钩、★ 三端词库双向合并（按 updatedAt / 幂等 / 缺文件降级 / 保存前吸收磁盘 / 墓碑）
node tests/test-dict.mjs        # 8/8：词典分片、lookup、词形还原、file:// 降级
node tests/test-shelf.mjs       # 96/96：状态推断、分组增删改与图标、阅读时长、进度节流、分组框渲染、失效分组兜底、词频难度与阶梯档位、词组
node tests/test-ai.mjs          # 53/53：大模型导入、多协议/自动拉模型、创作策略多选与编辑、AI 段落翻译、AI 找书、AI 生成书、长难句可编辑 Skill 与 JSON 结构化解析/降级
node tests/test-web.mjs         # 79/79：web 端完整性（资源可达与 MIME、关键脚本、转发/存档可用、页面结构、云同步与备份单一分区/两个按钮/存档折叠）
node tests/test-native-shell.mjs # 33/33：原生壳适配层（Android/macOS 桥约定、原生 TTS 垫片、保存回执、返回键逐级收起、静态接线）
node tests/test-reader-ui.mjs   # 59/59：无头 Edge E2E（翻页箭头已取消、PC 顶部操作栏单行、翻页阅读框完整在视口内且不被页码遮挡、从翻页阅读切设置页解除滚锁可正常滚动并切回恢复、本篇高频词三枚按钮统一尺寸、改键 A/D 翻页、鼠标滚轮/触控板滑动翻页、后台分页进度不倒退、EPUB 插图不翻译、完整单词义项/覆盖/AI 单词翻译/例句、GitHub 反馈按钮与 QQ 群、页码输入跳页、左侧悬浮目录页数/高亮/跳转、书签、切字体保持当前页、重开书恢复上次页且可见页一致、滚动模式目录与书签、词汇悬浮组件）
node tests/test-upgrade-ui.mjs  # 33/33：无头 Edge E2E（翻页锁滚、目录悬浮不挤压、划词 翻译/问AI/划线 图标化与样式统一、长难句本地分色+翻译/主干/难点、划线页签、段落翻译图标/AI/朗读图标、逐句高亮与从当前页朗读、本段读、词库点词发音/全选/固定批量条/4 种导出格式与范围规则、顶部 Logo 与 favicon 统一、设置排序与长难句 Skill 编辑/默认折叠/恢复默认、内置 6 款英文阅读字体选项/woff2 本地加载/预览同步、设置 → 主题 字体 / 字号 / 行距 与阅读页 Aa 面板双向同步、设置 ? 提示/接口折叠/外部 TTS/备份双按钮/存档打开、云同步状态 ok/err 上报）
node tests/test-ai-ui.mjs       # 23/23：无头 Edge E2E（大模型导入与策略弹窗、AI 段落翻译、AI 找书、AI 生成书）
node tests/test-cloud.mjs       # 133/133：云同步（三端模拟：设置/翻译接口 Key 与大模型字段级合并/云端词库损坏自动备份修复/词库墓碑/书本图片/进度/删书/冲突合并/分组合并与墓碑/失败重试/manifest 对齐 +
                                #          本地代理 MKCOL/PUT/GET/DELETE/401 + Google Drive / OneDrive OAuth mock 全流程 + /__oauth 暂存）
node tests/test-cloud-ui.mjs    # 36/36：无头 Edge UI 验收（设置页「云同步与备份」、8 个服务商、OAuth 面板/模拟绑定/断开、Google & OneDrive 内置客户端免填写且无高级设置、折叠存档、全量备份写入存档目录 backups/+覆盖导入、桌面/手机无溢出）
```

> 项目整体架构、模块职责、数据模型与接手须知见 [HANDOVER.md](./HANDOVER.md)（供后续开发者 / AI 快速接续）。

---

## 🛠️ 技术栈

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

## 交流与反馈

- **QQ 交流群**：**`1125450213`**（使用交流、问题反馈、功能建议都欢迎）
- **🐞 提交 Bug**：[打开中文 Bug 模板](https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=bug_report.yml)（按提示填写版本号、复现步骤、期望结果即可）
- **💡 提交建议**：[打开中文建议模板](https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=feature_request.yml)（写下使用场景和期望效果即可）
- 也可以在 [GitHub Issues](https://github.com/nailao946/inkread-english-vocabulary-reader/issues) 搜索或查看已有问题；PC 版与浏览器插件版设置里的「GitHub · 关于 / 关于」也都有同样的快捷按钮。

---

## 📤 推送到 GitHub

仓库：**https://github.com/nailao946/inkread-english-vocabulary-reader**。`origin` 已配置、`main` 已跟踪，日常改动直接：

```bash
git add -A
git commit -m "feat(plugin): ..."
git push
```

`.gitignore` 已排除构建产物（`wpf/bin`、`wpf/obj`、`plugin/dist`、`android/app/build` 等）与本地发布包 `Release/*`（仅保留 `Release/README.md`），以及运行日志、测试临时文件与真实电子书样本
（`web/tests/samples/` 下的小样本为测试所需，已保留）。

---

⭐️ From [nailao946](https://github.com/nailao946)