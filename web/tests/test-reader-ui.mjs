/* 真机无头 Edge E2E：阅读页翻页箭头归属 / 自定义快捷键 / EPUB 图片显示
   用法：node web/tests/test-reader-ui.mjs
   依赖：Python（serve.py）、Edge；全程临时 profile 与临时存档目录，不碰真实数据。 */
import { spawn, spawnSync } from 'child_process';
import { writeFileSync, rmSync, mkdtempSync } from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9248, SRV = 8670;
const TMP = mkdtempSync(path.join(os.tmpdir(), 'inkladder-reader-e2e-'));
const PROFILE = path.join(TMP, 'profile');
const SANDBOX = path.join(TMP, 'store');

/* Windows 上 msedge 启动器会另起真正的浏览器进程，edge.kill() 杀不到；按调试端口命令行精确清理，
   否则残留的无头 Edge 会一直占着调试端口，下次运行连到旧页面导致误报/超时 */
const killEdgeOnPort = () => {
  if (process.platform !== 'win32') return;
  try {
    spawnSync('powershell', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'msedge.exe' -and $_.CommandLine -match '--remote-debugging-port=${PORT}' -and $_.CommandLine -match '--headless=new' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
      { stdio: 'ignore' });
  } catch (e) {}
};
killEdgeOnPort();
const server = spawn(process.env.PY || 'python', [path.join(ROOT, 'web/tools/serve.py'), String(SRV), '--no-open'], { stdio: 'ignore' });
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--window-size=1280,920', 'about:blank'], { stdio: 'ignore' });
const killAll = () => {
  try { killEdgeOnPort(); } catch (e) {}
  try { edge.kill(); } catch (e) {}
  try { server.kill(); } catch (e) {}
  try { rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
};
process.on('exit', killAll);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = tabs.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) {}
    await sleep(250);
  }
  throw new Error('CDP 超时');
}
const ws = new WebSocket(await getWsUrl());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pend = new Map(); const exceptions = [];
ws.onmessage = ev => {
  const d = JSON.parse(ev.data);
  if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); return; }
  if (d.method === 'Runtime.exceptionThrown') exceptions.push(d.params.exceptionDetails?.exception?.description || d.params.exceptionDetails?.text || 'exception');
};
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const evl = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return '__ERR__ ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
const waitFor = async (expr, timeout = 15000, label = expr) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await evl(expr);
    if (v && v !== '__ERR__' && !String(v).startsWith('__ERR__')) return v;
    await sleep(150);
  }
  throw new Error('等待超时: ' + label);
};
const res = [];
const check = (n, c, extra) => res.push((c ? 'PASS' : 'FAIL') + ' ' + n + (extra !== undefined ? ' | ' + String(extra).slice(0, 180) : ''));
const shoot = async name => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(TMP, name), Buffer.from(s.result.data, 'base64'));
};

await send('Page.enable');
await send('Runtime.enable');
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  try {
    if (location.origin && location.origin.indexOf('http://127.0.0.1:${SRV}') === 0) {
      var raw = localStorage.getItem('ir.settings');
      var s = raw ? JSON.parse(raw) : {};
      s.storageDir = ${JSON.stringify(SANDBOX.replace(/\\/g, '/'))};
      s.ai = { models: [], activeId: '' };
      localStorage.setItem('ir.settings', JSON.stringify(s));
    }
  } catch (e) {}
` });

try {
  await send('Page.navigate', { url: `http://127.0.0.1:${SRV}/index.html` });
  await waitFor("window.IR && IR.reader && document.documentElement.dataset.boot === '1'", 20000, 'app boot');
  await sleep(500);

  /* ---------- 1. 回归：点「词库」再点「阅读」时，翻页箭头不能浮到书架上 ---------- */
  await evl("document.querySelector('#btnDemo').click()");
  await waitFor("!document.querySelector('#readingView').hidden && document.querySelectorAll('.article p').length >= 2", 10000, 'demo open');
  if (await evl("IR.reader.mode !== 'page'")) await evl("document.querySelector('#btnMode').click()");
  await waitFor("IR.reader.mode === 'page' && IR.reader.pageEls && IR.reader.pageEls.length > 0", 5000, 'page mode');
  check('翻页模式下左右翻页箭头按钮已取消（改用快捷键 / 滑动翻页）',
    await evl("!document.querySelector('#pageNav') && !document.querySelector('#btnPrevPage') && !document.querySelector('#btnNextPage')") === true);
  const headInfo = JSON.parse(await evl(`(() => {
    const h = document.querySelector('.reading-head');
    const r = h.getBoundingClientRect();
    const kids = [...h.children].filter(e => e.offsetParent !== null);
    const centers = kids.map(e => { const b = e.getBoundingClientRect(); return Math.round((b.top + b.height / 2) * 10) / 10; });
    const btns = [...document.querySelectorAll('.reading-controls .btn')].map(e => { const b = e.getBoundingClientRect(); return { t: Math.round(b.top), b: Math.round(b.bottom), r: Math.round(b.right) }; });
    return JSON.stringify({ h: Math.round(r.height), centers, btns, sw: h.scrollWidth, cw: h.clientWidth });
  })()`));
  check('PC 阅读页顶部操作栏保持一行（不换行、不压出容器）',
    headInfo.h < 60 && headInfo.sw <= headInfo.cw + 1 && Math.max(...headInfo.centers) - Math.min(...headInfo.centers) <= 4 && headInfo.btns.every(b => Math.abs(b.t - headInfo.btns[0].t) <= 1 && Math.abs(b.b - headInfo.btns[0].b) <= 1),
    JSON.stringify(headInfo));
  /* 翻页模式：阅读框必须完整在视口内（底边不裁切、不被页码压住），顶部图例不被吸附栏覆盖 */
  const fitInfo = JSON.parse(await evl(`(() => {
    const R = s => { const r = document.querySelector(s).getBoundingClientRect(); return { t: +r.top.toFixed(1), b: +r.bottom.toFixed(1) }; };
    const head = R('.reading-head'), legend = R('.reading-legend'), art = R('#article'), ind = R('#pageIndicator');
    return JSON.stringify({ head, legend, art, ind, ih: innerHeight, overflow: getComputedStyle(document.body).overflow });
  })()`));
  check('翻页模式阅读框完整显示：图例不被顶栏压住、底边留在视口内且页码不遮挡',
    fitInfo.legend.t >= fitInfo.head.b - 0.5 && fitInfo.art.t >= fitInfo.legend.b - 0.5 &&
    fitInfo.art.b <= fitInfo.ih && fitInfo.art.b <= fitInfo.ind.t && fitInfo.ind.b <= fitInfo.ih &&
    fitInfo.overflow === 'hidden', JSON.stringify(fitInfo));
  /* 从翻页阅读直接切到设置页：必须解除 body/html 的滚动锁，否则设置页高度再高也滚不动 */
  await evl("document.querySelector('[data-page=\"settings\"]').click(); true");
  await waitFor("document.querySelector('#page-settings').classList.contains('active') && !document.body.classList.contains('reader-paged')");
  await sleep(100);
  const settingsScroll = JSON.parse(await evl(`(() => {
    window.scrollTo(0, 0);
    const vh = innerHeight, h0 = window.scrollY;
    window.scrollTo(0, 500);
    const y = window.scrollY;
    window.scrollTo(0, 0);
    return JSON.stringify({ active: document.querySelector('#page-settings').classList.contains('active'), paged: document.body.classList.contains('reader-paged'),
      bodyOverflow: getComputedStyle(document.body).overflow, htmlOverflow: getComputedStyle(document.documentElement).overflow,
      docH: document.documentElement.scrollHeight, vh, h0, y, indHidden: document.querySelector('#pageIndicator').hidden });
  })()`));
  check('从翻页阅读直接切到设置页：解除整页滚动锁，设置页可以正常滚动',
    settingsScroll.active === true && settingsScroll.paged === false && settingsScroll.bodyOverflow !== 'hidden' &&
    settingsScroll.htmlOverflow !== 'hidden' && settingsScroll.docH > settingsScroll.vh && settingsScroll.y > 0 &&
    settingsScroll.indHidden === true, JSON.stringify(settingsScroll));
  await evl("document.querySelector('[data-page=\"reader\"]').click(); true");
  await waitFor("document.querySelector('#page-reader').classList.contains('active') && document.body.classList.contains('reader-paged') && !document.querySelector('#pageIndicator').hidden");
  await sleep(250);
  const backFit = JSON.parse(await evl(`(() => {
    const a = document.querySelector('#article').getBoundingClientRect();
    const ind = document.querySelector('#pageIndicator'), ir = ind.getBoundingClientRect();
    return JSON.stringify({ active: document.querySelector('#page-reader').classList.contains('active'), paged: document.body.classList.contains('reader-paged'),
      indHidden: ind.hidden, artB: +a.bottom.toFixed(1), indT: +ir.top.toFixed(1), ih: innerHeight, mode: IR.reader.mode });
  })()`));
  check('从设置页切回阅读：翻页模式恢复锁滚，阅读框仍完整在视口内',
    backFit.active === true && backFit.paged === true && backFit.indHidden === false &&
    backFit.mode === 'page' && backFit.artB <= backFit.ih && backFit.artB <= backFit.indT, JSON.stringify(backFit));
  const wlRows = JSON.parse(await evl(`(async () => {
    document.querySelector('#btnWordList').click();
    await new Promise(r => setTimeout(r, 80));
    const rows = [...document.querySelectorAll('.wordlist .wl-row')];
    const out = rows.slice(0, 15).map(row => {
      const box = e => { const b = e.getBoundingClientRect(); return { w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10, r: Math.round(b.right) }; };
      const chip = row.querySelector(':scope > .chip');
      const btns = [...row.querySelectorAll('.v-ops .btn')];
      const wr = box(row);
      return { wordLen: row.querySelector('.wl-word').textContent.length, chip: chip && box(chip), btns: btns.map(box), rowR: wr.r };
    });
    const close = document.querySelector('.modal-close'); if (close) close.click();
    await new Promise(r => setTimeout(r, 40));
    return JSON.stringify(out);
  })()`));
  const wlSizes = new Set(wlRows.map(x => [x.chip && x.chip.w, x.chip && x.chip.h, x.btns.map(b => b.w + 'x' + b.h).join(',')].join('|')));
  const wlRights = new Set(wlRows.map(x => x.chip && x.chip.r));
  check('本篇高频词后三个状态/操作按钮同高同宽且不随单词长度变形',
    wlRows.length >= 3 && wlSizes.size === 1 && wlRights.size === 1 && wlRows.every(x => x.chip && x.chip.h === 24 && x.btns.length === 2 && x.btns.every(b => b.h === 24 && b.r > x.chip.r)),
    JSON.stringify({ rows: wlRows.length, sizes: [...wlSizes], chipRights: [...wlRights], sample: wlRows.slice(0, 3) }));
  await evl("document.querySelector('#btnBackShelf').click()");
  await sleep(300);
  await evl("document.querySelector('[data-page=\"vocab\"]').click()");
  await sleep(200);
  await evl("document.querySelector('[data-page=\"reader\"]').click()");
  await sleep(500);
  const bugState = await evl(`JSON.stringify({ shelf: !document.querySelector('#shelfView').hidden, readingHidden: document.querySelector('#readingView').hidden, navGone: !document.querySelector('#pageNav') && !document.querySelector('#btnPrevPage') && !document.querySelector('#btnNextPage'), indHidden: document.querySelector('#pageIndicator').hidden, mode: IR.reader.mode })`);
  let bs = {}; try { bs = JSON.parse(bugState); } catch (e) {}
  check('点词库再点阅读：书架上不出现翻页控件/页码', bs.shelf === true && bs.readingHidden === true && bs.navGone === true && bs.indHidden === true, bugState);

  /* ---------- 2. 设置 → 快捷键：点击按键框后按 A / D 自动录入 ---------- */
  await evl("document.querySelector('[data-page=\"settings\"]').click()");
  await waitFor("document.querySelector('[data-sec=\"keys\"]') && document.querySelectorAll('[data-key-bind]').length === 2", 8000, 'keys section');
  check('设置页有快捷键分区与两个可改按键框', await evl("document.querySelectorAll('[data-key-bind]').length === 2 && !!document.querySelector('[data-sec=\"keys\"]').textContent.includes('快捷键')") === true);
  await evl(`(() => { document.querySelector('[data-key-bind="prevPage"]').click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); return true; })()`);
  await evl(`(() => { document.querySelector('[data-key-bind="nextPage"]').click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true })); return true; })()`);
  const savedKeys = await evl("JSON.stringify((JSON.parse(localStorage.getItem('ir.settings')).reader || {}).keys || {})");
  check('按 A / D 后自动录入并保存', savedKeys === JSON.stringify({ prevPage: 'a', nextPage: 'd' }) &&
    await evl("document.querySelector('[data-key-bind=\"prevPage\"]').textContent === 'A' && document.querySelector('[data-key-bind=\"nextPage\"]').textContent === 'D'") === true, savedKeys);
  await shoot('01-keybindings.png');

  /* ---------- 3. 用 A / D 翻页，方向键不再翻页 ---------- */
  await evl("document.querySelector('[data-page=\"reader\"]').click()");
  await sleep(250);
  check('阅读模式不再渲染左右翻页箭头按钮', await evl("!document.querySelector('#btnNextPage') && !document.querySelector('#btnPrevPage') && !document.querySelector('#pageNav')") === true);
  const longOpen = await evl(`(async () => {
    await IR.bookStore.put({ id: 'longkeytest', title: 'Long Key Test', author: '', fmt: 'TXT', cover: '', description: '',
      blocks: Array.from({ length: 140 }, (_, i) => ({ t: 'p', text: 'The quiet village lay beneath a wide grey sky and every narrow path carried a small secret. '.repeat(2) + ' Paragraph ' + i })),
      text: '', toc: [], wordCount: 2000, addedAt: Date.now(), progress: 0, mode: 'page' });
    await IR.reader.openBook('longkeytest');
    return true;
  })()`);
  await waitFor("IR.reader.mode === 'page' && IR.reader.pageEls && IR.reader.pageEls.length > 2", 10000, 'long book pages');
  await evl("IR.reader.pageIndex = 1; IR.reader._showPage(); true");
  await evl("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true })); true");
  await sleep(250);
  check('A / D 键可以前后翻页', await evl("IR.reader.pageIndex") === 1, 'index=' + await evl("IR.reader.pageIndex"));
  await evl("IR.reader.pageIndex = 1; IR.reader._showPage(); true");
  await evl("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); true");
  await sleep(200);
  check('改成 A / D 后旧方向键不再触发翻页', await evl("IR.reader.pageIndex") === 1, 'index=' + await evl("IR.reader.pageIndex"));
  await evl(`(() => {
    IR.reader.pageIndex = 1; IR.reader._showPage();
    const a = document.querySelector('#article'); const r = a.getBoundingClientRect();
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 8, clientY: r.top + 200 }));
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.right - 8, clientY: r.top + 200 }));
    return true;
  })()`);
  await sleep(200);
  check('页面内点击左右空白不再翻页（只保留快捷键 / 滑动翻页）', await evl("IR.reader.pageIndex") === 1, 'index=' + await evl("IR.reader.pageIndex"));
  await evl(`(() => {
    IR.reader.pageIndex = 1; IR.reader._showPage();
    document.querySelector('#article').dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }));
    return true;
  })()`);
  await sleep(160);
  check('翻页模式支持鼠标滚轮 / 触控板滑动翻页', await evl("IR.reader.pageIndex") === 2, 'index=' + await evl("IR.reader.pageIndex"));
  /* 进度回归：从书中部打开长书，后台分片把全书排完后，百分比不能因总页数变大而往下掉 */
  const progInfo = await evl(`(async () => {
    const n = 480;
    await IR.bookStore.put({ id: 'progressstab', title: 'Progress Stability', author: '', fmt: 'TXT', cover: '', description: '',
      blocks: Array.from({ length: n }, (_, i) => ({ t: 'p', text: 'Paragraph ' + i + ' ' + 'The quiet village lay beneath a wide grey sky and every narrow path carried a small secret. '.repeat(2) })),
      text: '', toc: [], wordCount: 9600, addedAt: Date.now(), progress: 0.5, mode: 'page', bi: 240 });
    await IR.reader.openBook('progressstab');
    const start = IR.reader._currentProgress();
    const startText = document.querySelector('#readingProgressText').textContent;
    const beforePages = IR.reader.pageEls ? IR.reader.pageEls.length : 0;
    const beforeRendered = IR.reader.rendered;
    for (let t = 0; t < 100 && (IR.reader.rendered < n || (IR.reader.pageEls && IR.reader.pageEls.length === beforePages)); t++) await new Promise(r => setTimeout(r, 80));
    const afterPages = IR.reader.pageEls ? IR.reader.pageEls.length : 0;
    const after = IR.reader._currentProgress();
    const afterText = document.querySelector('#readingProgressText').textContent;
    const saved = +((await IR.bookStore.get('progressstab')) || {}).progress;
    await IR.bookStore.remove('progressstab');
    return JSON.stringify({ start, after, startText, afterText, beforePages, afterPages, beforeRendered, saved, rendered: IR.reader.rendered });
  })()`);
  let pg = {}; try { pg = JSON.parse(progInfo); } catch (e) {}
  check('翻页模式后台分页完成后阅读进度保持稳定（不因总页数变大而倒退）',
    pg.beforeRendered < 480 && pg.afterPages > pg.beforePages && pg.rendered === 480 && pg.start >= 0.48 && pg.start <= 0.56 &&
    pg.after >= 0.48 && pg.after <= 0.56 && Math.abs(pg.after - pg.start) <= 0.03 && pg.saved >= 0.48 && pg.saved <= 0.56, progInfo);
  await evl("IR.reader.pageIndex = 1; IR.reader._showPage(); true");
  await shoot('02-key-page-mode.png');

  /* ---------- 4. EPUB 图片：../images 相对路径 + <a><img> + <svg><image> 在浏览器中显示 ---------- */
  const picInfo = await evl(`(async () => {
    const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('META-INF/container.xml', '<?xml version="1.0"?><container><rootfiles><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    zip.file('OPS/content.opf', '<?xml version="1.0"?><package><metadata><dc:title>Picture Test</dc:title><dc:creator>Tester</dc:creator></metadata><manifest><item id="ch1" href="xhtml/ch1.xhtml" media-type="application/xhtml+xml"/><item id="p1" href="images/pic1.png" media-type="image/png"/><item id="p2" href="images/pic2.png" media-type="image/png"/></manifest><spine><itemref idref="ch1"/></spine></package>');
    zip.file('OPS/xhtml/ch1.xhtml', '<?xml version="1.0"?><html><body><h1>Chapter One</h1><p>First paragraph with an illustration.</p><a href="#f1"><img src="../images/pic1.png" alt="linked figure"/></a><p>Second paragraph.</p><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><image xlink:href="../images/pic2.png" width="10" height="10"/></svg><p>Third paragraph.</p></body></html>');
    zip.file('OPS/images/pic1.png', bytes);
    zip.file('OPS/images/pic2.png', bytes);
    const blob = await zip.generateAsync({ type: 'blob' });
    const file = new File([blob], 'picture-test.epub', { type: 'application/epub+zip' });
    const parsed = await IR.importers.importEpub(file);
    const imgs = parsed.blocks.filter(x => x.t === 'img');
    await IR.reader.importBooks([file]);
    const books = await IR.bookStore.getAll();
    const b = books.find(x => x.title === 'Picture Test');
    if (b) await IR.reader.openBook(b.id);
    return JSON.stringify({ parsedImgs: imgs.length, withData: imgs.filter(x => x.data && x.data.startsWith('data:image/png')).length, found: !!b, fmt: b && b.fmt });
  })()`);
  let pi = {}; try { pi = JSON.parse(picInfo); } catch (e) {}
  check('浏览器导入 EPUB：两张相对路径/SVG 图片都解析成 dataURL', pi.parsedImgs === 2 && pi.withData === 2 && pi.found === true, picInfo);
  await waitFor("document.querySelectorAll('.block-figure img').length === 2 && [...document.querySelectorAll('.block-figure img')].every(i => i.complete && i.naturalWidth > 0)", 10000, 'figures render');
  check('阅读页实际渲染出两张图片（naturalWidth > 0）', await evl("document.querySelectorAll('.block-figure img').length") === 2 &&
    await evl("[...document.querySelectorAll('.block-figure img')].every(i => i.naturalWidth > 0)") === true);
  check('图片块不带翻译按钮（不需要翻译）', await evl("document.querySelectorAll('.block-figure .para-tr').length === 0") === true);
  await shoot('03-epub-images.png');
  if (await evl("IR.reader.mode !== 'page'")) await evl("document.querySelector('#btnMode').click()");
  await waitFor("IR.reader.mode === 'page' && document.querySelectorAll('.reader-page .block-figure img').length === 2", 8000, 'image page mode');
  check('翻页模式下图片仍在页面里且已解码', await evl("[...document.querySelectorAll('.reader-page .block-figure img')].every(i => i.complete && i.naturalWidth > 0)") === true);

  /* 恢复默认快捷键 */
  await evl("document.querySelector('[data-page=\"settings\"]').click()");
  await waitFor("document.querySelector('[data-keys-reset]')", 5000, 'keys reset');
  await evl("document.querySelector('[data-keys-reset]').click()");
  check('恢复默认快捷键可用', await evl("IR.settings.data.reader.keys.prevPage === 'ArrowLeft' && IR.settings.data.reader.keys.nextPage === 'ArrowRight'") === true);

  /* 设置最底部 GitHub 区：仓库/Star 跳转、版本号、检测更新（Release 版本对比） */
  const ghInfo = await evl(`(async () => {
    const secs = [...document.querySelectorAll('.settings-body .settings-section')];
    const sec = document.querySelector('[data-sec="github"]');
    const nav = document.querySelector('.settings-tabs [data-tab="github"]');
    if (!sec) return JSON.stringify({ err: 'no github section' });
    const star = sec.querySelector('.gh-star');
    const bugLink = sec.querySelector('[data-gh-issue="bug"]');
    const featureLink = sec.querySelector('[data-gh-issue="feature"]');
    const qqEl = sec.querySelector('[data-gh-qq]');
    const copyQqBtn = sec.querySelector('[data-gh-copy-qq]');
    const btn = sec.querySelector('[data-gh-check]');
    const status = sec.querySelector('[data-gh-status]');
    const ver = sec.querySelector('[data-gh-ver]').textContent.trim();
    const orig = IR.translate.apiFetch;
    const atom = tag => '<feed><entry><id>tag:github.com,2008:Repository/1/' + tag + '</id><link rel="alternate" type="text/html" href="https://github.com/nailao946/inkread-english-vocabulary-reader/releases/tag/' + tag + '"/></entry></feed>';
    IR.translate.apiFetch = async (url) => {
      if (String(url).includes('/releases.atom')) return { ok: true, status: 200, text: async () => atom('v9.9.9') };
      return { ok: false, status: 403, text: async () => '', json: async () => ({}) };
    };
    btn.click();
    for (let i = 0; i < 80 && !/发现新版本/.test(status.textContent); i++) await new Promise(r => setTimeout(r, 50));
    const newText = status.textContent;
    IR.translate.apiFetch = async (url) => {
      if (String(url).includes('/releases.atom')) return { ok: true, status: 200, text: async () => atom('v0.5.0') };
      return { ok: false, status: 403, text: async () => '', json: async () => ({}) };
    };
    btn.click();
    for (let i = 0; i < 80 && !/已是最新/.test(status.textContent); i++) await new Promise(r => setTimeout(r, 50));
    const latestText = status.textContent;
    IR.translate.apiFetch = async (url) => {
      if (String(url).includes('/releases.atom')) return { ok: false, status: 500, text: async () => '' };
      return { ok: true, status: 200, json: async () => ({ tag_name: 'v9.9.9', html_url: 'https://github.com/nailao946/inkread-english-vocabulary-reader/releases/tag/v9.9.9' }) };
    };
    btn.click();
    for (let i = 0; i < 80 && !/发现新版本/.test(status.textContent); i++) await new Promise(r => setTimeout(r, 50));
    const fallbackText = status.textContent;
    IR.translate.apiFetch = orig;
    return JSON.stringify({ isLast: secs[secs.length - 1] === sec, hasNav: !!nav, starHref: star && star.getAttribute('href'), starTarget: star && star.getAttribute('target'), bugHref: bugLink && bugLink.getAttribute('href'), bugTarget: bugLink && bugLink.getAttribute('target'), featureHref: featureLink && featureLink.getAttribute('href'), featureTarget: featureLink && featureLink.getAttribute('target'), qqText: qqEl && qqEl.textContent.trim(), hasCopyQq: !!copyQqBtn, ver, appVer: 'v' + IR.APP_VERSION, newText, latestText, fallbackText, btnDisabled: btn.disabled });
  })()`);
  let gh = {}; try { gh = JSON.parse(ghInfo); } catch (e) {}
  check('设置最底部有 GitHub 跳转区、Star 支持按钮与当前版本号',
    gh.isLast === true && gh.hasNav === true && gh.starHref === 'https://github.com/nailao946/inkread-english-vocabulary-reader' && gh.starTarget === '_blank' &&
    gh.ver === gh.appVer && gh.ver === 'v0.8.3' && gh.btnDisabled === false, ghInfo);
  check('GitHub 区有提交 Bug / 提交建议按钮与 QQ 交流群号',
    gh.bugHref === 'https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=bug_report.yml' && gh.bugTarget === '_blank' &&
    gh.featureHref === 'https://github.com/nailao946/inkread-english-vocabulary-reader/issues/new?template=feature_request.yml' && gh.featureTarget === '_blank' &&
    gh.qqText === '1125450213' && gh.hasCopyQq === true, ghInfo);
  check('检测更新：优先读 Releases Atom（不受 API 限流），新版本/已是最新/API 兜底均正常',
    /发现新版本/.test(gh.newText || '') && /v9\.9\.9/.test(gh.newText || '') && /已是最新/.test(gh.latestText || '') &&
    /发现新版本/.test(gh.fallbackText || '') && /v9\.9\.9/.test(gh.fallbackText || ''), ghInfo);

  /* ---------- 5. 书架回归：目录按钮不浮到书架 / 分组按阅读顺序 / 右下角词汇悬浮组件 / 长书打开性能 ---------- */
  await evl("document.querySelector('[data-page=\"reader\"]').click()");
  await sleep(250);
  const picId = await evl("(async () => { const bs = await IR.bookStore.getAll(); const b = bs.find(x => x.title === 'Picture Test'); return b ? b.id : ''; })()");
  await evl(`(async () => { await IR.reader.openBook(${JSON.stringify(picId)}); await new Promise(r => setTimeout(r, 200)); return true; })()`);
  await evl("IR.reader.showShelf(); true");
  await sleep(350);
  await evl("document.querySelector('[data-page=\"vocab\"]').click()");
  await sleep(150);
  await evl("document.querySelector('[data-page=\"reader\"]').click()");
  await sleep(350);
  check('有目录的书回到书架 → 词库 → 阅读：书架不浮出目录按钮/侧栏',
    await evl("document.querySelector('#tocFab').hidden === true && document.querySelector('#tocSide').hidden === true && document.querySelector('#shelfView').hidden === false") === true);

  const orderSetup = await evl(`(async () => {
    IR.settings.data.shelf = IR.settings.data.shelf || {};
    IR.settings.data.shelf.groups = [{ id: 'g_test', name: '测试分组', icon: '📚' }];
    const mk = async (id, title, addedAt) => {
      await IR.bookStore.put({ id, title, author: '', fmt: 'TXT', cover: '', description: '', grpId: 'g_test',
        blocks: [{ t: 'h', text: title }, { t: 'p', text: 'A small test paragraph for sorting and reading order. '.repeat(4) }],
        toc: [{ title: title, bi: 0 }], text: '', wordCount: 80, addedAt, progress: 0, mode: 'scroll' });
    };
    await mk('grp_alpha', 'Group Alpha', 3000);
    await mk('grp_beta', 'Group Beta', 2000);
    await mk('grp_gamma', 'Group Gamma', 1000);
    IR.reader.shelfFilter = 'g_test';
    await IR.reader.initShelf();
    return JSON.stringify([...document.querySelectorAll('#shelfList .sg-title')].map(x => x.textContent));
  })()`);
  let ord0 = []; try { ord0 = JSON.parse(orderSetup); } catch (e) {}
  check('分组内初始按导入顺序显示', JSON.stringify(ord0) === JSON.stringify(['Group Alpha', 'Group Beta', 'Group Gamma']), orderSetup);
  await evl("document.querySelector('#shelfList .sg-cell[data-id=\"grp_beta\"]').click(); true");
  await waitFor("!document.querySelector('#readingView').hidden && document.querySelector('#readingTitle').textContent === 'Group Beta'", 8000, 'open beta');
  await evl("document.querySelector('#btnBackShelf').click(); true");
  await waitFor("!document.querySelector('#shelfView').hidden && document.querySelector('#shelfList .sg-title')", 8000, 'back shelf sort');
  const orderAfter = await evl("JSON.stringify([...document.querySelectorAll('#shelfList .sg-title')].map(x => x.textContent))");
  let ord1 = []; try { ord1 = JSON.parse(orderAfter); } catch (e) {}
  check('刚点开的书回到分组后自动排第一（按阅读顺序）', JSON.stringify(ord1) === JSON.stringify(['Group Beta', 'Group Alpha', 'Group Gamma']), orderAfter);

  /* 10. 分组文件夹卡：1/2/5 本书都按固定 2×2 四格展示，格子尺寸一致且只取排最前的 4 本 */
  const gridLayoutInfo = await evl(`(async () => {
    const mk = (id, title, grpId, addedAt, lastOpenedAt) => IR.bookStore.put({
      id, title, author: '', fmt: 'TXT', cover: '', description: '', grpId,
      blocks: [{ t: 'p', text: 'One small paragraph for folder layout test.' }],
      toc: [], text: '', wordCount: 7, addedAt, lastOpenedAt, progress: 0, mode: 'scroll'
    });
    await mk('one_a', 'Only', 'g_one', 100, 100);
    await mk('two_a', 'Yak', 'g_two', 100, 200);
    await mk('two_b', 'Zebra', 'g_two', 200, 100);
    await mk('f_a', 'Alpha', 'g_four', 100, 100);
    await mk('f_b', 'Bravo', 'g_four', 200, 200);
    await mk('f_c', 'Charlie', 'g_four', 300, 300);
    await mk('f_d', 'Delta', 'g_four', 400, 400);
    await mk('f_e', 'Echo', 'g_four', 500, 500);
    IR.settings.data.shelf.groups = [{ id: 'g_one', name: 'One' }, { id: 'g_two', name: 'Two' }, { id: 'g_four', name: 'Four' }];
    IR.reader.shelfFilter = 'all';
    await IR.reader.initShelf();
    const out = {};
    for (const gid of ['g_one', 'g_two', 'g_four']) {
      const cell = document.querySelector('.folder-cell[data-goto="' + gid + '"]');
      const icons = cell ? [...cell.querySelectorAll('.folder-icons > *')] : [];
      const rects = icons.map(el => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
      const ws = rects.map(r => r.w), hs = rects.map(r => r.h);
      const near = (a, b) => Math.abs(a - b) <= 1;
      const equal = rects.length === 4 && near(rects[0].t, rects[1].t) && near(rects[2].t, rects[3].t) &&
        near(rects[0].l, rects[2].l) && near(rects[1].l, rects[3].l) &&
        Math.max(...ws) - Math.min(...ws) <= 1 && Math.max(...hs) - Math.min(...hs) <= 1 &&
        rects[0].t < rects[2].t - 2 && rects[0].l < rects[1].l - 2;
      out[gid] = { n: icons.length, text: icons.map(el => (el.textContent || '').trim()).join(''), equal, w: Math.round(ws[0] || 0), h: Math.round(hs[0] || 0), empty: cell ? cell.querySelectorAll('.folder-tile.empty').length : -1 };
    }
    const allEqual = ['g_one', 'g_two', 'g_four'].every(k => out[k].equal && out[k].n === 4);
    const sameAcross = out.g_one.w === out.g_two.w && out.g_two.w === out.g_four.w && out.g_one.h === out.g_two.h && out.g_two.h === out.g_four.h;
    return JSON.stringify({ out, allEqual, sameAcross });
  })()`);
  let gl = {}; try { gl = JSON.parse(gridLayoutInfo); } catch (e) {}
  check('书架分组文件夹卡：1/2/5 本均为固定 2×2 四格且格子同尺寸不拉伸',
    gl.allEqual === true && gl.sameAcross === true && gl.out && gl.out.g_one.empty === 3 && gl.out.g_two.empty === 2 && gl.out.g_four.empty === 0, gridLayoutInfo);
  check('分组文件夹只展示排最前的 4 本（按最近阅读排序，第 5 本 Alpha 不显示）',
    gl.out && gl.out.g_one.text === 'O' && gl.out.g_two.text === 'YZ' && gl.out.g_four.text === 'EDCB', JSON.stringify(gl.out));

  /* 10b. 已入库单词手动点「翻译」→ 新释义可点击并入词库（保留旧释义） */
  const wordMergeInfo = await evl(`(async () => {
    const old = 'a. 哑的, 不说话的, 无声音的 [医] 哑的';
    await IR.vocab.reload();
    await IR.vocab.mark('dumb', 'Dumb', 'learning', old);
    await IR.bookStore.put({ id: 'popbook', title: 'Popup Test', author: '', fmt: 'TXT', cover: '', description: '',
      blocks: [{ t: 'p', text: 'This is a dumb idea for a very small test.' }], toc: [], text: '', wordCount: 9, addedAt: Date.now(), progress: 0, mode: 'scroll' });
    IR.settings.data.tts.autoSpeak = false;
    await IR.reader.openBook('popbook');
    await new Promise(r => setTimeout(r, 150));
    const span = document.querySelector('.article .w[data-w="dumb"]');
    if (!span) return JSON.stringify({ err: 'no word span' });
    span.click();
    await new Promise(r => setTimeout(r, 100));
    const popup = document.querySelector('#wordPopup');
    if (popup.hidden) return JSON.stringify({ err: 'popup hidden' });
    IR.translate.run = async () => ({ engine: '测试翻译', text: '愚蠢的' });
    popup.querySelector('[data-op="trans"]').click();
    for (let i = 0; i < 40 && !popup.querySelector('.wp-trans-sense'); i++) await new Promise(r => setTimeout(r, 50));
    const btn = popup.querySelector('.wp-trans-sense');
    const btnText = btn ? btn.textContent.trim() : '';
    if (btn) btn.click();
    await new Promise(r => setTimeout(r, 200));
    const e = IR.vocab.cache.find(x => x.word === 'dumb') || await IR.vocabStore.get('dumb');
    const resText = popup.querySelector('.wp-meaning') ? popup.querySelector('.wp-meaning').textContent : '';
    const added = !!(btn && btn.classList.contains('added') && btn.disabled);

    /* 弹窗避让：靠左往右弹、靠右往左弹、靠下往上弹 */
    const measure = anchor => {
      IR.reader._placePopup(popup, anchor);
      const rr = popup.getBoundingClientRect();
      return { l: Math.round(rr.left), r: Math.round(rr.right), t: Math.round(rr.top), b: Math.round(rr.bottom) };
    };
    const vw = innerWidth, vh = innerHeight;
    const posLeft = measure({ left: 4, right: 44, top: 200, bottom: 220, width: 40 });
    const posRight = measure({ left: vw - 50, right: vw - 10, top: 200, bottom: 220, width: 40 });
    const posBottom = measure({ left: 400, right: 440, top: vh - 42, bottom: vh - 22, width: 40 });
    IR.reader._placePopup(popup, popup._anchor);

    /* 鼠标移开弹窗后 1.5 秒自动消失 */
    popup.dispatchEvent(new MouseEvent('mouseleave'));
    await new Promise(r => setTimeout(r, 1700));
    const autoClosed = popup.hidden;

    /* 再次点开同一词：词表和弹窗都要同时显示词典释义 + 并入的翻译释义 */
    span.click();
    await new Promise(r => setTimeout(r, 250));
    const reopened = document.querySelector('#wordPopup');
    const reopenText = reopened.querySelector('.wp-meaning') ? reopened.querySelector('.wp-meaning').textContent : '';
    const e2 = IR.vocab.cache.find(x => x.word === 'dumb') || await IR.vocabStore.get('dumb');
    const storedAfterReopen = e2 ? e2.meaning : '';
    IR.reader._closePopup(reopened);
    IR.reader.showShelf();
    return JSON.stringify({ btnText, meaning: e && e.meaning, hasOld: !!(e && e.meaning.includes('哑的')), hasNew: !!(e && e.meaning.includes('愚蠢的')), resText, added, posLeft, posRight, posBottom, vw, vh, autoClosed, reopenText, storedAfterReopen });
  })()`);
  let wm = {}; try { wm = JSON.parse(wordMergeInfo); } catch (e) {}
  check('已入库单词点「翻译」会重新翻译，且新释义可点击并入词库',
    wm.btnText && wm.btnText.indexOf('愚蠢的') >= 0 && wm.hasOld === true && wm.hasNew === true && wm.added === true &&
    wm.resText.indexOf('哑的') >= 0 && wm.resText.indexOf('愚蠢的') >= 0, wordMergeInfo);
  check('再次点开同一词与词库都同时保留原词典释义和新并入的翻译释义',
    wm.storedAfterReopen.indexOf('哑的') >= 0 && wm.storedAfterReopen.indexOf('愚蠢的') >= 0 &&
    wm.reopenText.indexOf('哑的') >= 0 && wm.reopenText.indexOf('愚蠢的') >= 0, JSON.stringify({ reopenText: wm.reopenText, storedAfterReopen: wm.storedAfterReopen }));
  check('单词弹窗避让：靠左向右弹、靠右向左弹、靠下往上弹且不出视口',
    wm.posLeft && wm.posLeft.l >= 8 && wm.posLeft.l <= 16 &&
    wm.posRight && wm.posRight.r <= wm.vw - 8 && wm.posRight.r >= wm.vw - 16 &&
    wm.posBottom && wm.posBottom.b <= wm.vh - 22 && wm.posBottom.t >= 8, JSON.stringify({ l: wm.posLeft, r: wm.posRight, b: wm.posBottom }));
  check('鼠标移开单词弹窗后约 1.5 秒自动消失', wm.autoClosed === true, JSON.stringify(wm.autoClosed));

  /* 10c. 单词全义翻译 / 右侧 AI 单词翻译按钮 / 「覆盖」按钮清空原释义并锁定 */
  const wordFullInfo = await evl(`(async () => {
    const origRun = IR.translate.run;
    const hadAiWord = !!(IR.ai && IR.ai.translateWord);
    const origAiWord = IR.ai && IR.ai.translateWord;
    const origAiActive = IR.ai && IR.ai.active;
    const hadWordExamples = !!(IR.translate && IR.translate.wordExamples);
    const origWordExamples = IR.translate && IR.translate.wordExamples;
    IR.translate.run = async () => ({ engine: '有道词典', text: 'adj. 洁净的，干净的；无污染的；清白的\\nv. （使）清洁，清理；变干净\\nn. 清洁，清扫，打扫\\nadv. 彻底地，完全地' });
    IR.translate.wordExamples = async () => ({ engine: '有道词典', examples: [
      { en: 'Her house is scrupulously clean.', zh: '她的家干干净净，纤尘不染。' },
      { en: 'That was a pretty dumb thing to do.', zh: '做那样的事太愚蠢了。' }
    ] });
    IR.ai = IR.ai || {};
    IR.ai.active = () => ({ id: 'e2e-model', name: '测试模型' });
    IR.ai.translateWord = async () => ({ engine: 'AI · 测试模型', text: 'n. 小东西\\nv. 变小\\nadj. 微小的' });
    await IR.vocab.reload();
    await IR.vocab.mark('small', 'small', 'learning', 'a. 小的；年幼的');
    IR.settings.data.tts.autoSpeak = false;
    await IR.reader.openBook('popbook');
    await new Promise(r => setTimeout(r, 150));
    const span = document.querySelector('.article .w[data-w="small"]');
    if (!span) return JSON.stringify({ err: 'no small span' });
    span.click();
    await new Promise(r => setTimeout(r, 180));
    const popup = document.querySelector('#wordPopup');
    const cam = popup.querySelector('[data-op="cam"]');
    const aiBtn = popup.querySelector('[data-op="ai-word"]');
    const aiAfterCam = !!(cam && aiBtn && (cam.compareDocumentPosition(aiBtn) & Node.DOCUMENT_POSITION_FOLLOWING));
    const aiBtnText = aiBtn ? aiBtn.textContent.trim() : '';
    popup.querySelector('[data-op="trans"]').click();
    for (let i = 0; i < 40 && !popup.querySelector('.wp-trans-overwrite'); i++) await new Promise(r => setTimeout(r, 50));
    const transBoxText = popup.querySelector('.wp-trans') ? popup.querySelector('.wp-trans').textContent : '';
    const senses = popup.querySelectorAll('.wp-trans-sense').length;
    const ov = popup.querySelector('.wp-trans-overwrite');
    const ovExists = !!ov && ov.textContent.trim() === '覆盖';
    if (ov) ov.click();
    await new Promise(r => setTimeout(r, 250));
    let e = IR.vocab.cache.find(x => x.word === 'small') || await IR.vocabStore.get('small');
    const meanAfterOverwrite = popup.querySelector('.wp-meaning') ? popup.querySelector('.wp-meaning').textContent : '';
    const overwriteStored = e ? e.meaning : '';
    const locked1 = !!(e && e.meaningLocked);
    const hasOldAfterOverwrite = overwriteStored.indexOf('年幼的') >= 0;

    /* 关掉重开：已覆盖的释义不能被离线词典旧释义重新并回来 */
    IR.reader._closePopup(popup);
    span.click();
    await new Promise(r => setTimeout(r, 300));
    const popup2 = document.querySelector('#wordPopup');
    const reopenText = popup2.querySelector('.wp-meaning') ? popup2.querySelector('.wp-meaning').textContent : '';
    const reopenStored = (IR.vocab.cache.find(x => x.word === 'small') || {}).meaning || '';

    /* AI 单词翻译：复用同一个结果框，可再次覆盖 */
    popup2.querySelector('[data-op="ai-word"]').click();
    for (let i = 0; i < 40 && !/AI · 测试模型/.test(popup2.querySelector('.wp-trans').textContent); i++) await new Promise(r => setTimeout(r, 50));
    const aiTransText = popup2.querySelector('.wp-trans').textContent;
    const ov2 = popup2.querySelector('.wp-trans-overwrite');
    if (ov2) ov2.click();
    await new Promise(r => setTimeout(r, 250));
    const e2 = IR.vocab.cache.find(x => x.word === 'small') || await IR.vocabStore.get('small');
    const aiStored = e2 ? e2.meaning : '';
    const locked2 = !!(e2 && e2.meaningLocked);

    /* 例句按钮：位于 AI 单词翻译右侧，点击展开常见例句，再点收起 */
    const aiBtn2 = popup2.querySelector('[data-op="ai-word"]');
    const exBtn = popup2.querySelector('[data-op="examples"]');
    const exAfterAi = !!(aiBtn2 && exBtn && (aiBtn2.compareDocumentPosition(exBtn) & Node.DOCUMENT_POSITION_FOLLOWING));
    const exBtnText = exBtn ? exBtn.textContent.trim() : '';
    const exBox = popup2.querySelector('[data-examples]');
    const exHiddenBefore = !!(exBox && exBox.hidden);
    if (exBtn) exBtn.click();
    for (let i = 0; i < 40 && !/scrupulously clean/.test(exBox ? exBox.textContent : ''); i++) await new Promise(r => setTimeout(r, 50));
    const exShown = !!(exBox && !exBox.hidden);
    const exText = exBox ? exBox.textContent : '';
    const exBtnOn = !!(exBtn && exBtn.classList.contains('on'));
    if (exBtn) exBtn.click();
    await new Promise(r => setTimeout(r, 80));
    const exHiddenAfter = !!(exBox && exBox.hidden);

    IR.translate.run = origRun;
    if (hadAiWord) IR.ai.translateWord = origAiWord; else delete IR.ai.translateWord;
    if (origAiActive) IR.ai.active = origAiActive;
    if (hadWordExamples) IR.translate.wordExamples = origWordExamples; else delete IR.translate.wordExamples;
    IR.reader._closePopup(popup2);
    IR.reader.showShelf();
    return JSON.stringify({ aiAfterCam, aiBtnText, transBoxText, senses, ovExists, meanAfterOverwrite, overwriteStored, locked1, hasOldAfterOverwrite, reopenText, reopenStored, aiTransText, aiStored, locked2, exAfterAi, exBtnText, exHiddenBefore, exShown, exText, exBtnOn, exHiddenAfter });
  })()`);
  let wf = {}; try { wf = JSON.parse(wordFullInfo); } catch (e) {}
  check('翻译结果展示多个词性全部义项，每条可点击，右上角有「覆盖」小按钮',
    wf.ovExists === true && wf.senses >= 3 && /adj\./.test(wf.transBoxText || '') && /v\./.test(wf.transBoxText || '') && /n\./.test(wf.transBoxText || '') && /adv\./.test(wf.transBoxText || ''), wordFullInfo);
  check('点「覆盖」用全部词典义项完全替换词库原释义（旧释义清空且重开不复现）',
    wf.locked1 === true && wf.hasOldAfterOverwrite === false && /adj\./.test(wf.overwriteStored || '') && /adv\./.test(wf.overwriteStored || '') &&
    wf.meanAfterOverwrite.indexOf('年幼的') < 0 && wf.reopenText.indexOf('年幼的') < 0 && wf.reopenStored.indexOf('年幼的') < 0, wordFullInfo);
  check('剑桥词典右侧有「AI 单词翻译」按钮，可翻译并覆盖词库释义',
    wf.aiAfterCam === true && wf.aiBtnText === 'AI 单词翻译' && /AI · 测试模型/.test(wf.aiTransText || '') &&
    /n\. 小东西/.test(wf.aiTransText || '') && /v\. 变小/.test(wf.aiTransText || '') &&
    wf.aiStored === 'n. 小东西\nv. 变小\nadj. 微小的' && wf.locked2 === true, wordFullInfo);
  check('「AI 单词翻译」右侧有「例句」按钮，点击展开常见双语例句并可收起',
    wf.exAfterAi === true && wf.exBtnText === '例句' && wf.exHiddenBefore === true && wf.exShown === true && wf.exBtnOn === true &&
    /scrupulously clean/.test(wf.exText || '') && /干干净净/.test(wf.exText || '') && /做那样的事太愚蠢了/.test(wf.exText || '') &&
    wf.exHiddenAfter === true, JSON.stringify({ exAfterAi: wf.exAfterAi, exBtnText: wf.exBtnText, exHiddenBefore: wf.exHiddenBefore, exShown: wf.exShown, exText: (wf.exText || '').slice(0, 160), exBtnOn: wf.exBtnOn, exHiddenAfter: wf.exHiddenAfter }));

  const hudInfo = await evl(`(async () => {
    const cache = [];
    for (let i = 0; i < 139; i++) cache.push({ word: 'known' + i, status: 'known', updatedAt: i });
    for (let i = 0; i < 31; i++) cache.push({ word: 'learn' + i, status: 'learning', updatedAt: 200 + i });
    for (let i = 0; i < 13; i++) cache.push({ word: 'new' + i, status: 'new', updatedAt: 300 + i });
    IR.vocab.cache = cache;
    IR.settings.data.reader = IR.settings.data.reader || {};
    IR.settings.data.reader.readLog = { [IR.reader._dayKey()]: { sec: 3660, books: ['grp_beta'] } };
    IR.reader.shelfFilter = 'all';
    await IR.reader.initShelf();
    const btn = document.querySelector('#vocabHudBtn');
    const r = btn.getBoundingClientRect();
    const before = JSON.stringify({ lv: document.querySelector('#vocabHudLv').textContent, cnt: document.querySelector('#vocabHudCount').textContent, nearBR: r.right > innerWidth - 80 && innerHeight - r.bottom < 90 });
    btn.click();
    await new Promise(res => setTimeout(res, 80));
    const pop = document.querySelector('#vocabHudPop');
    const txt = pop.textContent.replace(/\\s+/g, ' ');
    const open = { hidden: pop.hidden, txt };
    const rows = [...pop.querySelectorAll('.vh-day')];
    const layoutOk = rows.length === 7 && rows.every(row => {
      const n = row.querySelector('.vh-day-name'), b = row.querySelector('.vh-day-bar'), t = row.querySelector('.vh-day-time');
      if (!n || !b || !t) return false;
      const nr = n.getBoundingClientRect(), br = b.getBoundingClientRect(), tr = t.getBoundingClientRect();
      const cy = r => r.top + r.height / 2;
      return Math.abs(cy(nr) - cy(br)) <= 2 && Math.abs(cy(tr) - cy(br)) <= 2 &&
        nr.height < 26 && n.scrollWidth <= n.clientWidth + 1 && tr.height < 26 && t.scrollWidth <= t.clientWidth + 1;
    });
    /* 旧数据兼容不能把整本累计时长算到「最后打开那天」 */
    IR.reader._hudBooks = (IR.reader._hudBooks || []).concat([{ id: 'ghost_legacy', title: 'Ghost Legacy', lastOpenedAt: Date.now() - 86400000, readSeconds: 18000 }]);
    const hist = IR.reader.recentReading(7);
    const yest = hist.find(x => x.label === '昨天');
    const legacyIgnored = !!yest && yest.sec === 0;
    document.querySelector('#shelfList').click();
    await new Promise(res => setTimeout(res, 40));
    return JSON.stringify({ before, open, closed: pop.hidden, layoutOk, legacyIgnored });
  })()`);
  let hud = {}; try { hud = JSON.parse(hudInfo); } catch (e) {}
  const hb = (() => { try { return JSON.parse(hud.before); } catch (e) { return {}; } })();
  check('书架右下角有词汇悬浮按钮（词汇量/等级实时计算）', hb.lv === 'Lv.2' && hb.cnt === '170' && hb.nearBR === true, hud.before);
  check('点开悬浮组件显示评级、升级差额与最近阅读记录', hud.open && hud.open.hidden === false &&
    /Lv\.2 基础/.test(hud.open.txt) && /A2/.test(hud.open.txt) && /还差\s*130\s*词/.test(hud.open.txt) &&
    hud.open.txt.includes('最近 7 天阅读') && hud.open.txt.includes('1 小时 1 分钟') && hud.open.txt.includes('1 小时 1 分') && hud.open.txt.includes('Group Beta'), hud.open && hud.open.txt.slice(0, 220));
  check('最近 7 天排版：日期/周几、进度条、时长各在同一条线上且不换行', hud.layoutOk === true, JSON.stringify({ layoutOk: hud.layoutOk }));
  check('没有每日日志时不拿书籍累计 readSeconds 冒充当天阅读时长', hud.legacyIgnored === true, JSON.stringify({ legacyIgnored: hud.legacyIgnored }));
  check('点击外部可关闭词汇悬浮弹层', hud.closed === true, hud.closed);

  const timerInfo = await evl(`(async () => {
    await IR.reader.openBook('grp_beta');
    await new Promise(r => setTimeout(r, 80));
    const started = !!IR.reader._readTimer;
    const b0 = IR.reader.currentBook.readSeconds || 0;
    IR.reader._readStart = Date.now() - 125000;
    IR.reader._readPendingMs = 0;
    IR.reader._flushRead();
    const k = IR.reader._dayKey();
    const logSec = (IR.settings.data.reader.readLog[k] && IR.settings.data.reader.readLog[k].sec) || 0;
    const bookDelta = (IR.reader.currentBook.readSeconds || 0) - b0;
    document.querySelector('[data-page="vocab"]').click();
    await new Promise(r => setTimeout(r, 120));
    const paused = !IR.reader._readTimer && !IR.reader._readStart;
    const secPaused = (IR.settings.data.reader.readLog[k] && IR.settings.data.reader.readLog[k].sec) || 0;
    await new Promise(r => setTimeout(r, 1200));
    const secAfterWait = (IR.settings.data.reader.readLog[k] && IR.settings.data.reader.readLog[k].sec) || 0;
    document.querySelector('[data-page="reader"]').click();
    await new Promise(r => setTimeout(r, 150));
    const resumed = !!IR.reader._readTimer;
    IR.reader.showShelf();
    await new Promise(r => setTimeout(r, 80));
    const stopped = !IR.reader._readTimer && !IR.reader._readStart;
    return JSON.stringify({ started, logSec, bookDelta, paused, unchanged: secAfterWait === secPaused, resumed, stopped });
  })()`);
  let tm = {}; try { tm = JSON.parse(timerInfo); } catch (e) {}
  check('阅读计时：只累计真实阅读时间（约 125 秒），离开阅读标签暂停、回来恢复、回书架停表',
    tm.started === true && tm.bookDelta === 125 && tm.logSec === 3660 + 125 && tm.paused === true &&
    tm.unchanged === true && tm.resumed === true && tm.stopped === true, timerInfo);

  const perfInfo = await evl(`(async () => {
    const blocks = Array.from({ length: 360 }, (_, i) => ({ t: i === 0 ? 'h' : 'p', text: 'The lantern burned quietly beside the narrow harbor road while every traveller listened for a distant bell. '.repeat(2) + ' Block ' + i }));
    await IR.bookStore.put({ id: 'perfbig', title: 'Perf Big', author: '', fmt: 'TXT', cover: '', description: '',
      blocks, toc: [{ title: 'Start', bi: 0 }, { title: 'Late', bi: 300 }], text: '', wordCount: 9000, addedAt: Date.now(), progress: 0, mode: 'page', bi: 0 });
    const t0 = performance.now();
    await IR.reader.openBook('perfbig');
    const openMs = Math.round(performance.now() - t0);
    return JSON.stringify({ openMs, rendered: IR.reader.rendered, total: IR.reader.blocks.length, pages: IR.reader.pageEls ? IR.reader.pageEls.length : 0,
      ind: document.querySelector('#pageIndicator').textContent, firstOk: IR.reader.pageEls && IR.reader.pageEls[0].hidden === false && IR.reader.pageEls[0].children.length > 0 });
  })()`);
  let pf = {}; try { pf = JSON.parse(perfInfo); } catch (e) {}
  check('长书翻页模式首屏增量渲染（打开时只排当前段，不一次渲染整本）', pf.firstOk === true && pf.rendered < pf.total && pf.ind.endsWith('+') && pf.openMs < 1200,
    perfInfo);
  await evl("IR.reader.jumpToBlock(300); true");
  await sleep(200);
  const lateOk = await evl("(() => { const pg = IR.reader.pageEls[IR.reader.pageIndex]; return !!(pg && pg.querySelector('[data-bi=\"300\"]')) && IR.reader.pageIndex > 0; })()");
  check('后台分页未完成时也能通过目录跳转到后文', lateOk === true, await evl("JSON.stringify({ page: IR.reader.pageIndex, rendered: IR.reader.rendered })"));
  await waitFor("IR.reader.rendered === IR.reader.blocks.length", 15000, 'background pagination complete');
  const perfDone = await evl("JSON.stringify({ pages: IR.reader.pageEls.length, domBlocks: document.querySelectorAll('.reader-page [data-bi]').length, ind: document.querySelector('#pageIndicator').textContent, hiddenPages: IR.reader.pageEls.filter((p, i) => i !== IR.reader.pageIndex && !p.hidden).length })");
  let pd = {}; try { pd = JSON.parse(perfDone); } catch (e) {}
  check('后台分页完成后整本内容完整且页码不再带 +', pd.pages > 10 && pd.domBlocks === 360 && pd.hiddenPages === 0 && !pd.ind.endsWith('+'), perfDone);

  /* 11. 翻页模式切换字体/字号不跳回第一页 */
  const fontFixInfo = await evl(`(async () => {
    IR.reader.jumpToPage(6);
    await new Promise(r => setTimeout(r, 60));
    const beforeIdx = IR.reader.pageIndex;
    const cur = IR.reader.pageEls[IR.reader.pageIndex];
    const beforeBi = +cur.querySelector('[data-bi]').dataset.bi;
    const ff = document.querySelector('[data-ff]');
    ff.value = 'kai';
    ff.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 220));
    const afterIdx = IR.reader.pageIndex;
    const afterPage = IR.reader.pageEls[IR.reader.pageIndex];
    const afterHasBi = !!afterPage && !!afterPage.querySelector('[data-bi="' + beforeBi + '"]');
    const afterVisible = document.querySelector('#article .reader-page:not([hidden])');
    const afterVisibleOk = afterVisible === afterPage && document.querySelectorAll('#article .reader-page:not([hidden])').length === 1;
    const afterFirst = afterPage && afterPage.querySelector('[data-bi]') ? +afterPage.querySelector('[data-bi]').dataset.bi : -1;
    const fsBtn = document.querySelector('#fontPanel [data-fs="+1"]');
    const beforeFsBi = afterPage ? +afterPage.querySelector('[data-bi]').dataset.bi : -1;
    fsBtn.click();
    await new Promise(r => setTimeout(r, 180));
    const afterFsPage = IR.reader.pageEls[IR.reader.pageIndex];
    const afterFsHasBi = !!afterFsPage && !!afterFsPage.querySelector('[data-bi="' + beforeFsBi + '"]');
    const afterFsVisible = document.querySelector('#article .reader-page:not([hidden])');
    const afterFsVisibleOk = afterFsPage === afterFsVisible;
    const ff2 = document.querySelector('[data-ff]');
    ff2.value = 'serif'; ff2.dispatchEvent(new Event('change', { bubbles: true }));
    const fs2 = document.querySelector('#fontPanel [data-fs="-1"]'); fs2.click();
    await new Promise(r => setTimeout(r, 220));
    return JSON.stringify({ beforeIdx, beforeBi, afterIdx, afterHasBi, afterVisibleOk, afterFsHasBi, afterFsVisibleOk, afterFirst, pages: IR.reader.pageEls.length });
  })()`);
  let ffx = {}; try { ffx = JSON.parse(fontFixInfo); } catch (e) {}
  check('翻页模式切换字体/字号保持当前页位置（页码与可见页同步）',
    ffx.beforeIdx > 0 && ffx.afterIdx > 0 && ffx.afterHasBi === true && ffx.afterFsHasBi === true && ffx.afterVisibleOk === true && ffx.afterFsVisibleOk === true, fontFixInfo);

  /* 12. 底部页码点击可输入数字并跳转到指定页 */
  const pageJumpInfo = await evl(`(async () => {
    await new Promise(r => setTimeout(r, 150));
    while (IR.reader.rendered < IR.reader.blocks.length) IR.reader._extendPagesChunk();
    IR.reader.jumpToPage(3);
    const ind = document.querySelector('#pageIndicator');
    ind.click();
    await new Promise(r => setTimeout(r, 30));
    const input = document.querySelector('#pageJumpInput');
    const total = IR.reader.pageEls.length;
    const target = Math.min(7, total);
    input.value = String(target);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise(r => setTimeout(r, 120));
    return JSON.stringify({ total, target, pageIndex: IR.reader.pageIndex, indText: ind.textContent, editing: ind.classList.contains('editing'), hasInput: !!document.querySelector('#pageJumpInput') });
  })()`);
  let pjx = {}; try { pjx = JSON.parse(pageJumpInfo); } catch (e) {}
  check('底部页码点击变为输入框，回车跳到指定页',
    pjx.target === 7 && pjx.pageIndex === 6 && /^7 \//.test(pjx.indText) && pjx.editing === false && pjx.hasInput === false, pageJumpInfo);

  /* 13. 目录：左侧滑出且不覆盖正文；右侧有页数；当前章节高亮 */
  const tocInfo = await evl(`(async () => {
    IR.reader.jumpToPage(2);
    document.querySelector('#tocFab').click();
    await new Promise(r => setTimeout(r, 420));
    const side = document.querySelector('#tocSide');
    const scroll = document.querySelector('.reading-scroll');
    const sr = side.getBoundingClientRect(), cr = scroll.getBoundingClientRect();
    const open1 = document.querySelector('#readingBody').classList.contains('toc-open');
    const items = [...document.querySelectorAll('#tocSideList .toc-item')];
    const pages = items.map(x => (x.querySelector('.toc-page') || {}).textContent || '');
    const activeBeforeEl = document.querySelector('#tocSideList .toc-item.active');
    const activeBefore = activeBeforeEl ? activeBeforeEl.dataset.bi : '';
    const late = items.find(x => x.dataset.bi === '300');
    const latePageText = late ? late.querySelector('.toc-page').textContent : '';
    if (late) late.click();
    await new Promise(r => setTimeout(r, 180));
    const activeAfterEl = document.querySelector('#tocSideList .toc-item.active');
    const activeAfter = activeAfterEl ? activeAfterEl.dataset.bi : '';
    const onLatePage = !!IR.reader.pageEls[IR.reader.pageIndex].querySelector('[data-bi="300"]');
    const latePageNum = parseInt((latePageText.match(/\\d+/) || [0])[0], 10);
    return JSON.stringify({
      open1, sideW: Math.round(sr.width), nonOverlay: sr.right <= cr.left + 1,
      hasPageNums: pages.length >= 2 && pages.every(p => /^p\\.\\d+$/.test(p)),
      pageList: pages, activeBefore, activeAfter, onLatePage,
      jumpPageOk: IR.reader.pageIndex === latePageNum - 1,
      stillOpen: document.querySelector('#readingBody').classList.contains('toc-open')
    });
  })()`);
  let tix = {}; try { tix = JSON.parse(tocInfo); } catch (e) {}
  check('目录从左侧滑出为悬浮抽屉（不挤压正文）', tix.open1 === true && tix.sideW >= 200 && tix.nonOverlay === false, tocInfo);
  check('目录右侧显示页数，点击章节跳到对应页并自动收起侧栏',
    tix.hasPageNums === true && tix.activeAfter === '300' && tix.onLatePage === true && tix.jumpPageOk === true && tix.stillOpen === false, tocInfo);
  check('目录高亮当前所在章节（跳转后高亮跟随更新）', tix.activeBefore === '0' && tix.activeAfter === '300', tocInfo);

  /* 14. 书签：添加/移除当前页、列表跳转、删除、写入书籍存档 */
  const bmInfo = await evl(`(async () => {
    document.querySelector('#btnTocClose').click();
    await new Promise(r => setTimeout(r, 340));
    IR.reader.jumpToPage(4);
    await new Promise(r => setTimeout(r, 80));
    const anchorBi = +IR.reader.pageEls[IR.reader.pageIndex].querySelector('[data-bi]').dataset.bi;
    const btn = document.querySelector('#btnBookmark');
    btn.click();
    await new Promise(r => setTimeout(r, 160));
    const saved1 = await IR.bookStore.get('perfbig');
    const addState = { n: (IR.reader.currentBook.bookmarks || []).length, text: btn.textContent, on: btn.classList.contains('on'), savedN: (saved1.bookmarks || []).length, savedBi: saved1.bookmarks && saved1.bookmarks[0] && saved1.bookmarks[0].bi };
    IR.reader.jumpToPage(8);
    await new Promise(r => setTimeout(r, 80));
    const offText = btn.textContent;
    document.querySelector('#tocFab').click();
    await new Promise(r => setTimeout(r, 380));
    document.querySelector('#tocTabMarks').click();
    await new Promise(r => setTimeout(r, 80));
    const list = document.querySelector('#bookmarkList');
    const item = list.querySelector('.bm-item');
    const itemPage = item ? (item.querySelector('.toc-page') || {}).textContent : '';
    const marksHiddenBefore = document.querySelector('#tocSideList').hidden;
    if (item) item.click();
    await new Promise(r => setTimeout(r, 160));
    const backOnAnchor = !!IR.reader.pageEls[IR.reader.pageIndex].querySelector('[data-bi="' + anchorBi + '"]');
    const activeBm = !!list.querySelector('.bm-item.active');
    const del = list.querySelector('.bm-del');
    if (del) del.click();
    await new Promise(r => setTimeout(r, 160));
    const saved2 = await IR.bookStore.get('perfbig');
    return JSON.stringify({
      anchorBi, addState, offText, itemPage, marksHiddenBefore, backOnAnchor, activeBm,
      afterDelN: (IR.reader.currentBook.bookmarks || []).length, savedAfterDel: (saved2.bookmarks || []).length,
      btnAfterDel: btn.textContent, emptyText: list.textContent.includes('还没有书签')
    });
  })()`);
  let bmx = {}; try { bmx = JSON.parse(bmInfo); } catch (e) {}
  check('书签：点击书签按钮添加当前页书签并写入存档',
    bmx.addState && bmx.addState.n === 1 && bmx.addState.savedN === 1 && bmx.addState.savedBi === bmx.anchorBi && bmx.addState.text.includes('已加书签') && bmx.addState.on === true && bmx.offText === '书签', bmInfo);
  check('书签列表：可从目录面板切到书签页并点击跳回书签位置',
    /^p\.\d+$/.test(bmx.itemPage || '') && bmx.marksHiddenBefore === true && bmx.backOnAnchor === true && bmx.activeBm === true, bmInfo);
  check('书签：可删除书签并从存档移除',
    bmx.afterDelN === 0 && bmx.savedAfterDel === 0 && bmx.btnAfterDel === '书签' && bmx.emptyText === true, bmInfo);

  /* 14.5 翻页模式重新打开书：恢复上次页且可见页 / 页码 / 前后翻页一致（图片加载重排后也不漂回第 1 页） */
  const reopenInfo = await evl(`(async () => {
    document.querySelector('#btnTocClose').click();
    await new Promise(r => setTimeout(r, 340));
    const savedIdx = IR.reader.pageIndex;
    const savedBi = +IR.reader.pageEls[savedIdx].querySelector('[data-bi]').dataset.bi;
    const savedInd = document.querySelector('#pageIndicator').textContent;
    IR.reader.showShelf();
    await new Promise(r => setTimeout(r, 120));
    await IR.reader.openBook('perfbig');
    await new Promise(r => setTimeout(r, 360));
    const visible1 = document.querySelector('#article .reader-page:not([hidden])');
    const reopenOk = IR.reader.pageIndex === savedIdx && visible1 === IR.reader.pageEls[savedIdx] &&
      !!visible1.querySelector('[data-bi="' + savedBi + '"]') &&
      document.querySelectorAll('#article .reader-page:not([hidden])').length === 1 &&
      document.querySelector('#pageIndicator').textContent.startsWith((savedIdx + 1) + ' /');
    IR.reader._repaginate();
    await new Promise(r => setTimeout(r, 140));
    const visible2 = document.querySelector('#article .reader-page:not([hidden])');
    const afterRepagOk = IR.reader.pageIndex === savedIdx && visible2 === IR.reader.pageEls[savedIdx] &&
      !!visible2.querySelector('[data-bi="' + savedBi + '"]');
    const indBefore = document.querySelector('#pageIndicator').textContent;
    IR.reader.nextPage();
    await new Promise(r => setTimeout(r, 60));
    const nextIdx = IR.reader.pageIndex;
    const nextVisible = document.querySelector('#article .reader-page:not([hidden])') === IR.reader.pageEls[nextIdx];
    const nextInd = document.querySelector('#pageIndicator').textContent;
    IR.reader.prevPage();
    await new Promise(r => setTimeout(r, 60));
    const backOk = IR.reader.pageIndex === savedIdx && document.querySelector('#article .reader-page:not([hidden])') === IR.reader.pageEls[savedIdx];
    return JSON.stringify({ savedIdx, savedBi, savedInd, reopenOk, afterRepagOk, nextIdx, nextVisible, nextInd, indBefore, backOk });
  })()`);
  let rpx = {}; try { rpx = JSON.parse(reopenInfo); } catch (e) {}
  check('翻页模式重开书恢复上次页：可见内容与页码一致，重排后不回第 1 页，左右翻页从原页继续',
    rpx.reopenOk === true && rpx.afterRepagOk === true && rpx.nextIdx === rpx.savedIdx + 1 && rpx.nextVisible === true &&
    rpx.nextInd.startsWith((rpx.savedIdx + 2) + ' /') && rpx.backOk === true, reopenInfo);

  /* 15. 滚动模式：目录同样显示页数、跳转后高亮，书签在当前位置可用 */
  const scrollTocInfo = await evl(`(async () => {
    if (IR.reader.mode === 'page') IR.reader.toggleMode();
    await new Promise(r => setTimeout(r, 320));
    window.scrollTo(0, 0);
    await new Promise(r => setTimeout(r, 200));
    const body = document.querySelector('#readingBody');
    if (!body.classList.contains('toc-open')) document.querySelector('#tocFab').click();
    await new Promise(r => setTimeout(r, 380));
    const items = [...document.querySelectorAll('#tocSideList .toc-item')];
    const pages = items.map(x => (x.querySelector('.toc-page') || {}).textContent || '');
    const late = items.find(x => x.dataset.bi === '300');
    if (late) late.click();
    return JSON.stringify({ mode: IR.reader.mode, pages, count: items.length, hasPageNums: pages.every(p => /^p\\.\\d+$/.test(p)) });
  })()`);
  let stx = {}; try { stx = JSON.parse(scrollTocInfo); } catch (e) {}
  check('滚动模式目录右侧同样显示页数', stx.mode === 'scroll' && stx.count >= 2 && stx.hasPageNums === true, scrollTocInfo);
  let scrollJumped = false;
  try {
    await waitFor("(() => { const a = document.querySelector('#tocSideList .toc-item.active'); const el = IR.reader.articleEl && IR.reader.articleEl.querySelector('[data-bi=\"300\"]'); if (!a || a.dataset.bi !== '300' || !el) return false; const r = el.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 60; })()", 6000, 'scroll toc jump+active');
    scrollJumped = true;
  } catch (e) { scrollJumped = false; }
  check('滚动模式点击目录章节后跳转到该位置并高亮当前章节', scrollJumped === true, await evl("JSON.stringify({ active: (document.querySelector('#tocSideList .toc-item.active')||{dataset:{}}).dataset.bi, y: Math.round(scrollY) })"));
  const scrollBmInfo = await evl(`(async () => {
    const before = (IR.reader.currentBook.bookmarks || []).length;
    document.querySelector('#btnBookmark').click();
    await new Promise(r => setTimeout(r, 160));
    const after = (IR.reader.currentBook.bookmarks || []).length;
    const btnOn = document.querySelector('#btnBookmark').classList.contains('on');
    document.querySelector('#btnTocClose').click();
    await new Promise(r => setTimeout(r, 320));
    return JSON.stringify({ before, after, btnOn });
  })()`);
  let sbx = {}; try { sbx = JSON.parse(scrollBmInfo); } catch (e) {}
  check('滚动模式可为当前位置添加书签', sbx.after === sbx.before + 1 && sbx.btnOn === true, scrollBmInfo);

  const toastInfo = await evl(`(() => {
    IR.toast('已从书架删除', 'ok');
    const t = document.querySelector('#toastBox .toast');
    const r = t.getBoundingClientRect();
    const cs = getComputedStyle(t);
    const out = { right: Math.round(window.innerWidth - r.right), top: Math.round(r.top), radius: cs.borderRadius, h: Math.round(r.height), w: Math.round(r.width) };
    return JSON.stringify(out);
  })()`);
  let ti = {}; try { ti = JSON.parse(toastInfo); } catch (e) {}
  check('提示为右上角扁平矩形通知（在顶栏下方、不贴底）',
    ti.right >= 0 && ti.right <= 48 && ti.top >= 56 && ti.top <= 96 && ti.radius === '8px' && ti.w <= 380, toastInfo);

  check('全流程无 JS 异常', exceptions.length === 0, exceptions.join(' ; '));
} catch (err) {
  check('E2E 执行异常', false, err && err.stack || err);
  try { await shoot('error.png'); } catch (e) {}
  const dump = await evl("document.body ? document.body.innerText.slice(0, 600) : ''");
  console.log('PAGE DUMP:', dump);
}

console.log(res.join('\n'));
console.log('FAILS=' + res.filter(r => r.startsWith('FAIL')).length + '/' + res.length);
try { ws.close(); } catch (e) {}
killAll();
process.exit(res.some(r => r.startsWith('FAIL')) ? 1 : 0);