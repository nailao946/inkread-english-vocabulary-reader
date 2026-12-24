# 封面 brief 与生成提示词（social-cover-layout）

所有成品统一走 `adaptive-composite` 系统；由于标题为简体中文、必须零错字，采用 `controlled-typeset`：背景、截图合成与标题全部用本地 HTML/CSS 排版后导出 PNG，不把标题文字交给图片模型。

## 统一视觉系统

- 品牌：墨阶 InkLadder（深纸底 + 琥珀描边 + 阶梯书页图标）
- 字体：`Source Han Serif SC Heavy`（主标题）/ `Noto Sans SC`（说明、标签、UI 文案）；均为本机已安装字体。
- 色彩 Token：`deep-paper #14110d`、`cream #f6edda`、`amber #ffbe5c`、`amber2 #ffd892`；三色标记色 `red #ff8078`、`blue #7db6ff`、`cream #f0e2cb`。
- 层叠动作：`split-layer`。标题组在上，真实界面截图与状态标签在下 / 右侧，通过轻微旋转与阴影形成前后层级；截图不遮挡主标题关键词。
- 图片来源：`docs/screenshots/reader.png`（真实阅读器界面）、`docs/screenshots/ai-generate.png`（真实 AI 生成书弹窗）、`plugin/store/screenshots/`（浏览器插件演示截图）；`web/icons/icon-192.png`（品牌图标）。

## 1. 小红书封面

```yaml
case: xhs-cover
platform: xiaohongshu
surface: note-cover
ratio: "3:4"
canvas: 1080x1440
layout_family: vertical
route: adaptive-composite / bridge-hybrid / split-layer
title: "英文原版书 / 原来这样读"
hook: "英语读不下去？先别背单词"
subline: "95%–98% 看得懂，只留一点点新词；不查词典、不硬啃，读着读着就入门"
proof: 真实阅读器截图（三色标记 + 点词查词）+ 生词/在学/已学图例
cta: "完全免费 · 无广告"
text_mode: controlled-typeset
language: zh-Hans
locale: zh-CN
script: Hans
direction: ltr
break_policy: locale-default（语义整行分组，5 字一行，不允许单字下坠）
font: Source Han Serif SC Heavy / Noto Sans SC
color: deep-paper + amber + cream（品牌色优先）
safe_area: 左右 72px 主标题安全边距；关键内容距底部 ≥ 80px
prompt_path: 本文件
image_path: 图片/小红书封面_1080x1440.png
qa_status: pass
thumbnail_check: pass
preview_scale: 25%
manual_review: []
```

**给图片模型的背景提示词（如后续想替换背景时可复用）**

> 深色书桌夜景，暖琥珀色台灯从左上打亮，深棕黑纸面背景，隐约的英文书页与阶梯状光影，极简编辑感，强对比，留出左侧大面积暗部放中文大标题，无文字、无水印、无人物正脸，3:4 竖版。

## 2. 抖音封面

```yaml
case: douyin-cover
platform: douyin
surface: video-cover
ratio: "9:16"
canvas: 1080x1920
layout_family: vertical
route: adaptive-composite / headline-first / split-layer
title: "先测难度 / 再读原版书"
hook: "英语读不下去？"
subline: "可理解输入 · i+1 · 三色标记"
proof: 阅读器三色标记截图 + i+1 圆形贴纸
badge: "完全免费"
text_mode: controlled-typeset
language: zh-Hans
locale: zh-CN
script: Hans
direction: ltr
break_policy: locale-default
safe_area: 顶部 196px 与底部 300px 只放品牌 / 氛围，不承载核心信息；标题与截图位于中间安全区
prompt_path: 本文件
image_path: 图片/抖音封面_1080x1920.png
qa_status: pass
thumbnail_check: pass
preview_scale: 25%
manual_review: []
```

**背景提示词（可选）**

> 深夜学习桌面，深棕黑背景，左上暖琥珀光晕，极简纸面纹理，隐约的 i+1 手写轮廓，强对比、干净、无文字、无人像，9:16 竖版，中间留出大标题与界面卡片的位置。

## 3. B站封面

```yaml
case: bilibili-cover
platform: bilibili
surface: video-cover
ratio: "16:9"
canvas: 1280x720
layout_family: wide
route: adaptive-composite / proof-first / type-over-object
title: "别再死背单词了 / 把英文书读下去"
hook: "可理解输入 · i+1 · 三色标记"
subline: "95%–98% 看得懂，才读得下去。三色标记 · 难度检测 · AI 找书 / 写书"
proof: 真实阅读器界面截图（右侧斜放）+ "¥0 不用注册" 圆形贴纸
pill: "完全免费 · 无广告 · 无内购"
text_mode: controlled-typeset
language: zh-Hans
locale: zh-CN
script: Hans
direction: ltr
break_policy: locale-default
safe_area: 底部 76–120px 留作元数据安全带；右上角不放关键信息（原右上角贴纸已移到截图右下）
prompt_path: 本文件
image_path: 图片/B站封面_1280x720.png
qa_status: pass
thumbnail_check: pass
preview_scale: 25%
manual_review: []
```

**背景提示词（可选）**

> 深色纸面背景，左侧大面积暗部用于标题，右侧展示发光的阅读界面卡片，琥珀色边缘光，编辑设计感，16:9 横版，无文字、无水印、无人物。

## 4. 小红书图文配图（02–07）

统一 `1080×1440`，`vertical`，`adaptive-composite / proof-first`，同一套品牌色与页眉页脚；每页只讲一个功能点：

1. `配图_02_为什么读不下去`：标题「不是你不努力 / 是材料太难了」，用四档难度条解释 i+1，底部公式 `i + 1`。
2. `配图_03_三色标记`：真实阅读器截图 + 生词红 / 在学蓝 / 已学淡三色图例 + 三端共用词库说明。
3. `配图_04_看视频先测难度`：插件在 B站 / YouTube 与英文网页上的真实界面截图 + 三条使用收益。
4. `配图_05_AI找书`：使用真实 AI 找书弹窗截图，保留题材、推荐数量、模型、i+1 可理解度、推荐理由和导入入口；实际推荐结果会随词库、题材、输入内容与模型变化。
5. `配图_06_AI写书`：真实 AI 生成书弹窗截图，去掉多余标注，保证表单文字可读。
6. `配图_07_免费与下载`：¥0、三端形态、GitHub 下载信息与 AI 计费口径。

## 5. 素材授权与来源

- 界面截图、图标来自本项目仓库（用户自有项目）。
- 字体为本机已安装的 `Source Han Serif SC Heavy`、`Noto Sans SC`、`HarmonyOS Sans SC Bold`；发布前如用于商业投放，请确认字体许可。
- 无第三方人物肖像、无第三方品牌 Logo、无未授权图片。
- 插件截图为仓库既有商店演示截图，裁切时已避开旧品牌区；正式发布前建议用 v1.8.2 插件在真实 B站 / YouTube 页面重新截图替换（见质检记录 `manual_review`）。