/* 真机无头 Edge 验收：设置页「云同步」紧凑面板 + 按钮经本地代理实际走 WebDAV（MKCOL/PUT/GET/DELETE）
   用法：node web/tests/test-cloud-ui.mjs
   依赖：Python（serve.py）、Edge；临时 profile / 临时存档目录 / 临时假 WebDAV，不碰真实数据。 */
import { spawn, spawnSync } from 'child_process';
import { writeFileSync, rmSync, mkdtempSync, mkdirSync } from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import net from 'net';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PY = process.env.PY || 'python';
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const PORT = await freePort();
const SRV = await freePort();
const TMP = mkdtempSync(path.join(os.tmpdir(), 'inkladder-cloud-ui-'));
const SHOTS = path.join(os.tmpdir(), 'inkladder-cloud-ui-shots');
const PROFILE = path.join(TMP, 'profile');
const SANDBOX = path.join(TMP, 'store');
const DAV_USER = 'alice', DAV_PASS = 'ui-dav-secret-123';

/* ---------- 临时假 WebDAV（父目录不存在时 PUT 返回 409，与坚果云一致） ---------- */
const files = new Map();
const dirs = new Set(['/dav']);
const davLog = [];
const dav = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/+/g, '/'); } catch (e) { p = req.url; }
    const expected = 'Basic ' + Buffer.from(DAV_USER + ':' + DAV_PASS).toString('base64');
    const authOk = (req.headers.authorization || '') === expected;
    davLog.push({ method: req.method, path: p, authOk });
    if (!authOk) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="dav"' }); res.end('unauthorized'); return; }
    if (req.method === 'MKCOL') {
      if (dirs.has(p)) { res.writeHead(405); res.end(); return; }
      const parent = p.replace(/\/[^/]+\/?$/, '') || '/';
      if (!dirs.has(parent)) { res.writeHead(409); res.end(); return; }
      dirs.add(p); res.writeHead(201); res.end(); return;
    }
    if (req.method === 'PUT') {
      const parent = p.replace(/\/[^/]+\/?$/, '') || '/';
      if (!dirs.has(parent)) { res.writeHead(409); res.end(); return; }
      const existed = files.has(p); files.set(p, Buffer.from(raw));
      res.writeHead(existed ? 204 : 201); res.end(); return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (!files.has(p)) { res.writeHead(404); res.end(); return; }
      const b = files.get(p);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length });
      res.end(req.method === 'HEAD' ? undefined : b); return;
    }
    if (req.method === 'DELETE') {
      if (!files.has(p)) { res.writeHead(404); res.end(); return; }
      files.delete(p); res.writeHead(204); res.end(); return;
    }
    res.writeHead(405); res.end();
  });
});
await new Promise(r => dav.listen(0, '127.0.0.1', r));
const DAV_PORT = dav.address().port;
const DAV_URL = `http://127.0.0.1:${DAV_PORT}/dav/`;

const server = spawn(PY, [path.join(ROOT, 'web/tools/serve.py'), String(SRV), '--no-open'], {
  stdio: 'ignore',
  env: Object.assign({}, process.env, { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' })
});
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--window-size=1280,920', 'about:blank'], { stdio: 'ignore' });
const killTree = child => {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGKILL');
  } catch (e) { try { child.kill(); } catch (e2) {} }
};
let edgeWs = null; /* 主页面 WebSocket，退出时先通过浏览器级 CDP 关停整个 headless Edge */
const killAll = () => {
  try { if (edgeWs && edgeWs.readyState === 1) edgeWs.close(); } catch (e) {}
  killTree(edge);
  killTree(server);
  try { dav.close(); } catch (e) {}
  try { rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
};
process.on('exit', killAll);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* Windows 下 Edge headless 会自我重启成新的主进程，taskkill 原 PID 杀不干净；用浏览器级 CDP 的 Browser.close 才可靠 */
async function closeBrowser() {
  try {
    const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    if (!ver || !ver.webSocketDebuggerUrl) return;
    const bws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => { try { bws.close(); } catch (e) {} resolve(); }, 2500);
      bws.onopen = () => { bws.send(JSON.stringify({ id: 1, method: 'Browser.close' })); };
      bws.onmessage = () => { clearTimeout(t); resolve(); };
      bws.onerror = () => { clearTimeout(t); resolve(); };
      bws.onclose = () => { clearTimeout(t); resolve(); };
    });
    await sleep(250);
  } catch (e) {}
}

async function getWsUrl() {
  for (let i = 0; i < 80; i++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = tabs.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) {}
    await sleep(250);
  }
  throw new Error('CDP 超时');
}

const res = [];
const check = (n, c, extra) => { res.push((c ? 'PASS' : 'FAIL') + ' ' + n + (extra !== undefined ? ' | ' + String(extra).replace(/\r?\n/g, ' ').slice(0, 200) : '')); return !!c; };

let ws = null;
try {
  mkdirSync(SHOTS, { recursive: true });
  /* 等本地服务起来 */
  let up = false;
  for (let i = 0; i < 60; i++) {
    try { const j = await (await fetch(`http://127.0.0.1:${SRV}/__proxy?ping=1`)).json(); if (j && j.inkproxy === 1) { up = true; break; } } catch (e) {}
    await sleep(200);
  }
  check('本地服务 serve.py 已启动', up);
  if (!up) throw new Error('serve.py 启动失败');

  ws = new WebSocket(await getWsUrl());
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  edgeWs = ws;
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
  const shoot = async name => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(SHOTS, name), Buffer.from(s.result.data, 'base64'));
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    try {
      if (location.origin && location.origin.indexOf('http://127.0.0.1:${SRV}') === 0) {
        var raw = localStorage.getItem('ir.settings');
        var s = raw ? JSON.parse(raw) : {};
        s.storageDir = ${JSON.stringify(SANDBOX.replace(/\\/g, '/'))};
        localStorage.setItem('ir.settings', JSON.stringify(s));
      }
    } catch (e) {}
  ` });

  await send('Page.navigate', { url: `http://127.0.0.1:${SRV}/index.html` });
  await waitFor("window.IR && IR.cloud && document.documentElement.dataset.boot === '1'", 20000, 'app boot');
  await sleep(500);
  check('页面启动无 JS 异常', exceptions.length === 0, exceptions.join(' ; '));
  check('cloud.js 已加载：8 个服务商（Google Drive / OneDrive / 国内 WebDAV / 海外 / 自定义）', await evl("typeof IR.cloud.sync === 'function' && typeof IR.cloud.saveCfg === 'function' && Array.isArray(IR.cloud.PROVIDERS) && IR.cloud.PROVIDERS.length === 8 && ['gdrive','onedrive','nutstore','pan123','tianyi','infinicloud','koofr','custom'].every(id => !!IR.cloud.provider(id)) && IR.cloud.provider('gdrive').kind === 'oauth' && IR.cloud.provider('onedrive').kind === 'oauth'") === true);

  /* ---------- 1. 设置页注入云同步卡片 ---------- */
  await evl("document.querySelector('[data-page=\"settings\"]').click()");
  await waitFor("document.querySelector('[data-cloud-card]')", 8000, 'cloud card');
  check('大类合并为「云同步与备份」：云同步卡片紧跟标题在最上面，无独立数据分区', await evl("(() => { const sec = document.querySelector('.settings-section[data-sec=\"storage\"]'); const h3 = sec && sec.querySelector('h3'); return !!(sec && h3 && h3.textContent === '云同步与备份' && h3.nextElementSibling && h3.nextElementSibling.hasAttribute('data-cloud-card') && !document.querySelector('.settings-section[data-sec=\"data\"]')); })()") === true);
  check('云同步标题行：未配置在左，标题是可跳服务商网页的链接', await evl("(() => { const c = document.querySelector('[data-cloud-card]'); const head = c.querySelector('.cloud-head'); const badge = head.querySelector('[data-cloud-badge]'); const title = head.querySelector('[data-cloud-title]'); return !!(badge && title && badge.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING && title.tagName === 'A' && title.href === 'https://www.jianguoyun.com/' && title.textContent.includes('云同步 · 免费 WebDAV') && title.target === '_blank'); })()") === true);
  check('存档目录缩小折叠且默认收起；备份只保留导入/导出 2 个按钮', await evl("(() => { const sec = document.querySelector('.settings-section[data-sec=\"storage\"]'); const det = sec.querySelector('details[data-store-details]'); const btns = [...sec.querySelectorAll('.backup-actions button')].map(b => b.textContent.trim()); return !!(det && det.open === false && btns.length === 2 && btns[0] === '导出备份' && btns[1] === '导入备份' && !sec.querySelector('[data-store-save],[data-store-open],[data-store-now],[data-store-merge],[data-store-restore],[data-store-reveal]') && [...document.querySelectorAll('.settings-tabs button')].filter(b => b.textContent.includes('云同步与备份')).length === 1); })()") === true);
  check('WebDAV 卡片有服务商选择 / 地址 / 目录 / 账号 / 密码 / 自动同步 / 同步 Key', await evl("['data-cloud-provider','data-cloud-url','data-cloud-dir','data-cloud-user','data-cloud-pass','data-cloud-auto','data-cloud-keys','data-cloud-test','data-cloud-sync'].every(k => !!document.querySelector('[data-cloud-card] [' + k + ']'))") === true);
  const initUi = JSON.parse(await evl(`(() => {
    const c = document.querySelector('[data-cloud-card]');
    const sel = c.querySelector('[data-cloud-provider]');
    const r = c.getBoundingClientRect();
    return JSON.stringify({
      providers: [...sel.options].map(o => o.textContent),
      value: sel.value,
      url: c.querySelector('[data-cloud-url]').value,
      badge: c.querySelector('[data-cloud-badge]').textContent,
      height: Math.round(r.height), width: Math.round(r.width),
      hint: c.querySelector('[data-cloud-hint]').textContent,
      status: c.querySelector('[data-cloud-status]').textContent
    });
  })()`));
  check('默认坚果云；包含 Google Drive / OneDrive / 123云盘 / 天翼云盘 / InfiniCLOUD / Koofr / 自定义', initUi.value === 'nutstore' && initUi.url === 'https://dav.jianguoyun.com/dav/' && ['Google Drive', 'Microsoft OneDrive', '123云盘', '天翼云盘', 'InfiniCLOUD', 'Koofr', '自定义 WebDAV'].every(n => initUi.providers.includes(n)), JSON.stringify(initUi));
  check('未配置状态提示清晰且卡片紧凑不占高度', initUi.badge === '未配置' && initUi.height > 80 && initUi.height < 240 && initUi.hint.includes('第三方应用'), JSON.stringify(initUi));

  /* ---------- 1b. OAuth 云盘卡片：Google Drive / OneDrive ---------- */
  await evl(`(() => { const s = document.querySelector('[data-cloud-provider]'); s.value = 'gdrive'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  check('切到 Google Drive：OAuth 面板替代 WebDAV 字段，标题链接到 Google Drive', await evl("(() => { const c = document.querySelector('[data-cloud-card]'); const t = c.querySelector('[data-cloud-title]'); return !!(c.querySelector('.cloud-grid.is-oauth') && c.querySelector('[data-cloud-login]') && c.querySelector('[data-cloud-client]') && c.querySelector('[data-cloud-oauth-state]') && !c.querySelector('[data-cloud-url]') && t.href.indexOf('drive.google.com') >= 0 && t.textContent.includes('云同步 · Google Drive') && c.querySelector('[data-cloud-redirect]').textContent.endsWith('/oauth-callback.html')); })()") === true);
  check('Google Drive 已内置官方客户端（ink）：直接网页登录，无需填写 Client ID/Secret，高级设置默认折叠', await evl("(() => { const c = document.querySelector('[data-cloud-card]'); const box = c.querySelector('[data-cloud-client-box]'); const cid = c.querySelector('[data-cloud-client]'); const sec = c.querySelector('[data-cloud-client-secret]'); return !!(box && box.tagName === 'DETAILS' && box.open === false && box.querySelector('summary').textContent.includes('高级设置') && cid.value === '' && cid.placeholder.includes('内置') && sec.value === '' && c.querySelector('[data-cloud-oauth-state]').textContent.includes('直接打开 Google 登录') && c.querySelector('[data-cloud-status]').textContent.includes('无需填写 Client ID') && c.querySelector('[data-cloud-login]').disabled === false && IR.cloud._builtInClientId('gdrive') === '119384096865-59un5tc2pdnrm1cp3qsd1s05amn16rro.apps.googleusercontent.com'); })()") === true);
  await evl(`(() => { window.__bindCalls = []; IR.cloud.bindOAuth = async (id) => { window.__bindCalls.push(id); throw new Error('模拟网页授权尚未完成'); }; return true; })()`);
  await evl(`(() => { const c = document.querySelector('[data-cloud-card]'); const inp = c.querySelector('[data-cloud-client]'); inp.value = 'ui-google-client-id.apps.googleusercontent.com'; inp.dispatchEvent(new Event('change', { bubbles: true })); c.querySelector('[data-cloud-login]').click(); return true; })()`);
  await sleep(250);
  check('未绑定时点「网页登录并绑定」：已保存的 Client ID 持久化，发起授权调用 gdrive，状态提示未绑定', await evl("(() => { const cfg = JSON.parse(localStorage.getItem('ir.cloud.cfg') || '{}'); const c = document.querySelector('[data-cloud-card]'); return !!(cfg.provider === 'gdrive' && cfg.oauthClientIds && cfg.oauthClientIds.gdrive === 'ui-google-client-id.apps.googleusercontent.com' && Array.isArray(window.__bindCalls) && window.__bindCalls.join(',') === 'gdrive' && c.querySelector('[data-cloud-oauth-state]').textContent.includes('未绑定') && c.querySelector('[data-cloud-badge]').textContent === '未配置' && c.querySelector('[data-cloud-login]').disabled === false); })()") === true);
  /* 模拟网页授权成功（不访问真实 Google），验证绑定后的 UI 状态 */
  await evl(`(() => {
    IR.cloud.bindOAuth = async (id) => {
      const all = IR.cloud._loadOAuth();
      all[id] = { accessToken: 'fake-access', refreshToken: 'fake-refresh', expiresAt: Date.now() + 3600e3, email: 'ui@example.com', clientId: 'ui-google-client-id.apps.googleusercontent.com' };
      IR.cloud._saveOAuth(all);
      IR.cloud.saveCfg({ provider: id }, { noAuto: true, noUi: true });
      IR.cloud.refreshUI();
      return all[id];
    };
    return true;
  })()`);
  await evl("document.querySelector('[data-cloud-login]').click()");
  await sleep(250);
  check('网页登录绑定后：徽标变自动同步、显示已绑定邮箱、断开按钮出现', await evl("(() => { const c = document.querySelector('[data-cloud-card]'); return !!(c.querySelector('[data-cloud-badge]').textContent === '自动同步' && c.querySelector('[data-cloud-oauth-state]').textContent.includes('已绑定') && c.querySelector('[data-cloud-oauth-state]').textContent.includes('ui@example.com') && c.querySelector('[data-cloud-logout]').hidden === false && c.querySelector('[data-cloud-login]').textContent === '重新授权'); })()") === true);
  await evl("document.querySelector('[data-cloud-logout]').click()");
  await sleep(150);
  check('断开绑定后回到未配置、令牌被清除', await evl("(() => { const c = document.querySelector('[data-cloud-card]'); let o = {}; try { o = JSON.parse(localStorage.getItem('ir.cloud.oauth.v1') || '{}'); } catch (e) {} return !!(c.querySelector('[data-cloud-badge]').textContent === '未配置' && c.querySelector('[data-cloud-logout]').hidden === true && !o.gdrive); })()") === true);
  await evl(`(() => { const s = document.querySelector('[data-cloud-provider]'); s.value = 'onedrive'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  check('切到 OneDrive：OAuth 面板 + 标题链接到 OneDrive', await evl("(() => { const c = document.querySelector('[data-cloud-card]'); const t = c.querySelector('[data-cloud-title]'); return !!(c.querySelector('[data-cloud-client]') && t.href.indexOf('onedrive.live.com') >= 0 && t.textContent.includes('云同步 · OneDrive')); })()") === true);
  check('OneDrive 已内置 Microsoft 登录客户端：直接网页登录，无需填写 Client ID/Secret，高级设置默认折叠，回调使用 localhost', await evl("(() => { const c = document.querySelector('[data-cloud-card]'); const box = c.querySelector('[data-cloud-client-box]'); const cid = c.querySelector('[data-cloud-client]'); const sec = c.querySelector('[data-cloud-client-secret]'); const redir = c.querySelector('[data-cloud-redirect]').textContent; return !!(box && box.tagName === 'DETAILS' && box.open === false && box.querySelector('summary').textContent.includes('高级设置') && cid.value === '' && cid.placeholder.includes('内置') && sec.value === '' && c.querySelector('[data-cloud-oauth-state]').textContent.includes('直接打开 Microsoft 登录') && c.querySelector('[data-cloud-status]').textContent.includes('无需填写 Client ID') && c.querySelector('[data-cloud-hint]').textContent.includes('已内置 Microsoft 登录') && redir.startsWith('http://localhost:') && redir.endsWith('/oauth-callback.html') && IR.cloud._builtInClientId('onedrive') === '9eebbb83-0d27-404d-9d30-3e4b670c1095'); })()") === true);
  await evl(`(() => { const s = document.querySelector('[data-cloud-provider]'); s.value = 'pan123'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  check('切到 123云盘：国内 WebDAV 预设提示与占位符', await evl("(() => { const c = document.querySelector('[data-cloud-card]'); return !!(c.querySelector('[data-cloud-url]').placeholder.includes('123pan') && c.querySelector('[data-cloud-hint]').textContent.includes('2TB')); })()") === true);

  /* ---------- 2. 服务商切换预填 URL / 提示 ---------- */
  await evl(`(() => { const s = document.querySelector('[data-cloud-provider]'); s.value = 'koofr'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  check('切到 Koofr：地址/占位符/说明同步更新', await evl("document.querySelector('[data-cloud-url]').value === 'https://app.koofr.net/dav/Koofr' && document.querySelector('[data-cloud-pass]').placeholder.includes('应用密码') && document.querySelector('[data-cloud-hint]').textContent.includes('10GB')") === true,
    await evl("JSON.stringify({u:document.querySelector('[data-cloud-url]').value, h:document.querySelector('[data-cloud-hint]').textContent})"));
  await evl(`(() => { const s = document.querySelector('[data-cloud-provider]'); s.value = 'infinicloud'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  check('切到 InfiniCLOUD：地址留空并给占位示例', await evl("document.querySelector('[data-cloud-url]').value === '' && document.querySelector('[data-cloud-url]').placeholder.includes('teracloud.jp') && document.querySelector('[data-cloud-hint]').textContent.includes('20GB')") === true);

  /* ---------- 3. 自定义 WebDAV 填写 + 自动保存（密码只存 localStorage 云配置） ---------- */
  await evl(`(() => { const s = document.querySelector('[data-cloud-provider]'); s.value = 'custom'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await evl(`(() => {
    const c = document.querySelector('[data-cloud-card]');
    const fire = (sel, ev) => { const el = c.querySelector(sel); el.dispatchEvent(new Event(ev || 'change', { bubbles: true })); };
    c.querySelector('[data-cloud-url]').value = ${JSON.stringify(DAV_URL)};
    c.querySelector('[data-cloud-dir]').value = 'InkLadderUI';
    c.querySelector('[data-cloud-user]').value = ${JSON.stringify(DAV_USER)};
    c.querySelector('[data-cloud-pass]').value = ${JSON.stringify(DAV_PASS)};
    fire('[data-cloud-url]'); fire('[data-cloud-dir]'); fire('[data-cloud-user]'); fire('[data-cloud-pass]');
    return true;
  })()`);
  const savedCfg = JSON.parse(await evl("JSON.stringify(JSON.parse(localStorage.getItem('ir.cloud.cfg') || '{}'))"));
  check('填写后自动存进云配置且不入 settings.json', savedCfg.provider === 'custom' && savedCfg.url === DAV_URL && savedCfg.dir === 'InkLadderUI' && savedCfg.user === DAV_USER && savedCfg.pass === DAV_PASS && !JSON.stringify(await evl("JSON.stringify(IR.settings.data)")).includes(DAV_PASS), JSON.stringify(Object.assign({}, savedCfg, { pass: savedCfg.pass ? '***' : '' })));

  /* 设置页重新 mount 后卡片不会重复、已填内容保留 */
  await evl("IR.settingsPage.mount(document.getElementById('settingsMount'))");
  await sleep(150);
  check('设置页重绘后云同步卡片仍只有一张且字段保留', await evl("document.querySelectorAll('[data-cloud-card]').length === 1 && document.querySelector('[data-cloud-url]').value === " + JSON.stringify(DAV_URL) + " && document.querySelector('[data-cloud-dir]').value === 'InkLadderUI' && document.querySelector('[data-cloud-user]').value === " + JSON.stringify(DAV_USER)) === true);

  /* ---------- 4. 测试连接按钮（走本地代理 → 假 WebDAV） ---------- */
  const logBeforeTest = davLog.length;
  await evl("document.querySelector('[data-cloud-test]').click()");
  await waitFor("document.querySelector('[data-cloud-status]').textContent.includes('连接成功')", 12000, 'test connection ok');
  await waitFor("!document.querySelector('[data-cloud-test]').disabled", 5000, 'test button re-enabled');
  const testLog = davLog.slice(logBeforeTest);
  check('点「测试连接」经代理建目录 / 上传探针 / 删除探针', testLog.some(e => e.method === 'MKCOL' && e.path === '/dav/InkLadderUI') && testLog.some(e => e.method === 'PUT' && e.path.startsWith('/dav/InkLadderUI/inkladder-probe-')) && testLog.some(e => e.method === 'DELETE') && testLog.every(e => e.authOk),
    testLog.map(e => e.method + ' ' + e.path).join(' ; '));
  check('探针文件已清理，目录保留', dirs.has('/dav/InkLadderUI') && Array.from(files.keys()).every(k => !k.startsWith('/dav/InkLadderUI/')), Array.from(files.keys()).join(','));
  check('连接成功提示 + 徽标变为自动同步', await evl("document.querySelector('[data-cloud-badge]').textContent === '自动同步' && document.querySelector('[data-cloud-status]').className.includes('ok')") === true,
    await evl("document.querySelector('[data-cloud-badge]').textContent + ' / ' + document.querySelector('[data-cloud-status]').textContent"));

  /* ---------- 5. 种子数据 → 点「立即同步」真正同步设置 / 词库 / 书 / 进度 ---------- */
  await evl(`(async () => {
    IR.settings.data.theme = 'night';
    IR.settings.data.tts = IR.settings.data.tts || {};
    IR.settings.data.tts.rate = 1.1;
    IR.settings.data.reader = IR.settings.data.reader || {};
    IR.settings.data.reader.keys = Object.assign({}, IR.settings.data.reader.keys || {}, { prev: 'a', next: 'd' });
    IR.settings.save();
    await IR.filestore.mergeVocab();
    await IR.vocab.mark('dumb', 'dumb', 'learning', 'a. 哑的, 不说话的\\n[医] 哑的');
    await IR.vocab.mark('clean', 'clean', 'known', 'adj. 干净的\\nv. 清洁');
    await IR.bookStore.put({
      id: 'ui-bk1', title: 'UI Homeland', author: 'E2E Author', source: 'import',
      blocks: [{ t: 'p', text: 'The harbor went dark.' }, { t: 'image', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xq0GAAAAAElFTkSuQmCC', alt: 'x' }],
      progress: { block: 2, offset: 0 }, grpId: 'g-ui', readSeconds: 88, mode: 'page', stats: { lastBlock: 2 }
    });
    if (IR.reader && IR.reader.initShelf) await IR.reader.initShelf();
    return true;
  })()`);
  await sleep(400);
  await evl("document.querySelector('[data-cloud-sync]').click()");
  await waitFor("document.querySelector('[data-cloud-status]').textContent.includes('上次同步')", 15000, 'manual sync done');
  const manifest = JSON.parse(files.get('/dav/InkLadderUI/manifest.json').toString('utf8'));
  const rSet = JSON.parse(files.get('/dav/InkLadderUI/settings.json').toString('utf8'));
  const rVocab = JSON.parse(files.get('/dav/InkLadderUI/vocab.json').toString('utf8'));
  const rBook = JSON.parse(files.get('/dav/InkLadderUI/book-ui-bk1.json').toString('utf8'));
  const rMeta = JSON.parse(files.get('/dav/InkLadderUI/meta-ui-bk1.json').toString('utf8'));
  check('按钮同步后云端有 manifest/settings/vocab/书/进度', !!(manifest.app === 'inkladder-cloud' && rSet.settings.theme === 'night' && rSet.settings.tts.rate === 1.1 && Array.isArray(rVocab) && rVocab.length === 2 && rBook.content.blocks.some(b => b.t === 'image' && String(b.src).startsWith('data:image/png')) && rMeta.meta.grpId === 'g-ui' && rMeta.meta.readSeconds === 88), JSON.stringify({ theme: rSet.settings.theme, vocab: rVocab.length, blocks: rBook.content.blocks.length, meta: rMeta.meta }));
  check('同步内容不含本机路径与网盘密码', !('storageDir' in rSet.settings) && !JSON.stringify(rSet).includes(DAV_PASS) && !JSON.stringify(rSet).includes(SANDBOX));
  check('同步状态行显示上次同步时间', await evl("/上次同步 \\d{2}:\\d{2}/.test(document.querySelector('[data-cloud-status]').textContent)") === true, await evl("document.querySelector('[data-cloud-status]').textContent"));
  check('同步过程带上了代理鉴权（无 401）', davLog.filter(e => e.path.startsWith('/dav/InkLadderUI/')).every(e => e.authOk));

  /* 再点一次：无变化应提示已是最新（通过本地 API 快速验证，不依赖 toast 消失时机） */
  const beforeNoop = davLog.length;
  const noop = JSON.parse(await evl("(async () => { const r = await IR.cloud.sync({ trigger: 'manual' }); return JSON.stringify(r.summary); })()"));
  const noopLog = davLog.slice(beforeNoop).map(e => e.method + ' ' + e.path);
  check('再次「立即同步」无变化：零上传，只读 manifest', noop.pushedTotal === 0 && noop.pulledTotal === 0 && noopLog.every(x => x.indexOf('GET ') === 0), JSON.stringify(noop) + ' ' + noopLog.join(' ; '));

  /* ---------- 5b. 全量备份：导出整个软件（含书籍/图片/词库/设置/云同步配置），导入完整复原 ---------- */
  const backupInfo = JSON.parse(await evl(`(async () => {
    const data = await IR.exportBackup();
    window.__bk = data;
    return JSON.stringify({
      version: data.version, kind: data.kind,
      books: Array.isArray(data.books) ? data.books.length : -1,
      hasImage: !!(data.books && data.books[0] && data.books[0].blocks && data.books[0].blocks.some(b => b.t === 'image' && String(b.src).startsWith('data:image/png'))),
      vocab: Array.isArray(data.vocab) ? data.vocab.length : -1,
      theme: data.settings && data.settings.theme,
      cloudProvider: data.cloud && data.cloud.cfg && data.cloud.cfg.provider,
      cloudPass: data.cloud && data.cloud.cfg && data.cloud.cfg.pass
    });
  })()`));
  check('全量备份导出：含书籍/图片/词库/设置/云同步配置', backupInfo.version === 3 && backupInfo.kind === 'full' && backupInfo.books === 1 && backupInfo.hasImage && backupInfo.vocab === 2 && backupInfo.theme === 'night' && backupInfo.cloudProvider === 'custom' && backupInfo.cloudPass === DAV_PASS, JSON.stringify(Object.assign({}, backupInfo, { cloudPass: backupInfo.cloudPass ? '***' : '' })));

  await evl(`(async () => {
    /* 模拟导入前的一堆改动：新增书、改主题、删词、改云配置 */
    await IR.bookStore.put({ id: 'tmp-extra', title: '临时书', blocks: [{ t: 'p', text: 'x' }] });
    IR.settings.data.theme = 'paper';
    IR.settings.save();
    await IR.vocab.removeWord('dumb');
    IR.cloud.saveCfg({ provider: 'nutstore', url: 'https://dav.jianguoyun.com/dav/', dir: 'Other', user: '', pass: '' }, { noAuto: true, noUi: true });
    window.confirm = () => true;
    IR.reloadAfterRestore = (msg) => { window.__restoreMsg = msg; };
    await IR.importBackup(new File([JSON.stringify(window.__bk)], 'backup.json', { type: 'application/json' }));
    return true;
  })()`);
  await waitFor("!!window.__restoreMsg", 8000, 'restore finished');
  const restored = JSON.parse(await evl(`(async () => {
    const books = await IR.bookStore.getAll();
    const diskBooks = await IR.filestore.list('books').catch(() => []);
    const cfg = IR.cloud._loadCfg();
    return JSON.stringify({
      msg: window.__restoreMsg,
      theme: IR.settings.data.theme,
      vocab: IR.vocab.cache.map(v => v.word).sort(),
      books: books.map(b => ({ id: b.id, title: b.title, img: !!(b.blocks && b.blocks.some(x => x.t === 'image')) })),
      diskBooks: diskBooks.slice().sort(),
      cfgProvider: cfg.provider, cfgUrl: cfg.url, cfgDir: cfg.dir, cfgPass: cfg.pass
    });
  })()`));
  check('导入全量备份：书籍（含图片）、词库、设置、云同步配置完整复原', restored.theme === 'night' && restored.vocab.join(',') === 'clean,dumb' && restored.books.length === 1 && restored.books[0].id === 'ui-bk1' && restored.books[0].img && restored.cfgProvider === 'custom' && restored.cfgUrl === DAV_URL && restored.cfgDir === 'InkLadderUI' && restored.cfgPass === DAV_PASS && restored.msg.includes('1 本书') && restored.msg.includes('2 个词'), JSON.stringify(Object.assign({}, restored, { cfgPass: restored.cfgPass ? '***' : '' })));
  check('导入后磁盘存档同步重建：旧书文件被清掉，只留备份里的书', restored.diskBooks.length === 1 && restored.diskBooks[0] === 'ui-bk1.json', JSON.stringify(restored.diskBooks));

  /* ---------- 6. 界面紧凑度 / 响应式 / 截图 ---------- */
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 920, deviceScaleFactor: 1, mobile: false });
  await sleep(150);
  const desk = JSON.parse(await evl(`(() => {
    const c = document.querySelector('[data-cloud-card]');
    const grid = c.querySelector('.cloud-grid');
    const r = c.getBoundingClientRect();
    const fields = [...grid.querySelectorAll('.cloud-field')].map(el => el.getBoundingClientRect());
    const topRow = fields.filter(x => Math.abs(x.top - fields[0].top) < 4).length;
    return JSON.stringify({ h: Math.round(r.height), w: Math.round(r.width), topRow, overflowX: document.documentElement.scrollWidth - window.innerWidth });
  })()`));
  check('桌面宽度：紧凑单行网格、无横向溢出', desk.topRow >= 5 && desk.h < 240 && desk.overflowX <= 1, JSON.stringify(desk));
  await evl("document.querySelector('[data-tab=\"storage\"]').click(); document.querySelector('[data-cloud-card]').scrollIntoView({ block: 'center' }); true");
  await sleep(250);
  await shoot('cloud-settings-desktop.png');

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(200);
  const mob = JSON.parse(await evl(`(() => {
    const c = document.querySelector('[data-cloud-card]');
    const r = c.getBoundingClientRect();
    const hint = c.querySelector('[data-cloud-hint]');
    return JSON.stringify({
      w: Math.round(r.width), h: Math.round(r.height),
      hintDisplay: getComputedStyle(hint).display,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      statusVisible: c.querySelector('[data-cloud-status]').getBoundingClientRect().height > 0
    });
  })()`));
  check('手机宽度：说明文案隐藏、卡片收窄且页面不横向溢出', mob.hintDisplay === 'none' && mob.w <= 390 && mob.overflowX <= 1 && mob.statusVisible, JSON.stringify(mob));
  await evl("document.querySelector('[data-cloud-card]').scrollIntoView({ block: 'center' }); true");
  await sleep(150);
  await shoot('cloud-settings-mobile.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 920, deviceScaleFactor: 1, mobile: false });

  check('全流程无 JS 异常', exceptions.length === 0, exceptions.join(' ; '));
} catch (err) {
  check('E2E 执行异常', false, err && err.stack || err);
}
try { if (ws) ws.close(); } catch (e) {}
await closeBrowser();
console.log(res.join('\n'));
const failed = res.filter(r => /^FAIL /.test(r)).length;
console.log(`CLOUD_UI OK=${res.length - failed}/${res.length}${failed ? ' FAILS=' + failed : ''}`);
killAll();
process.exit(failed ? 1 : 0);