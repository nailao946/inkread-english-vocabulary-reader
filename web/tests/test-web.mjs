/* Web 端完整性检查：静态资源可达性 + 模块齐备 + 关键能力探测
   用法：先 `python web/tools/serve.py 8647 --no-open`，再 `node web/tests/test-web.mjs` */
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const BASE = process.env.BASE || 'http://127.0.0.1:8647';

const results = [];
const check = (n, c, extra) => results.push((c ? 'PASS' : 'FAIL') + ' ' + n + (extra ? ' | ' + String(extra).slice(0, 160) : ''));

/* 1. index.html 引用的资源全部可达且 MIME 正确 */
const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:src|href)="((?!https?:|#)[^"]+)"/g)].map(m => m[1])
  .filter(u => !u.startsWith('data:') && !u.startsWith('about:'));   /* about:blank 是词典小窗 iframe 的占位 src */
check('index.html 引用资源数 ≥ 15', refs.length >= 15, refs.length + ' 个');

let bad = [];
for (const u of refs) {
  const r = await fetch(BASE + '/' + u);
  await r.text();                       /* 消费响应体，避免 Node 22 undici 复用连接时断言失败 */
  const ct = (r.headers.get('content-type') || '').split(';')[0];
  const okMime = /\.js$/.test(u) ? ct === 'text/javascript' : /\.css$/.test(u) ? ct === 'text/css' : true;
  if (!r.ok || !okMime) bad.push(`${u} → ${r.status} ${ct}`);
}
check('引用资源全部 200 且 MIME 正确', bad.length === 0, bad.join(' ; '));

/* 2. 关键脚本都存在（含本轮新增） */
const need = ['js/util.js', 'js/storage.js', 'js/dict.js', 'js/themes.js', 'js/importers.js',
  'js/translate.js', 'js/ai.js', 'js/vocab.js', 'js/filestore.js', 'js/phrases.js', 'js/reader.js', 'js/settings.js',
  'js/app.js', 'js/desktop-bridge.js', 'js/native-shell.js', 'sw.js', 'manifest.json'];
const missing = [];
for (const f of need) {
  const r = await fetch(BASE + '/' + f);
  await r.text();
  if (!r.ok) missing.push(f + ':' + r.status);
}
check('关键脚本/清单齐全', missing.length === 0, missing.join(','));

/* 3. 桌面桥在纯浏览器下必须"不接管"（避免网页版走错通道） */
const bridge = readFileSync(path.join(ROOT, 'js/desktop-bridge.js'), 'utf8');
check('桌面桥有 chrome.webview 守卫', /if \(!window\.chrome \|\| !window\.chrome\.webview/.test(bridge));
check('桌面桥不维护域名白名单（任意跨域 http/https 均走宿主转发，含官方接口与中转站）',
  !/HOSTS|proxy-allow/.test(bridge) && bridge.indexOf("u.protocol !== 'http:'") >= 0 && bridge.indexOf('__ink: 1') >= 0);

/* 4. 本地服务能力：转发 + 存档（已取消域名白名单） */
try {
  const ping = await (await fetch(BASE + '/__proxy?ping=1')).json();
  check('翻译转发可用', ping.inkproxy === 1, JSON.stringify(ping));
} catch (e) { check('翻译转发可用', false, e.message); }
try {
  const st = await (await fetch(BASE + '/__store/ping')).json();
  check('磁盘存档可用', st.store === 1 && !!st.root, st.root);
} catch (e) { check('磁盘存档可用', false, e.message); }
try {
  const r = await fetch(BASE + '/__proxy?url=' + encodeURIComponent('http://127.0.0.1:1/'));
  await r.text();
  check('转发不再限制域名（自定义中转站可用）', r.status !== 403, 'status=' + r.status);
} catch (e) { check('转发不再限制域名（自定义中转站可用）', false, e.message); }

/* 5. 页面关键结构（书架分组条 / 阅读视图 / 设置挂载点 / 剑桥词典小窗） */
for (const [name, re] of [
  ['书架分组条 #shelfGroups', /id="shelfGroups"/],
  ['书架列表 #shelfList', /id="shelfList"/],
  ['阅读视图 #readingView', /id="readingView"/],
  ['设置挂载点 #settingsMount', /id="settingsMount"/],
  ['剑桥词典小窗 #dictPanel', /id="dictPanel"/],
  ['剑桥词典 iframe #dictFrame', /id="dictFrame"/]
]) check('页面结构：' + name, re.test(html));
check('书架不再有导入格式提示条（dropzone 已删）', html.indexOf('id="dropzone"') < 0 && html.indexOf('class="dropzone"') < 0);
check('词典小窗 iframe 带 sandbox（disable 同源与顶层跳转）',
  /id="dictFrame"[\s\S]{0,200}sandbox="allow-scripts/.test(html) && /sandbox="[^"]*"/.test(html) && !/sandbox="[^"]*allow-same-origin/.test(html));
check('样式含词典小窗抽屉', /\.dict-panel\s*\{/.test(readFileSync(path.join(ROOT, 'css/app.css'), 'utf8')));

/* 6. 新版前端代码已就位（分组框 / 难度统计 / 图标选择） */
const readerSrc = readFileSync(path.join(ROOT, 'js/reader.js'), 'utf8');
check('reader 含分组文件夹卡渲染', readerSrc.indexOf('_folderCellHtml') >= 0);
check('reader 含难度评估（阶梯阅读法）', readerSrc.indexOf('levelOf') >= 0 && readerSrc.indexOf('i+1 理想区') >= 0);
check('reader 含分组图标选择', readerSrc.indexOf('GROUP_ICONS') >= 0 && readerSrc.indexOf('openGroupDialog') >= 0);
check('reader 含词频统计', readerSrc.indexOf('computeBookStats') >= 0);
check('reader 含剑桥词典小窗逻辑（走本地转发）',
  readerSrc.indexOf('dictionary.cambridge.org') >= 0 &&
  readerSrc.indexOf('dict: {') >= 0 &&
  readerSrc.indexOf('__proxy?url=') >= 0);
const css = readFileSync(path.join(ROOT, 'css/app.css'), 'utf8');
check('样式含分组文件夹卡与加粗进度条', css.indexOf('.folder-cell') >= 0 && /\.book-prog \{[^}]*height: 8px/.test(css));
check('卡片信息行固定高度（对齐）', /\.book-title \{[^}]*height: 2\.8em/.test(css) && /\.book-author \{[^}]*height: 1\.35em/.test(css));

/* 6b. 本轮改动：统计去重口径 / 词组连线 / 目录按钮不再压住左翻页 / 帮助文案配色 */
const utilSrc = readFileSync(path.join(ROOT, 'js/util.js'), 'utf8');
check('词组识别在 util 里（词形还原后匹配短语动词 + 小品词）',
  utilSrc.indexOf('IR.phraseLen') >= 0 && utilSrc.indexOf('PHRASAL_VERBS') >= 0 && utilSrc.indexOf('PHRASE_PARTICLES') >= 0);
check('统计按【不同单词】去重（100 个 the 只算 1 个）',
  readerSrc.indexOf('_seenKeys') >= 0 && readerSrc.indexOf('按【不同单词】') >= 0);
check('高频词只统计未学 / 生词本 / 在学（已学不进榜）',
  /filter\(e => e\.status !== 'known'\)/.test(readerSrc));
check('词组整组一条不断的线（.ph，组内词不再各自画线）',
  /\.article \.ph \{[\s\S]{0,200}text-decoration: underline dotted/.test(css) &&
  /\.article \.ph \.w-unknown[\s\S]{0,80}text-decoration: none/.test(css));
check('目录按钮移到左下（不再与左翻页按钮重叠）',
  /\.toc-fab \{[\s\S]{0,120}bottom: 22px/.test(css) && !/\.toc-fab \{[\s\S]{0,120}top: 50%/.test(css));
check('翻页页高跟窗口走（dvh + resize 重排分页）',
  css.indexOf('calc(100dvh - 175px)') >= 0 &&
  readerSrc.indexOf('_repaginate') >= 0 && readerSrc.indexOf("addEventListener('resize'") >= 0);
check('申请 Key 帮助文案不再用深蓝（走主题副色 --accent-2）',
  /\.api-help-body a \{[\s\S]{0,200}var\(--accent-2\)/.test(css) &&
  /\.api-help-body code \{[\s\S]{0,160}var\(--accent-2\)/.test(css) &&
  css.indexOf('--bg-sunken') < 0);

/* 6c. 第 7 轮改动：四宫格文件夹卡 / 模式与进度记忆 / 数据驱动词组 / 词组翻译 / 段落翻译 */
const phrasesSrc = readFileSync(path.join(ROOT, 'js/phrases.js'), 'utf8');
check('分组文件夹卡固定 2×2 四宫格（不足补空位）',
  /while \(slots\.length < 4\)/.test(readerSrc) && /\.folder-tile\.empty \{/.test(css));
check('阅读模式可记忆（book.mode / _applyMode 走记忆值）',
  readerSrc.indexOf("book.mode === 'page'") >= 0 && readerSrc.indexOf('currentBook.mode = this.mode') >= 0);
check('阅读进度可记忆（段落锚点 bi + 百分比兜底）',
  readerSrc.indexOf('_restoreScroll') >= 0 && readerSrc.indexOf('_gotoBi') >= 0 &&
  readerSrc.indexOf('_topBi') >= 0 && readerSrc.indexOf('currentBook.bi = bi') >= 0);
check('词组识别数据驱动：词典词组索引 js/phrases.js',
  html.indexOf('js/phrases.js') >= 0 &&
  phrasesSrc.indexOf('IR.phrases') >= 0 &&
  phrasesSrc.indexOf('function match') >= 0 && phrasesSrc.indexOf('function get') >= 0);
check('词组识别：词典索引优先 + 启发式兜底（IR.phraseMatch）',
  utilSrc.indexOf('IR.phraseMatch') >= 0 && /IR\.phrases\.match\(items, i\)/.test(utilSrc) &&
  readerSrc.indexOf('IR.phraseMatch(items, i)') >= 0);
check('词组带基形（data-phk），点词组直接翻译整组',
  /'data-phk': base/.test(readerSrc) && readerSrc.indexOf('_openPhrasePopup') >= 0 &&
  /IR\.phrases\.get\(k\)/.test(readerSrc));
check('每段末尾有「译」按钮 + 段落翻译句行显示',
  readerSrc.indexOf("class: 'para-tr'") >= 0 && readerSrc.indexOf('toggleParaTrans') >= 0 &&
  readerSrc.indexOf('_translateParagraph') >= 0 && readerSrc.indexOf('_sentHtml') >= 0 &&
  /\.para-trans \{/.test(css) && /\.para-trans \.pt-line \{ display: block/.test(css));
check('Service Worker 预缓存词组索引并已升版',
  /CACHE_VERSION = 'inkladder-v\d+'/.test(readFileSync(path.join(ROOT, 'sw.js'), 'utf8')) &&
  readFileSync(path.join(ROOT, 'sw.js'), 'utf8').indexOf('./js/phrases.js') >= 0);
/* 词组数据本体（dict/phrases.js）：可加载、有量、含经典词组 */
try {
  const r = await fetch(BASE + '/dict/phrases.js');
  const txt = await r.text();
  const obj = JSON.parse(txt.replace(/^window\.IR_PHRASES=/, '').replace(/;\s*$/, ''));
  const n = Object.keys(obj).length;
  check('词组数据可用（2 万+ 条，含 tear down / in spite of）',
    r.ok && n > 20000 && obj['tear down'] && obj['in spite of'],
    'n=' + n + ' tear down=' + obj['tear down']);
} catch (e) { check('词组数据可用（2 万+ 条，含 tear down / in spite of）', false, e.message); }

/* 6d. 第 8 轮改动：返回书架收起翻页控件 / 右键分组可管理 / 设置页悬浮 tab 栏 */
const settingsSrc = readFileSync(path.join(ROOT, 'js/settings.js'), 'utf8');
check('返回书架把翻页控件一并收起（页码 / 划词按钮 / 弹窗），左右翻页箭头已取消',
  /showShelf\(\) \{[\s\S]{0,900}#pageIndicator'\)\.hidden = true[\s\S]{0,220}#selTransBtn'\)\.hidden = true/.test(readerSrc) &&
  /showShelf\(\) \{[\s\S]{0,900}dict\.close\(\)/.test(readerSrc) &&
  html.indexOf('id="pageNav"') < 0 && html.indexOf('id="btnPrevPage"') < 0 && html.indexOf('id="btnNextPage"') < 0 &&
  readerSrc.indexOf("querySelector('#pageNav')") < 0 && /addEventListener\('wheel'/.test(readerSrc));
check('右键分组文件夹卡 → 打开分组管理（重命名 / 图标 / 删除）',
  /oncontextmenu[\s\S]{0,300}cell\.dataset\.goto[\s\S]{0,80}openGroupDialog\('edit', cell\.dataset\.goto\)/.test(readerSrc));
check('设置页有左侧悬浮 tab 栏（6 个分区锚点 + 点击跳转 + 滚动高亮）',
  settingsSrc.indexOf('.settings-tabs') >= 0 && settingsSrc.indexOf('_bindSettingTabs') >= 0 &&
  (settingsSrc.match(/data-sec="/g) || []).length >= 6 &&
  settingsSrc.indexOf('scrollIntoView') >= 0 && settingsSrc.indexOf("classList.toggle('active'") >= 0 &&
  /\.settings-tabs \{[\s\S]{0,200}position: sticky/.test(css) &&
  /\.settings-body \.settings-section \{ scroll-margin-top/.test(css) &&
  html.indexOf('settingsMount') >= 0);
check('设置 tab 高亮「滚到底即末区」（末尾内容不足一屏时最后一个 tab 也能亮）',
  /atBottom/.test(settingsSrc) && /secs\.length - 1/.test(settingsSrc));

/* 6e. 第 9 轮改动：词组「分开看」点 chip 切单词弹窗 / 剑桥词典反广告墙 */
const REPO = path.join(__dirname, '..', '..');
const servePy = readFileSync(path.join(ROOT, 'tools/serve.py'), 'utf8');
const localServerSrc = readFileSync(path.join(REPO, 'wpf/LocalServer.cs'), 'utf8');
check('词组「分开看」点 chip：阻止冒泡 + 传播路径兜底（不被自身点击误关）',
  /action === 'w'[\s\S]{0,500}e\.stopPropagation\(\)/.test(readerSrc) &&
  /composedPath\(\)\.includes\(popup\)/.test(readerSrc) &&
  readerSrc.indexOf('_anchorRect') >= 0);
check('词组「分开看」chip 目标已脱离 DOM 时按 data-w 回找',
  /dataset\.w[\s\S]{0,220}querySelector\('\.article \.w\[data-w=/.test(readerSrc));
check('反广告墙：属性级剥离广告检测脚本（html-load / polarbyte）',
  servePy.indexOf('AD_DETECT_HOSTS') >= 0 && /'html-load\.com'/.test(servePy) && /'polarbyte\.com'/.test(servePy) &&
  servePy.indexOf('def strip_ad_detect') >= 0 && servePy.indexOf('data-inkread-blocked') >= 0);
check('反广告墙：注入兜底脚本（storage 垫片 + 文案特征摘墙 + 恢复滚动）',
  servePy.indexOf('def inject_defuser') >= 0 && servePy.indexOf('AD_DEFUSER_JS') >= 0 &&
  servePy.indexOf('def prepare_embedded_page') >= 0);
check('桌面版 LocalServer.cs 同步了反广告墙实现（与 serve.py 等价）',
  localServerSrc.indexOf('AdDetectHosts') >= 0 && localServerSrc.indexOf('StripAdDetect') >= 0 &&
  localServerSrc.indexOf('InjectDefuser') >= 0 && localServerSrc.indexOf('PrepareEmbeddedPage') >= 0 &&
  /PrepareEmbeddedPage\(Encoding\.UTF8\.GetString\(body\), uri\.Host\)/.test(localServerSrc));
/* 剑桥词典经本地代理：广告检测脚本 src 应被中和、兜底脚本应注入、根相对链接应改写 */
try {
  const r = await fetch(BASE + '/__proxy?url=' + encodeURIComponent('https://dictionary.cambridge.org/dictionary/english/test'));
  const t = await r.text();
  const adSrc = (t.match(/<script[^>]*\bsrc\s*=\s*["'][^"']*(?:html-load|polarbyte)/gi) || []).length;
  check('剑桥词典经代理：无广告检测脚本 src + 已注入兜底脚本 + 广告域属性已中和',
    r.ok && adSrc === 0 && t.indexOf('data-inkread="defuser"') >= 0 && t.indexOf('data-inkread-blocked') >= 0,
    'status=' + r.status + ' adSrc=' + adSrc + ' defuser=' + (t.indexOf('data-inkread="defuser"') >= 0));
} catch (e) { check('剑桥词典经代理：无广告检测脚本 src + 已注入兜底脚本 + 广告域属性已中和', false, e.message); }

/* 7. 设置页挂载冒烟：settings.js 的 mount() 必须不抛错且关键结构齐全
   （防回归：曾在真机报 "extra is not defined" 而测试全绿——本节补上这层覆盖） */
{
  globalThis.window = globalThis;
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  const fakeEl = () => ({
    innerHTML: '', textContent: '', value: '', type: 'text', className: '', dataset: {}, style: {},
    addEventListener() {}, appendChild() {}, removeChild() {}, querySelector: () => fakeEl(), querySelectorAll: () => [],
    classList: { add() {}, remove() {}, toggle() {} }, closest: () => null, parentElement: null
  });
  globalThis.document = {
    documentElement: { dataset: {}, style: {} },
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [],
    createElement: () => fakeEl(), body: fakeEl()
  };
  const els = {};
  const esc = v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const IR = globalThis.IR = {
    $: (sel) => els[sel] || (els[sel] = fakeEl()),
    $$: () => [],
    el: () => fakeEl(),
    esc,
    THEMES: [{ id: '0', name: '纸墨', desc: '默认', swatch: {} }],
    applyTheme() {}, toast() {},
    KEY_ACTIONS: [
      { id: 'prevPage', name: '上一页', desc: '翻页模式 · 上一页', def: 'ArrowLeft' },
      { id: 'nextPage', name: '下一页', desc: '翻页模式 · 下一页', def: 'ArrowRight' }
    ],
    keys: {
      normalize: k => (k == null ? '' : k),
      defaults: () => ({ prevPage: 'ArrowLeft', nextPage: 'ArrowRight' }),
      config: () => ({ prevPage: 'ArrowLeft', nextPage: 'ArrowRight' }),
      label: k => k, actionFor: () => '', isTyping: () => false
    },
    tts: { voices: [], speak() {} },
    filestore: { ready: false, probe: async () => false, storeNow: async () => ({}), restore: async () => ({}), list: async () => [] },
    settings: {
      data: {
        theme: '0', colors: null, tts: { voiceURI: '', rate: 0.9, autoSpeak: true }, storageDir: '', reader: {},
        api: {
          engine: 'auto',
          youdao: { key: '', apiKeys: '', secret: '' },
          tencent: { secretId: '', secretKey: '', region: 'ap-guangzhou' },
          aliyun: { apiKey: '', model: '' },
          alimt: { accessKeyId: '', accessKeySecret: '', edition: 'general', scene: 'social' },
          volcano: { apiKey: '', model: '' },
          volmt3: { apiKey: '', resourceId: 'volc.speech.mt' },
          volmt: { accessKeyId: '', accessKeySecret: '' },
          deepl: { apiKey: '' }, ms: { apiKey: '', region: '' }, libre: { url: '', apiKey: '' },
          proxy: { on: false, url: '' }
        }
      },
      save() {}
    },
    translate: {
      AUTO_ENGINES: ['youdao', 'aliyun', 'alimt', 'volcano', 'volmt3', 'volmt', 'deepl', 'ms', 'libre', 'tencent'],
      localProxyAvailable: async () => false
    }
  };
  const mountEl = fakeEl();
  try {
    eval(readFileSync(path.join(ROOT, 'js/settings.js'), 'utf8'));
    IR.settingsPage.mount(mountEl);
    check('设置页 mount 不抛错', true);
  } catch (e) {
    check('设置页 mount 不抛错', false, e.message);
  }
  const src = mountEl.innerHTML;
  check('设置页含默认引擎下拉与 8+ 引擎选项', /data-engine/.test(src) && (src.match(/<option value="/g) || []).length >= 12);
  check('设置页含 alimt 版本切换与场景下拉', src.indexOf('data-api-in="alimt.edition"') >= 0 && src.indexOf('data-api-in="alimt.scene"') >= 0);
  check('设置页含 volmt3 卡片（API Key + 资源 ID）',
    src.indexOf('data-card="volmt3"') >= 0 && src.indexOf('data-api-in="volmt3.apiKey"') >= 0 && src.indexOf('data-api-in="volmt3.resourceId"') >= 0);
  check('默认引擎下拉含 volmt3 选项', src.indexOf('<option value="volmt3"') >= 0);
  check('设置页含密码显隐控件', src.indexOf('data-pw-eye') >= 0);
  check('设置页含自动模式排序 UI', src.indexOf('data-order-list') >= 0 && src.indexOf('data-order-reset') >= 0);
  const orderHtml = els['[data-order-list]'] ? els['[data-order-list]'].innerHTML : '';
  const names = [...orderHtml.matchAll(/order-name">([^<]+)</g)].map(m => m[1]);
  check('排序列表渲染 10 个引擎且腾讯垫底', names.length === 10 && names[names.length - 1] === '腾讯云 TMT', names.join(','));
  check('排序行含上移/下移按钮', (orderHtml.match(/data-order-up/g) || []).length === 10 && (orderHtml.match(/data-order-down/g) || []).length === 10);
  check('分组标题显示已配置计数', src.indexOf('api-group-count') >= 0);

  /* 云同步与备份（v0.8.0）：只有一个大类、只留导入/导出两个备份按钮、存档目录折叠默认收起并自动保存 */
  check('设置页合并为「云同步与备份」单一分区（无旧 data 分区）', src.indexOf('data-sec="storage"') >= 0 && src.indexOf('class="panel settings-section" data-sec="data"') < 0 && /云同步与备份/.test(src));
  const setSrc = readFileSync(path.join(ROOT, 'js', 'settings.js'), 'utf8');
  check('全量备份只保留「导出备份 / 导入备份」两个按钮', /data-act="export"/.test(setSrc) && /data-act="import-bk"/.test(setSrc) && !/data-store-(save|open|now|merge|restore)|data-act="export-config"/.test(setSrc));
  check('存档目录折叠默认收起（details 无 open），包含目录输入与状态说明', /<details class="store-details" data-store-details>\s*<summary>/.test(setSrc) && /data-store-dir/.test(setSrc) && /data-store-status/.test(setSrc));
  check('存档目录输入 change/失焦自动保存（不再单独设保存按钮）', /storeDirEl\.addEventListener\('change'[\s\S]{0,160}s\.storageDir\s*=/.test(setSrc));
  const fsSrc = readFileSync(path.join(ROOT, 'js', 'filestore.js'), 'utf8');
  check('filestore 暴露 mergeVocab（按 updatedAt 双向合并）', /async mergeVocab\s*\(\)/.test(fsSrc) && /updatedAt/.test(fsSrc));
  check('filestore.restore 改为「每次都双向合并」而非「本地为空才还原」',
    /const mv = await this\.mergeVocab\(\)/.test(fsSrc));
  const appSrc = readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
  check('app 启动提示含「写回存档」', /写回存档/.test(appSrc));
}

/* 7. 大模型导入 / AI 翻译 / AI 找书 / AI 生成书 / 新品牌 */
{
  const aiSrc = readFileSync(path.join(ROOT, 'js', 'ai.js'), 'utf8');
  const settingsSrc = readFileSync(path.join(ROOT, 'js', 'settings.js'), 'utf8');
  const readerSrc = readFileSync(path.join(ROOT, 'js', 'reader.js'), 'utf8');
  const serveSrc = readFileSync(path.join(ROOT, 'tools', 'serve.py'), 'utf8');
  const localSrc = readFileSync(path.join(ROOT, '..', 'wpf', 'LocalServer.cs'), 'utf8');
  check('设置页新增「大模型」分区与导入按钮', /data-sec="llm"/.test(settingsSrc) && settingsSrc.indexOf('data-ai-add') >= 0 &&
    settingsSrc.indexOf('＋ 导入大模型') >= 0 && settingsSrc.indexOf('data-ai-active') >= 0);
  check('大模型弹窗含服务商/调用协议/Base URL/API Key/模型刷新(⟳)/上下文窗口/创作策略多选与查看编辑',
    ['data-ai-f="name"', 'data-ai-f="provider"', 'data-ai-f="protocol"', 'data-ai-f="baseUrl"', 'data-ai-f="apiKey"',
      'data-ai-f="model"', 'data-ai-refresh', '⟳', 'data-ai-f="contextWindow"', 'data-ai-strategy-chips', 'data-ai-strategy-manage', 'data-ai-strategy-panel'].every(k => settingsSrc.indexOf(k) >= 0));
  check('ai.js 内置多服务商与三协议 + 13 项预设', aiSrc.indexOf("id: 'deepseek'") >= 0 && aiSrc.indexOf("id: 'anthropic'") >= 0 &&
    aiSrc.indexOf("id: 'gemini'") >= 0 && aiSrc.indexOf("protocol: 'anthropic'") >= 0 && aiSrc.indexOf('STRATEGIES') >= 0);
  check('ai.js 支持自动获取模型列表（/models + Gemini）', aiSrc.indexOf('/models') >= 0 && aiSrc.indexOf('supportedGenerationMethods') >= 0);
  check('段落末尾同时有「译」与同尺寸「AI」按钮', readerSrc.indexOf("class: 'para-tr'") >= 0 &&
    /class: 'para-tr para-ai'/.test(readerSrc) && readerSrc.indexOf('_translateParagraphAi') >= 0 &&
    readerSrc.indexOf('IR.ai.translate(text)') >= 0);
  check('阅读器找书弹窗含「站点搜索 / AI 找书」双标签与内置公版工具', readerSrc.indexOf('data-ftab="ai"') >= 0 &&
    readerSrc.indexOf('AI 推荐下一本书') >= 0 && aiSrc.indexOf('gutendex.com') >= 0 && aiSrc.indexOf('openlibrary.org') >= 0 &&
    aiSrc.indexOf('importGutenberg') >= 0);
  check('书架「AI 生成书」按钮位于「导入电子书」左侧且弹窗字段齐全',
    /id="btnAiBook"[^>]*>✨ AI 生成书<\/button>\s*<button id="btnImportBook"/.test(html) &&
    readerSrc.indexOf('openAiBookDialog') >= 0 && ['data-aib-genre', 'data-aib-theme', 'data-aib-outline', 'data-aib-words', 'data-aib-difficulty'].every(k => readerSrc.indexOf(k) >= 0));
  check('AI 生成书按章节生成并带词库画像/创作策略/i+1', aiSrc.indexOf('generateBook(') >= 0 &&
    aiSrc.indexOf('difficultyText') >= 0 && aiSrc.indexOf('vocabProfile(') >= 0 && aiSrc.indexOf('strategyPrompt(') >= 0);
  check('本地转发已取消域名白名单（仅保留 http/https 校验，兼容中转站）',
    serveSrc.indexOf('url 不在白名单内') < 0 && serveSrc.indexOf('仅允许 http/https') >= 0 &&
    localSrc.indexOf('url 缺失或不在白名单内') < 0 && localSrc.indexOf('仅支持 http/https') >= 0);
check('大模型创作策略支持多选、查看编辑与自定义（ai.js + settings.js）',
    aiSrc.indexOf('strategies()') >= 0 && aiSrc.indexOf('saveStrategy(') >= 0 && aiSrc.indexOf('addStrategy(') >= 0 &&
    aiSrc.indexOf('strategyIds(') >= 0 && readFileSync(path.join(ROOT, 'js/settings.js'), 'utf8').indexOf('data-ai-strategy-chips') >= 0 &&
    readFileSync(path.join(ROOT, 'js/settings.js'), 'utf8').indexOf('data-strat-edit') >= 0);
  check('品牌已更名为「墨阶 InkLadder」且 PWA 图标为新版',
    html.indexOf('墨阶 InkLadder') >= 0 && html.indexOf('墨读') < 0 &&
    readFileSync(path.join(ROOT, 'manifest.json'), 'utf8').indexOf('墨阶') >= 0 &&
    readFileSync(path.join(ROOT, 'sw.js'), 'utf8').indexOf('inkladder-v') >= 0);
  const icoPath = path.join(ROOT, '..', 'wpf', 'Assets', 'InkLadder.ico');
  check('WPF exe 图标 InkLadder.ico 存在且 csproj 引用', readFileSync(icoPath).length > 10000 &&
    readFileSync(path.join(ROOT, '..', 'wpf', 'InkLadder.csproj'), 'utf8').indexOf('Assets\\InkLadder.ico') >= 0);
}

console.log(results.join('\n'));
console.log('FAILS=' + results.filter(r => r.startsWith('FAIL')).length + '/' + results.length);
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
