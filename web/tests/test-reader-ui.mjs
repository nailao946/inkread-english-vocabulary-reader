/* 真机无头 Edge E2E：阅读页翻页箭头归属 / 自定义快捷键 / EPUB 图片显示
   用法：node web/tests/test-reader-ui.mjs
   依赖：Python（serve.py）、Edge；全程临时 profile 与临时存档目录，不碰真实数据。 */
import { spawn } from 'child_process';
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

const server = spawn(process.env.PY || 'python', [path.join(ROOT, 'web/tools/serve.py'), String(SRV), '--no-open'], { stdio: 'ignore' });
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--window-size=1280,920', 'about:blank'], { stdio: 'ignore' });
const killAll = () => {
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
  await waitFor("IR.reader.mode === 'page' && !document.querySelector('#pageNav').hidden", 5000, 'page mode');
  check('翻页模式下阅读界面的翻页箭头正常显示', await evl("document.querySelector('#pageNav').hidden === false") === true);
  await evl("document.querySelector('#btnBackShelf').click()");
  await sleep(300);
  await evl("document.querySelector('[data-page=\"vocab\"]').click()");
  await sleep(200);
  await evl("document.querySelector('[data-page=\"reader\"]').click()");
  await sleep(500);
  const bugState = await evl(`JSON.stringify({ shelf: !document.querySelector('#shelfView').hidden, readingHidden: document.querySelector('#readingView').hidden, navHidden: document.querySelector('#pageNav').hidden, indHidden: document.querySelector('#pageIndicator').hidden, mode: IR.reader.mode })`);
  let bs = {}; try { bs = JSON.parse(bugState); } catch (e) {}
  check('点词库再点阅读：书架上不出现翻页箭头/页码', bs.shelf === true && bs.readingHidden === true && bs.navHidden === true && bs.indHidden === true, bugState);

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
  check('改键后翻页箭头提示同步显示新键', await evl("document.querySelector('#btnNextPage').title.includes('D') && document.querySelector('#btnPrevPage').title.includes('A')") === true);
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