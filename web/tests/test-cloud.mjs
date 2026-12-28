/* 云同步（WebDAV）核心集成测试 —— 纯 Node：
   · 本机启一个最小 WebDAV 假服务（只依赖 GET/PUT/DELETE/MKCOL/HEAD，模拟坚果云：父目录不存在时 PUT 409）
   · 每个「设备」跑在独立 vm 上下文里，加载真实 filestore.js + cloud.js，使用各自 localStorage / IndexedDB / 存档目录
   · 覆盖：首次上传、多端拉取、进度小文件同步、设置冲突与 readLog 合并、API Key 开关、词库/书本删除墓碑、远端删除后复活、
     中途失败恢复（manifest 提交前失败不丢改动）、坏清单保护、测试连接、本地 serve.py 的 WebDAV 代理
   用法：node web/tests/test-cloud.mjs */
import http from 'http';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const WEB = path.join(ROOT, 'web');
const CLOUD_SRC = fs.readFileSync(path.join(WEB, 'js', 'cloud.js'), 'utf8');
const FILESTORE_SRC = fs.readFileSync(path.join(WEB, 'js', 'filestore.js'), 'utf8');
const PY = process.env.PY || 'python';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clone = obj => JSON.parse(JSON.stringify(obj));

const results = [];
const check = (name, cond, extra) => {
  results.push((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra !== undefined ? ' | ' + String(extra).replace(/\r?\n/g, ' ').slice(0, 180) : ''));
  return !!cond;
};
const rejectOf = async (promise) => {
  try { await promise; return null; } catch (e) { return e; }
};

/* ================= 最小 WebDAV 假服务 ================= */
function createDavServer(opts = {}) {
  const user = opts.user || 'alice';
  const pass = opts.pass || 'secret';
  const files = new Map();
  const dirs = new Set(['/dav']);
  const log = [];
  const failures = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      let p;
      try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/+/g, '/'); } catch (e) { p = req.url; }
      const auth = req.headers.authorization || '';
      const expected = 'Basic ' + Buffer.from(user + ':' + pass).toString('base64');
      const authOk = auth === expected;
      log.push({ method: req.method, path: p, authOk, len: raw.length, ct: req.headers['content-type'] || '' });
      const fi = failures.findIndex(f => f.method === req.method && (typeof f.path === 'function' ? f.path(p) : f.path === p));
      if (fi >= 0) {
        const f = failures.splice(fi, 1)[0];
        res.writeHead(f.status || 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'injected failure' }));
        return;
      }
      if (opts.requireAuth !== false && !authOk) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="dav"', 'Content-Type': 'text/plain' });
        res.end('unauthorized');
        return;
      }
      const method = req.method;
      if (method === 'MKCOL') {
        if (dirs.has(p)) { res.writeHead(405); res.end(); return; }
        const parent = p.replace(/\/[^/]+\/?$/, '') || '/';
        if (!dirs.has(parent)) { res.writeHead(409); res.end('Conflict'); return; }
        dirs.add(p); res.writeHead(201); res.end(); return;
      }
      if (method === 'PUT') {
        const parent = p.replace(/\/[^/]+\/?$/, '') || '/';
        if (!dirs.has(parent)) { res.writeHead(409); res.end('Conflict'); return; }
        const existed = files.has(p);
        files.set(p, Buffer.from(raw));
        res.writeHead(existed ? 204 : 201); res.end(); return;
      }
      if (method === 'GET' || method === 'HEAD') {
        if (!files.has(p)) { res.writeHead(404); res.end(); return; }
        const b = files.get(p);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length });
        res.end(method === 'HEAD' ? undefined : b); return;
      }
      if (method === 'DELETE') {
        if (!files.has(p)) { res.writeHead(404); res.end(); return; }
        files.delete(p); res.writeHead(204); res.end(); return;
      }
      res.writeHead(405, { 'Content-Type': 'text/plain' }); res.end('method not allowed');
    });
  });
  return {
    server, files, dirs, log, failures, user, pass,
    failNext(method, pathMatcher, status = 500) { failures.push({ method, path: pathMatcher, status }); },
    json(p) { const b = files.get(p); return b ? JSON.parse(b.toString('utf8')) : null; },
    putRaw(p, text) { files.set(p, Buffer.from(String(text), 'utf8')); },
    count(method, matcher) {
      return log.filter(e => e.method === method && (!matcher || (typeof matcher === 'function' ? matcher(e.path) : (matcher instanceof RegExp ? matcher.test(e.path) : e.path === matcher)))).length;
    },
    markLog() { return log.length; },
    since(mark) { return log.slice(mark); },
    async start() {
      await new Promise(r => server.listen(0, '127.0.0.1', r));
      this.port = server.address().port;
      this.base = `http://127.0.0.1:${this.port}/dav`;
      return this;
    },
    close() { try { server.close(); } catch (e) {} }
  };
}

/* ================= OAuth 云盘假服务（Google Drive / OneDrive Graph） ================= */
function createOAuthServer() {
  const gFiles = new Map();   /* id -> { id, name, body } */
  const odFiles = new Map();  /* name -> body */
  const log = [];
  const tokens = { codeCalls: [], refreshCalls: [], refreshCount: 0, msRefreshCount: 0, rejectToken: '' };
  let nextId = 100;
  const send = (res, status, obj, ct) => {
    const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': ct || 'application/json; charset=utf-8' });
    res.end(body);
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const u = new URL(req.url, 'http://x');
      const p = u.pathname;
      const method = req.method;
      log.push({ method, path: p, len: raw.length, auth: req.headers.authorization || '' });
      const auth = req.headers.authorization || '';
      const requireAuth = (expected) => {
        if (tokens.rejectToken && auth === 'Bearer ' + tokens.rejectToken) { send(res, 401, { error: 'invalid_token' }); return false; }
        if (auth !== 'Bearer ' + expected) { send(res, 401, { error: 'invalid_token' }); return false; }
        return true;
      };
      /* -------- token 端点 -------- */
      if (p === '/g-token' || p === '/ms-token') {
        const form = new URLSearchParams(raw.toString('utf8'));
        const isG = p === '/g-token';
        if (form.get('grant_type') === 'refresh_token') {
          if (isG) { tokens.refreshCount++; tokens.refreshCalls.push(form); send(res, 200, { access_token: 'g-tok-' + (tokens.refreshCount + 1), refresh_token: 'g-ref-' + (tokens.refreshCount + 1), expires_in: 3600, token_type: 'Bearer' }); }
          else { tokens.msRefreshCount++; tokens.refreshCalls.push(form); send(res, 200, { access_token: 'm-tok-' + (tokens.msRefreshCount + 1), refresh_token: 'm-ref-' + (tokens.msRefreshCount + 1), expires_in: 3600, token_type: 'Bearer' }); }
          return;
        }
        if (form.get('grant_type') === 'authorization_code') {
          tokens.codeCalls.push(form);
          if (form.get('code') === 'bad-code') { send(res, 400, { error: 'invalid_grant', error_description: '授权码无效' }); return; }
          if (isG) send(res, 200, { access_token: 'g-tok-1', refresh_token: 'g-ref-1', expires_in: 3600, token_type: 'Bearer', scope: form.get('scope') || '' });
          else send(res, 200, { access_token: 'm-tok-1', refresh_token: 'm-ref-1', expires_in: 3600, token_type: 'Bearer', scope: form.get('scope') || '' });
          return;
        }
        send(res, 400, { error: 'unsupported_grant_type' }); return;
      }
      if (p === '/g-userinfo') { if (!requireAuth('g-tok-1') && !/^Bearer g-tok-/.test(auth)) return; send(res, 200, { email: 'guser@example.com', sub: 'g-1' }); return; }
      /* -------- Google Drive -------- */
      if (p === '/g-drive/files' && method === 'GET') {
        if (!/^Bearer g-tok-/.test(auth)) { send(res, 401, { error: 'invalid_token' }); return; }
        if (tokens.rejectToken && auth === 'Bearer ' + tokens.rejectToken) { send(res, 401, { error: 'invalid_token' }); return; }
        send(res, 200, { files: [...gFiles.values()].map(f => ({ id: f.id, name: f.name })) }); return;
      }
      if (p === '/g-upload/files' && method === 'POST') {
        if (!/^Bearer g-tok-/.test(auth) || auth === 'Bearer ' + tokens.rejectToken) { send(res, 401, { error: 'invalid_token' }); return; }
        const ct = req.headers['content-type'] || '';
        const bm = /boundary=([^;]+)/.exec(ct);
        const boundary = bm ? bm[1] : '';
        const rawStr = raw.toString('utf8');
        const parts = rawStr.split('--' + boundary).slice(1, -1);
        let name = '', body = '';
        parts.forEach((part, idx) => {
          const cleaned = part.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
          const sep = cleaned.indexOf('\r\n\r\n');
          if (sep < 0) return;
          const content = cleaned.slice(sep + 4);
          if (idx === 0) { try { name = JSON.parse(content).name; } catch (e) {} }
          else body = content;
        });
        const id = 'gid-' + (++nextId);
        gFiles.set(name, { id, name, body });
        send(res, 200, { id, name }); return;
      }
      const gPatch = /^\/g-upload\/files\/([^/]+)$/.exec(p);
      if (gPatch && method === 'PATCH') {
        if (!/^Bearer g-tok-/.test(auth) || auth === 'Bearer ' + tokens.rejectToken) { send(res, 401, { error: 'invalid_token' }); return; }
        const id = decodeURIComponent(gPatch[1]);
        const f = [...gFiles.values()].find(x => x.id === id);
        if (!f) { send(res, 404, { error: 'not_found' }); return; }
        f.body = raw.toString('utf8');
        send(res, 200, { id, name: f.name }); return;
      }
      const gFile = /^\/g-drive\/files\/([^/]+)$/.exec(p);
      if (gFile) {
        if (!/^Bearer g-tok-/.test(auth) || auth === 'Bearer ' + tokens.rejectToken) { send(res, 401, { error: 'invalid_token' }); return; }
        const id = decodeURIComponent(gFile[1]);
        const f = [...gFiles.values()].find(x => x.id === id);
        if (method === 'GET') {
          if (!f) { send(res, 404, { error: 'not_found' }); return; }
          send(res, 200, f.body); return;
        }
        if (method === 'DELETE') {
          if (!f) { send(res, 404, { error: 'not_found' }); return; }
          gFiles.delete(f.name); res.writeHead(204); res.end(); return;
        }
      }
      /* -------- OneDrive Graph -------- */
      if (p === '/ms-token') { send(res, 404, {}); return; }
      if (p === '/graph/v1.0/me' && method === 'GET') {
        if (!/^Bearer m-tok-/.test(auth) || auth === 'Bearer ' + tokens.rejectToken) { send(res, 401, { error: 'invalid_token' }); return; }
        send(res, 200, { id: 'ms-1', userPrincipalName: 'ms@example.com', displayName: 'MS User' }); return;
      }
      const od = /^\/graph\/v1\.0\/me\/drive\/special\/approot:\/(.+?)(?::\/content)?$/.exec(p);
      if (od) {
        if (!/^Bearer m-tok-/.test(auth) || auth === 'Bearer ' + tokens.rejectToken) { send(res, 401, { error: 'invalid_token' }); return; }
        const name = decodeURIComponent(od[1]);
        const isContent = p.endsWith(':/content');
        if (isContent && method === 'PUT') {
          odFiles.set(name, raw.toString('utf8'));
          send(res, 201, { id: 'od-' + name, name }); return;
        }
        if (isContent && method === 'GET') {
          if (!odFiles.has(name)) { send(res, 404, { error: 'itemNotFound' }); return; }
          send(res, 200, odFiles.get(name)); return;
        }
        if (!isContent && method === 'DELETE') {
          if (!odFiles.has(name)) { send(res, 404, { error: 'itemNotFound' }); return; }
          odFiles.delete(name); res.writeHead(204); res.end(); return;
        }
      }
      send(res, 404, { error: 'not_found', path: p });
    });
  });
  return {
    server, gFiles, odFiles, log, tokens,
    async start() { await new Promise(r => server.listen(0, '127.0.0.1', r)); this.base = `http://127.0.0.1:${server.address().port}`; return this; },
    rewrite(u) {
      const s = String(u);
      const rules = [
        ['https://oauth2.googleapis.com/token', '/g-token'],
        ['https://www.googleapis.com/oauth2/v3/userinfo', '/g-userinfo'],
        ['https://www.googleapis.com/drive/v3/files', '/g-drive/files'],
        ['https://www.googleapis.com/upload/drive/v3/files', '/g-upload/files'],
        ['https://login.microsoftonline.com/consumers/oauth2/v2.0/token', '/ms-token'],
        ['https://graph.microsoft.com/v1.0/', '/graph/v1.0/']
      ];
      for (const [from, to] of rules) {
        if (s === from || s.startsWith(from + '?') || s.startsWith(from + '/') || (from.endsWith('/') && s.startsWith(from))) return this.base + to + s.slice(from.length);
      }
      return s;
    },
    close() { try { server.close(); } catch (e) {} }
  };
}

/* ================= 设备模拟（vm 上下文） ================= */
function defaultSettings(name, extra = {}) {
  return Object.assign({
    storageDir: 'C:\\local\\' + name,
    theme: 'sepia',
    api: { engine: 'youdao', youdao: { key: 'appid-' + name, apiKeys: 'keys-' + name, secret: 'sec-' + name } },
    ai: { activeId: '', models: [] },
    reader: { keys: { prev: 'a', next: 'd' } },
    tts: { rate: 0.9 }
  }, clone(extra || {}));
}

function createDevice(name, settings, extra) {
  const lsStore = new Map();
  const disk = new Map();
  const vocabMap = new Map();
  const books = new Map();
  const timers = new Set();
  const toasts = [];
  let shelfCalls = 0;

  const ls = {
    getItem: k => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => { lsStore.set(String(k), String(v)); },
    removeItem: k => { lsStore.delete(k); },
    clear: () => lsStore.clear()
  };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    setTimeout: (fn, ms, ...args) => {
      const t = setTimeout(() => { timers.delete(t); fn(...args); }, ms);
      timers.add(t); return t;
    },
    clearTimeout: t => { timers.delete(t); clearTimeout(t); },
    setInterval: (fn, ms) => { const t = setInterval(fn, ms); timers.add(t); return t; },
    clearInterval: t => { timers.delete(t); clearInterval(t); },
    Date, Math, JSON, Promise, Map, Set, WeakMap, RegExp, Error, TypeError, Object, Array, Number, String, Boolean,
    encodeURIComponent, decodeURIComponent, TextEncoder, TextDecoder, URL, URLSearchParams, AbortController,
    crypto: globalThis.crypto, queueMicrotask,
    btoa: s => Buffer.from(String(s), 'binary').toString('base64'),
    atob: s => Buffer.from(String(s), 'base64').toString('binary'),
    fetch: (url, init) => globalThis.fetch(url, init),
    localStorage: ls,
    document: undefined,
    addEventListener: () => {},
    __IR_CLOUD_DIRECT__: true
  };
  Object.assign(sandbox, extra || {});
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(FILESTORE_SRC, sandbox, { filename: 'filestore.js' });
  vm.runInContext(CLOUD_SRC, sandbox, { filename: 'cloud.js' });
  const IR = sandbox.IR;

  /* 内存版 /__store 存档目录 */
  IR.filestore.ready = true;
  IR.filestore._noWatch = true;
  IR.filestore.probe = async () => true;
  IR.filestore.read = async p => (disk.has(p) ? disk.get(p) : null);
  IR.filestore.write = async (p, text) => { disk.set(String(p), String(text)); return true; };
  IR.filestore.writeJson = async (p, obj) => IR.filestore.write(p, JSON.stringify(obj, null, 1));
  IR.filestore.removeFile = async p => { disk.delete(String(p)); return true; };
  IR.filestore.list = async dir => Array.from(disk.keys()).filter(k => k.startsWith(dir + '/')).map(k => k.slice(dir.length + 1));

  /* IndexedDB / 词库 / 书架桩 */
  IR.vocabStore = {
    async put(e) { vocabMap.set(e.word, clone(e)); },
    async bulkPut(arr) { for (const e of arr || []) vocabMap.set(e.word, clone(e)); },
    async get(w) { return vocabMap.has(w) ? clone(vocabMap.get(w)) : null; },
    async getAll() { return Array.from(vocabMap.values()).map(clone); },
    async remove(w) { vocabMap.delete(w); },
    async clear() { vocabMap.clear(); }
  };
  IR.vocab = {
    cache: [],
    statusText: { known: '已学', learning: '在学', new: '生词' },
    async reload() { this.cache = Array.from(vocabMap.values()).map(clone); },
    async mark(word, display, status, meaning) {
      const old = vocabMap.get(word);
      const now = Date.now();
      const entry = {
        word, display: display || (old && old.display) || word,
        meaning: meaning != null && meaning !== '' ? meaning : ((old && old.meaning) || ''),
        status, source: (old && old.source) || 'reader', updatedAt: now, addedAt: (old && old.addedAt) || now
      };
      vocabMap.set(word, entry);
      await this.reload();
    },
    async removeWord(word) { vocabMap.delete(word); await this.reload(); },
    async bulkMark(words, status) {
      const now = Date.now();
      for (const w of words || []) {
        const old = vocabMap.get(w) || { word: w, display: w, meaning: '', source: '批量', addedAt: now };
        vocabMap.set(w, Object.assign({}, old, { status, updatedAt: now }));
      }
      await this.reload();
    },
    async bulkRemove(words) { for (const w of words || []) vocabMap.delete(w); await this.reload(); }
  };
  IR.bookStore = {
    async put(b) { books.set(b.id, clone(b)); },
    async get(id) { return books.has(id) ? clone(books.get(id)) : null; },
    async getAll() { return Array.from(books.values()).map(clone); },
    async remove(id) { books.delete(id); }
  };
  IR.reader = { initShelf: async () => { shelfCalls++; } };
  IR.toast = (msg, type) => { toasts.push({ msg, type: type || '' }); };
  IR.settings = {
    data: clone(settings || defaultSettings(name)),
    save() { ls.setItem('ir.settings', JSON.stringify(this.data)); }
  };

  const dev = {
    name, IR, sandbox, lsStore, disk, vocabMap, books, toasts,
    shelfCalls: () => shelfCalls,
    async init() {
      await IR.filestore.init();
      IR.cloud.saveCfg({ provider: 'custom', url: '', dir: 'InkLadder', user: '', pass: '', auto: false, syncKeys: true }, { noAuto: true, noUi: true });
      IR.cloud.init();
      return dev;
    },
    config(patch) {
      return IR.cloud.saveCfg(Object.assign({
        provider: 'custom', url: '', dir: 'InkLadder', user: 'alice', pass: 'secret', auto: false, syncKeys: true
      }, patch || {}), { noAuto: true, noUi: true });
    },
    sync(opts) { return IR.cloud.sync(Object.assign({ trigger: 'manual' }, opts || {})); },
    addWord(word, meaning, status = 'learning', display) { return IR.vocab.mark(word, display || word, status, meaning); },
    removeWord(word) { return IR.vocab.removeWord(word); },
    addBook(book) { return IR.bookStore.put(book); },
    updateBook(id, patch) {
      const cur = books.get(id);
      return IR.bookStore.put(Object.assign({}, cur, clone(patch)));
    },
    removeBook(id) { return IR.bookStore.remove(id); },
    saveSettings(fn) { if (fn) fn(IR.settings.data); IR.settings.save(); },
    cloudState() { try { return JSON.parse(ls.getItem('ir.cloud.state.v1') || 'null'); } catch (e) { return null; } },
    dispose() {
      for (const t of timers) { clearTimeout(t); clearInterval(t); }
      timers.clear();
    }
  };
  return dev;
}

const sampleBook = (id, title, extra = {}) => Object.assign({
  id, title, author: 'Test Author', source: 'import',
  blocks: [
    { type: 'p', text: 'The harbor went dark at midnight.' },
    { type: 'image', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xq0GAAAAAElFTkSuQmCC', alt: 'harbor map' },
    { type: 'p', text: 'Mira held the letter tight.' }
  ],
  cover: 'data:image/png;base64,AAAA',
  progress: { block: 1, offset: 0 },
  grpId: 'g1', readSeconds: 120, mode: 'scroll',
  stats: { finishedCount: 0, lastBlock: 1 }
}, extra);

/* ================= 主测试流程 ================= */
const dav = await createDavServer();
await dav.start();
const BASE = `${dav.base}/`;
const PA = '/dav/InkLadder';

const devices = [];
const newDevice = (name, settings, extra) => { const d = createDevice(name, settings, extra); devices.push(d); return d; };

try {
  /* ---- 0. 测试连接：错密码 401；正确密码会建目录 → 写探针 → 删探针 ---- */
  {
    const T = newDevice('T', defaultSettings('T'));
    await T.init();
    T.config({ url: BASE, dir: 'ProbeDir', pass: 'wrong-pass' });
    let err = await rejectOf(T.IR.cloud.testConnection());
    check('测试连接：密码错误返回 AUTH', !!(err && err.code === 'AUTH'), err && (err.code + ' ' + err.message));
    check('假 WebDAV 收到 401 鉴权', dav.log.some(e => !e.authOk && e.path === '/dav/ProbeDir'));
    T.config({ url: BASE, dir: 'ProbeDir', pass: 'secret' });
    const mark = dav.markLog();
    const r = await T.IR.cloud.testConnection();
    const reqs = dav.since(mark).map(e => e.method + ' ' + e.path);
    check('测试连接：成功建目录并清理探针', !!(r && r.ok), JSON.stringify(r));
    check('测试连接请求顺序含 MKCOL / PUT / DELETE', reqs.some(x => x.startsWith('MKCOL ')) && reqs.some(x => x.startsWith('PUT ')) && reqs.some(x => x.startsWith('DELETE ')), reqs.join(' ; '));
    check('探测文件已删除、目录保留', dav.dirs.has('/dav/ProbeDir') && Array.from(dav.files.keys()).every(k => !k.startsWith('/dav/ProbeDir/')), Array.from(dav.files.keys()).join(','));
    T.dispose();
  }

  /* ---- 1. 设备 A：首次同步上传设置 / 词库 / 书 / 进度 ---- */
  const settingsA = defaultSettings('A', {
    theme: 'sepia',
    api: { engine: 'youdao', youdao: { key: 'appid-A', apiKeys: 'keys-A', secret: 'sec-A' }, tencent: { secretId: 'sid-A', secretKey: 'skey-A' } },
    ai: { activeId: 'm1', models: [{ id: 'm1', name: 'Mock AI', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-A', model: 'mock-1' }] },
    reader: { keys: { prev: 'a', next: 'd', mark: 'm' }, readLog: { '2026-12-20': { sec: 600, books: ['bk1'] }, '2026-12-21': { sec: 300, books: [] } } },
    tts: { rate: 0.95, voice: 'en-US-AriaNeural' }
  });
  const A = newDevice('A', settingsA);
  await A.init();
  A.config({ url: BASE, dir: 'InkLadder', user: 'alice', pass: 'secret', auto: false, syncKeys: true });
  A.saveSettings();
  await A.addWord('dumb', 'a. 哑的, 不说话的, 无声音的\n[医] 哑的', 'learning');
  await A.addWord('clean', 'adj. 干净的\nv. 清洁', 'known');
  await A.addBook(sampleBook('bk1', 'Homeland', { progress: { block: 3, offset: 10 }, grpId: 'group-A', readSeconds: 321, stats: { finishedCount: 1, lastBlock: 3 } }));
  await A.addBook(sampleBook('bk2', '山巅'));
  const firstMark = dav.markLog();
  const rA1 = await A.sync();
  check('A 首次同步成功', !!(rA1 && rA1.ok), JSON.stringify(rA1 && rA1.summary));
  check('A 首次推了设置/词库/书/进度', rA1.summary.pushed.settings >= 1 && rA1.summary.pushed.vocab >= 1 && rA1.summary.pushed.books === 2 && rA1.summary.pushed.meta === 2, JSON.stringify(rA1.summary.pushed));

  const manifest1 = dav.json(PA + '/manifest.json');
  const remoteSettings1 = dav.json(PA + '/settings.json');
  const remoteVocab1 = dav.json(PA + '/vocab.json');
  const remoteBook1 = dav.json(PA + '/book-bk1.json');
  const remoteMeta1 = dav.json(PA + '/meta-bk1.json');
  check('云端生成 manifest.json 且 app 正确', !!(manifest1 && manifest1.app === 'inkladder-cloud' && manifest1.version === 1));
  check('云端 settings.json 与 manifest 时间戳一致', !!(remoteSettings1 && manifest1.settings.updatedAt === remoteSettings1.updatedAt && remoteSettings1.updatedAt > 0), manifest1.settings.updatedAt + ' / ' + (remoteSettings1 && remoteSettings1.updatedAt));
  check('云端设置不含本机 storageDir', !!(remoteSettings1 && remoteSettings1.settings && !('storageDir' in remoteSettings1.settings)));
  check('云端设置含主题/密钥/模型 Key', !!(remoteSettings1.settings.theme === 'sepia' && remoteSettings1.settings.api.youdao.secret === 'sec-A' && remoteSettings1.settings.ai.models[0].apiKey === 'sk-A' && remoteSettings1.settings.tts.voice === 'en-US-AriaNeural'));
  check('云端词库含两个词及完整释义', !!(Array.isArray(remoteVocab1) && remoteVocab1.length === 2 && remoteVocab1.find(x => x.word === 'dumb').meaning.includes('[医]') && remoteVocab1.find(x => x.word === 'clean').meaning.includes('清洁')));
  check('云端书本内容保留图片且不含进度字段', !!(remoteBook1 && remoteBook1.kind === 'book-content' && remoteBook1.content.blocks.some(b => b.type === 'image' && b.src.startsWith('data:image/png')) && !('progress' in remoteBook1.content) && !('grpId' in remoteBook1.content) && !('readSeconds' in remoteBook1.content)));
  check('云端进度文件独立保存进度/分组/统计', !!(remoteMeta1 && remoteMeta1.kind === 'book-meta' && remoteMeta1.meta.progress.block === 3 && remoteMeta1.meta.grpId === 'group-A' && remoteMeta1.meta.readSeconds === 321));
  check('manifest 记录两本书的内容哈希与进度时间', !!(manifest1.books.bk1 && manifest1.books.bk1.contentHash && manifest1.books.bk1.metaUpdatedAt > 0 && manifest1.books.bk2 && manifest1.books.bk2.contentHash));
  check('首次同步带上了 Basic 鉴权', dav.since(firstMark).filter(e => e.path.startsWith('/dav/InkLadder/')).every(e => e.authOk));
  check('首次同步未验证不必要的不存在文件', !dav.files.has(PA + '/vocab-tombstones.json'));

  /* 无变化再同步：不产生 PUT */
  const noopMark = dav.markLog();
  const rA2 = await A.sync();
  const noopReqs = dav.since(noopMark).map(e => e.method + ' ' + e.path);
  check('A 无变化再同步不上传任何文件', rA2.summary.pushedTotal === 0 && rA2.summary.pulledTotal === 0 && noopReqs.every(x => x.startsWith('GET ')), noopReqs.join(' ; '));
  check('A 无变化时只读 manifest.json', noopReqs.length === 1 && noopReqs[0] === 'GET ' + PA + '/manifest.json', noopReqs.join(' ; '));

  /* ---- 2. 设备 B：空本机首次同步，拉取设置 / 词库 / 书 / 进度 ---- */
  const settingsB = defaultSettings('B', {
    theme: 'light',
    api: { engine: 'auto', youdao: { key: 'appid-B', apiKeys: '', secret: 'sec-B' } },
    ai: { models: [] },
    reader: { keys: { prev: 'ArrowLeft', next: 'ArrowRight' }, readLog: { '2026-12-22': { sec: 120, books: ['bkB'] } } },
    tts: { rate: 0.8 }
  });
  const B = newDevice('B', settingsB);
  await B.init();
  B.config({ url: BASE, dir: 'InkLadder', user: 'alice', pass: 'secret', auto: false, syncKeys: true });
  const bMark = dav.markLog();
  const rB1 = await B.sync();
  check('B 空本机首次同步成功且不反推覆盖云端', !!(rB1 && rB1.ok && rB1.summary.pushedTotal === 0 && rB1.summary.pulled.settings === 1 && rB1.summary.pulled.books === 2 && rB1.summary.pulled.meta === 2), JSON.stringify(rB1 && rB1.summary));
  check('B 拉到设置：主题/发音/密钥/模型/AI', B.IR.settings.data.theme === 'sepia' && B.IR.settings.data.tts.rate === 0.95 && B.IR.settings.data.api.youdao.secret === 'sec-A' && B.IR.settings.data.ai.models[0] && B.IR.settings.data.ai.models[0].apiKey === 'sk-A', JSON.stringify({ theme: B.IR.settings.data.theme, y: B.IR.settings.data.api.youdao }));
  check('B 保留本机 storageDir', B.IR.settings.data.storageDir === 'C:\\local\\B', B.IR.settings.data.storageDir);
  check('B 合并按键配置（含远端新键）', B.IR.settings.data.reader.keys.prev === 'a' && B.IR.settings.data.reader.keys.next === 'd' && B.IR.settings.data.reader.keys.mark === 'm');
  check('B 阅读日志按天合并（远端两天 + 本机一天）', !!(B.IR.settings.data.reader.readLog['2026-12-20'] && B.IR.settings.data.reader.readLog['2026-12-21'] && B.IR.settings.data.reader.readLog['2026-12-22']));
  check('B 拉到词库 2 词并写入本机/磁盘', B.vocabMap.size === 2 && B.vocabMap.get('dumb').meaning.includes('[医]') && !!(B.disk.get('vocab.json') || '').includes('dumb'), 'size=' + B.vocabMap.size);
  const bBk1 = B.books.get('bk1');
  check('B 拉到书本 bk1 内容（含图片）与进度/分组', !!(bBk1 && bBk1.title === 'Homeland' && bBk1.blocks.some(x => x.type === 'image' && x.src.startsWith('data:image/png')) && bBk1.progress.block === 3 && bBk1.grpId === 'group-A' && bBk1.readSeconds === 321 && bBk1.stats.finishedCount === 1));
  check('B 拉到第二本书并刷新书架', B.books.has('bk2') && B.shelfCalls() >= 1 && B.disk.has('books/bk1.json') && B.disk.has('books/bk2.json'), 'shelf=' + B.shelfCalls());
  const bReqs = dav.since(bMark);
  check('B 拉取阶段没有 PUT/DELETE', bReqs.every(e => e.method === 'GET' || e.method === 'MKCOL'), bReqs.map(e => e.method + ' ' + e.path).join(' ; '));
  check('B 读取了 vocab.json 与书/进度文件', bReqs.some(e => e.path === PA + '/vocab.json') && bReqs.some(e => e.path === PA + '/book-bk1.json') && bReqs.some(e => e.path === PA + '/meta-bk1.json'));

  /* ---- 3. B 阅读更新进度：只传 meta，不重传整本书；A 拉取进度 ---- */
  const contentPutsBefore = dav.count('PUT', PA + '/book-bk1.json');
  const oldManifestMetaAt = dav.json(PA + '/manifest.json').books.bk1.metaUpdatedAt;
  await sleep(8);
  await B.updateBook('bk1', { progress: { block: 12, offset: 4 }, readSeconds: 777, stats: { finishedCount: 1, lastBlock: 12 } });
  const rB2 = await B.sync();
  check('B 进度更新只上传 meta 不上传正文', rB2.summary.pushed.meta === 1 && rB2.summary.pushed.books === 0 && dav.count('PUT', PA + '/book-bk1.json') === contentPutsBefore, JSON.stringify(rB2.summary.pushed));
  const manifest2 = dav.json(PA + '/manifest.json');
  const meta2 = dav.json(PA + '/meta-bk1.json');
  check('云端 meta 与 manifest 更新为新进度', meta2.meta.progress.block === 12 && meta2.meta.readSeconds === 777 && manifest2.books.bk1.metaUpdatedAt > oldManifestMetaAt);
  const aShelfBefore = A.shelfCalls();
  const rA3 = await A.sync();
  const aBk1 = A.books.get('bk1');
  check('A 拉取到新进度并保留本地正文图片', !!(aBk1 && aBk1.progress.block === 12 && aBk1.readSeconds === 777 && aBk1.blocks.some(x => x.type === 'image')), JSON.stringify(aBk1 && aBk1.progress));
  check('A 拉进度后刷新书架且未回传', rA3.summary.pushedTotal === 0 && rA3.summary.pulled.meta === 1 && A.shelfCalls() > aShelfBefore, JSON.stringify(rA3.summary));

  /* ---- 4. 设置冲突：B 先改、A 后改并上传，B 应拉取 A 的设置同时按天合并 B 自己的阅读日志并回传合并结果 ---- */
  B.saveSettings(s => { s.theme = 'B-theme'; s.reader.readLog['2026-12-24'] = { sec: 55, books: ['bkB'] }; });
  await sleep(20);
  A.saveSettings(s => {
    s.theme = 'night';
    s.tts.rate = 1.05;
    s.api.youdao.secret = 'sec-A2';
    s.reader.keys.next = 'ArrowRight';
    s.reader.readLog['2026-12-23'] = { sec: 200, books: [] };
    s.reader.readLog['2026-12-20'].sec = 700;
  });
  const rA4 = await A.sync();
  check('A 上传新设置', rA4.summary.pushed.settings === 1 && dav.json(PA + '/settings.json').settings.theme === 'night', JSON.stringify(rA4.summary.pushed));
  const rB3 = await B.sync();
  const bSet = B.IR.settings.data;
  check('B 远端较新：主题与密钥跟随 A', bSet.theme === 'night' && bSet.api.youdao.secret === 'sec-A2' && bSet.tts.rate === 1.05 && bSet.reader.keys.next === 'ArrowRight', JSON.stringify({ theme: bSet.theme, next: bSet.reader.keys.next, sec: bSet.api.youdao.secret }));
  check('B 阅读日志冲突合并：A 的 20/21/23 + B 的 22/24 都在', !!(bSet.reader.readLog['2026-12-20'] && bSet.reader.readLog['2026-12-20'].sec === 700 && bSet.reader.readLog['2026-12-23'] && bSet.reader.readLog['2026-12-22'] && bSet.reader.readLog['2026-12-24']), JSON.stringify(bSet.reader.readLog && Object.keys(bSet.reader.readLog)));
  check('B 把合并后的设置回传云端（计数不重复）', rB3.summary.pulled.settings === 1 && rB3.summary.pushed.settings === 1 && dav.json(PA + '/settings.json').settings.reader.readLog['2026-12-24'].sec === 55, JSON.stringify(rB3.summary));
  const rA5 = await A.sync();
  check('A 拿到 B 的阅读日志并保持新主题', A.IR.settings.data.theme === 'night' && A.IR.settings.data.reader.readLog['2026-12-24'] && A.IR.settings.data.reader.readLog['2026-12-24'].sec === 55 && rA5.summary.pushedTotal === 0, JSON.stringify(rA5.summary));

  /* ---- 4b. 书架分组随设置同步：手机本地较新的设置不能把云端分组覆盖成空；PC 遇到空分组要补回 ---- */
  {
    const PE = '/dav/InkLadderGroups';
    const E = newDevice('E', defaultSettings('E', {
      theme: 'pc-theme',
      shelf: { groups: [{ id: 'g_pc', name: 'Weird School', icon: '📚', createdAt: 1000, updatedAt: 2000 }] }
    }));
    await E.init();
    E.config({ url: BASE, dir: 'InkLadderGroups', user: 'alice', pass: 'secret', auto: false, syncKeys: true });
    E.saveSettings();
    await E.addBook(sampleBook('gbk1', 'Homeland', { grpId: 'g_pc' }));
    const rE1 = await E.sync();
    check('E 首次同步上传书本与分组', rE1.summary.pushed.books === 1 && !!(dav.json(PE + '/settings.json').settings.shelf.groups || []).find(g => g.id === 'g_pc'), JSON.stringify(rE1.summary));

    const F = newDevice('F', defaultSettings('F', { theme: 'phone-theme' }));
    await F.init();
    F.config({ url: BASE, dir: 'InkLadderGroups', user: 'alice', pass: 'secret', auto: false, syncKeys: true });
    await sleep(10);
    F.saveSettings(s => { s.theme = 'phone-theme'; s.reader.readLog = s.reader.readLog || {}; s.reader.readLog['2026-12-25'] = { sec: 30, books: [] }; });
    const rF1 = await F.sync();
    const fGroups = F.IR.settings.data.shelf.groups || [];
    check('F 手机先改设置再同步：拉取到书且合并保留云端分组',
      F.books.has('gbk1') && fGroups.some(g => g.id === 'g_pc') && (dav.json(PE + '/settings.json').settings.shelf.groups || []).some(g => g.id === 'g_pc'),
      JSON.stringify({ books: [...F.books.keys()], groups: fGroups, summary: rF1.summary }));

    /* 模拟旧版手机把云端 settings.json 的分组写成空数组（时间更新） */
    const bad = dav.json(PE + '/settings.json');
    bad.updatedAt = Date.now() + 50;
    bad.settings.shelf = { groups: [] };
    dav.putRaw(PE + '/settings.json', JSON.stringify(bad));
    const mf = dav.json(PE + '/manifest.json');
    mf.settings.updatedAt = bad.updatedAt;
    dav.putRaw(PE + '/manifest.json', JSON.stringify(mf));
    await sleep(10);
    E.saveSettings(s => { s.theme = 'pc-theme-2'; });
    const rE2 = await E.sync();
    const eGroups = E.IR.settings.data.shelf.groups || [];
    check('E 远端缺分组：保留本机分组并自动补传云端',
      eGroups.some(g => g.id === 'g_pc') && (dav.json(PE + '/settings.json').settings.shelf.groups || []).some(g => g.id === 'g_pc') && rE2.summary.pushed.settings >= 1,
      JSON.stringify({ groups: eGroups, pushed: rE2.summary.pushed, remote: dav.json(PE + '/settings.json').settings.shelf.groups }));

    /* 删除分组会带墓碑同步，另一台设备的旧分组不会复活 */
    await sleep(80);
    const delAt = Date.now() + 10000;
    E.saveSettings(s => { s.shelf.groups = []; s.shelf.groupTombs = { g_pc: delAt }; });
    await E.sync();
    await F.sync();
    check('删除分组同步到另一台设备且不复活', !(F.IR.settings.data.shelf.groups || []).some(g => g.id === 'g_pc'), JSON.stringify(F.IR.settings.data.shelf));
  }

  /* ---- 4c. 翻译接口与大模型配置：手机本地较新的空设置不能覆盖云端 Key/模型；PC 遇到空云端自动补回 ---- */
  {
    const PApi = '/dav/InkLadderApi';
    const P = newDevice('P', defaultSettings('P', {
      api: { engine: 'youdao', youdao: { key: 'pc-app', apiKeys: 'pc-keys', secret: 'pc-secret' } },
      ai: { activeId: 'm_pc', models: [{ id: 'm_pc', name: 'PC Model', baseUrl: 'https://api.pc/v1', apiKey: 'sk-pc', model: 'deepseek' }] }
    }));
    await P.init();
    P.config({ url: BASE, dir: 'InkLadderApi', user: 'alice', pass: 'secret', auto: false, syncKeys: true });
    P.saveSettings();
    await P.sync();
    const pm = dav.json(PApi + '/settings.json');
    check('P 上传云端包含翻译接口 Key 与大模型 Key', pm.settings.api.youdao.secret === 'pc-secret' && pm.settings.api.youdao.apiKeys === 'pc-keys' && pm.settings.ai.models.some(m => m.id === 'm_pc' && m.apiKey === 'sk-pc'), JSON.stringify(pm.settings.api.youdao));

    const Q = newDevice('Q', defaultSettings('Q', {
      api: { engine: 'auto', youdao: { key: '', apiKeys: '', secret: '' } },
      ai: { activeId: '', models: [] }
    }));
    await Q.init();
    Q.config({ url: BASE, dir: 'InkLadderApi', user: 'alice', pass: 'secret', auto: false, syncKeys: true });
    await sleep(10);
    Q.saveSettings(s => { s.theme = 'phone-theme'; s.reader.readLog = s.reader.readLog || {}; s.reader.readLog['2026-12-26'] = { sec: 12, books: [] }; });
    const rQ1 = await Q.sync();
    const q = Q.IR.settings.data;
    check('Q 手机较新设置同步：拿到 PC 的有道 Key 与大模型配置且不覆盖云端',
      q.api.youdao.key === 'pc-app' && q.api.youdao.apiKeys === 'pc-keys' && q.api.youdao.secret === 'pc-secret' && q.ai.models.some(m => m.id === 'm_pc' && m.name === 'PC Model' && m.apiKey === 'sk-pc') && q.ai.activeId === 'm_pc',
      JSON.stringify({ youdao: { key: q.api.youdao.key, secret: q.api.youdao.secret }, models: (q.ai.models || []).map(m => [m.id, m.name, m.apiKey]), activeId: q.ai.activeId, summary: rQ1.summary }));
    const pm2 = dav.json(PApi + '/settings.json');
    check('Q 推送后云端仍保留接口 Key 与大模型', pm2.settings.api.youdao.secret === 'pc-secret' && pm2.settings.ai.models.some(m => m.id === 'm_pc' && m.apiKey === 'sk-pc'));

    /* 模拟旧版手机把云端 Key/模型清空，PC 再同步应保留本机配置并补传 */
    const blank = dav.json(PApi + '/settings.json');
    blank.updatedAt = Date.now() + 50;
    blank.settings.api.youdao = { key: '', apiKeys: '', secret: '' };
    blank.settings.ai = { activeId: '', models: [] };
    dav.putRaw(PApi + '/settings.json', JSON.stringify(blank));
    const pmf = dav.json(PApi + '/manifest.json');
    pmf.settings.updatedAt = blank.updatedAt;
    dav.putRaw(PApi + '/manifest.json', JSON.stringify(pmf));
    const rP2 = await P.sync();
    const p2 = P.IR.settings.data;
    const pm3 = dav.json(PApi + '/settings.json');
    check('P 远端 Key/模型被清空：保留本机配置并自动补传云端',
      p2.api.youdao.secret === 'pc-secret' && p2.ai.models.some(m => m.id === 'm_pc' && m.apiKey === 'sk-pc') && pm3.settings.api.youdao.secret === 'pc-secret' && pm3.settings.ai.models.some(m => m.id === 'm_pc' && m.apiKey === 'sk-pc') && rP2.summary.pushed.settings >= 1 && rP2.summary.pulled.settings === 1,
      JSON.stringify({ pushed: rP2.summary.pushed, pulled: rP2.summary.pulled, remoteKey: pm3.settings.api.youdao.secret, remoteModels: (pm3.settings.ai.models || []).length }));
  }

  /* ---- 4d. 云端 vocab.json 损坏 / 包装格式：自动备份并用本机词库修复，不阻塞设置与书本同步 ---- */
  {
    const PV = '/dav/InkLadderVocabRepair';
    const R1 = newDevice('R1', defaultSettings('R1'));
    await R1.init();
    R1.config({ url: BASE, dir: 'InkLadderVocabRepair', user: 'alice', pass: 'secret', auto: false, syncKeys: true });
    await R1.addWord('resilient', 'adj. 有韧性的', 'learning');
    await R1.addWord('dumb', 'a. 哑的', 'known');
    await R1.addBook(sampleBook('rbk1', 'Recovery Book'));
    const rR1 = await R1.sync();
    check('词库修复准备：R1 首次上传成功', !!(rR1 && rR1.ok && dav.json(PV + '/vocab.json').length === 2), JSON.stringify(rR1 && rR1.summary));

    const corruptText = '[{"word":"truncated"';
    const mf1 = dav.json(PV + '/manifest.json');
    mf1.vocab.updatedAt = Date.now() + 1000;
    dav.putRaw(PV + '/manifest.json', JSON.stringify(mf1));
    dav.putRaw(PV + '/vocab.json', corruptText);
    await R1.addWord('localnew', 'adj. 本机新增', 'learning');
    await R1.updateBook('rbk1', { progress: { block: 2, offset: 1 } });
    await sleep(10);
    const rR2 = await R1.sync();
    const cloudVocab2 = dav.json(PV + '/vocab.json');
    const backupBuf = dav.files.get(PV + '/vocab.corrupt-backup.json');
    const warn2 = (rR2.summary && rR2.summary.warnings && rR2.summary.warnings[0]) || '';
    check('云端 vocab.json 截断损坏：自动备份坏文件并用本机词库重建，不覆盖本机词条',
      !!(rR2 && rR2.ok && Array.isArray(cloudVocab2) && cloudVocab2.length === 3 && ['resilient', 'dumb', 'localnew'].every(w => cloudVocab2.some(x => x.word === w)) &&
        R1.vocabMap.has('resilient') && R1.vocabMap.has('dumb') && R1.vocabMap.has('localnew') &&
        !!backupBuf && backupBuf.toString('utf8') === corruptText && /云端词库文件损坏/.test(warn2) && /vocab\.corrupt-backup\.json/.test(warn2)),
      JSON.stringify({ ok: rR2 && rR2.ok, cloud: (cloudVocab2 || []).map(x => x.word), warn: warn2, backup: backupBuf && backupBuf.toString('utf8'), pushed: rR2 && rR2.summary.pushed }));
    check('云端词库修复后设置/书本同步继续完成（不被词库损坏卡死）',
      rR2.ok && rR2.summary.pushed.vocab >= 1 && dav.json(PV + '/manifest.json').books.rbk1 && dav.json(PV + '/manifest.json').books.rbk1.metaUpdatedAt > 0,
      JSON.stringify(rR2.summary));

    const backupPuts = dav.count('PUT', PV + '/vocab.corrupt-backup.json');
    const rR3 = await R1.sync();
    check('词库修复后再次同步：不再重复备份、不再报损坏且已是最新',
      !!(rR3 && rR3.ok && rR3.summary.pushedTotal === 0 && !(rR3.summary.warnings || []).length && dav.count('PUT', PV + '/vocab.corrupt-backup.json') === backupPuts),
      JSON.stringify({ pushed: rR3.summary.pushedTotal, warnings: rR3.summary.warnings, backupPuts }));

    /* 兼容 { entries:[...] } 包装格式：正常读取合并，不触发损坏修复 */
    const wrapped = { app: 'inkread', entries: [{ word: 'wrapped', display: 'wrapped', meaning: 'n. 包装词', status: 'learning', source: 'reader', updatedAt: Date.now() + 5, addedAt: Date.now() }] };
    const mf2 = dav.json(PV + '/manifest.json');
    mf2.vocab.updatedAt = Date.now() + 2000; mf2.tombstones.updatedAt = mf2.vocab.updatedAt;
    dav.putRaw(PV + '/manifest.json', JSON.stringify(mf2));
    dav.putRaw(PV + '/vocab.json', JSON.stringify(wrapped));
    const rR4 = await R1.sync();
    const cloudVocab4 = dav.json(PV + '/vocab.json');
    check('云端词库是 {entries:[...]} 包装格式时兼容读取并合并，不误判损坏',
      !!(rR4 && rR4.ok && R1.vocabMap.has('wrapped') && R1.vocabMap.has('resilient') && Array.isArray(cloudVocab4) && cloudVocab4.length === 4 && !(rR4.summary.warnings || []).length),
      JSON.stringify({ words: Array.from(R1.vocabMap.keys()), cloud: (cloudVocab4 || []).map(x => x.word), warnings: rR4.summary.warnings }));

    /* 空本机遇到坏云端词库：不能拿空词库覆盖云端，保持保护性报错 */
    const mf3 = dav.json(PV + '/manifest.json');
    mf3.vocab.updatedAt = Date.now() + 3000;
    dav.putRaw(PV + '/manifest.json', JSON.stringify(mf3));
    dav.putRaw(PV + '/vocab.json', 'not-json-at-all');
    const Rempty = newDevice('Rempty', defaultSettings('Rempty'));
    await Rempty.init();
    Rempty.config({ url: BASE, dir: 'InkLadderVocabRepair', user: 'alice', pass: 'secret', auto: false, syncKeys: true });
    const eR = await rejectOf(Rempty.sync());
    check('本机词库为空且云端词库损坏：仍停止同步并保留云端原文件不覆盖',
      !!(eR && eR.code === 'BADJSON' && dav.files.get(PV + '/vocab.json').toString('utf8') === 'not-json-at-all' && Rempty.vocabMap.size === 0),
      JSON.stringify({ code: eR && eR.code, msg: eR && eR.message, cloud: dav.files.get(PV + '/vocab.json').toString('utf8') }));
  }

  /* ---- 5. 关闭「同步 API Key」：云端不存密钥，拉取不覆盖本机密钥 ---- */
  const C = newDevice('C', defaultSettings('C', {
    theme: 'c-theme',
    api: { engine: 'youdao', youdao: { key: 'c-app', apiKeys: 'c-keys', secret: 'c-secret' }, tencent: { secretId: 'c-sid', secretKey: 'c-skey' } },
    ai: { models: [{ id: 'cm', name: 'C model', apiKey: 'sk-C', model: 'mc' }] },
    reader: { keys: { prev: 'j', next: 'l' } }
  }));
  await C.init();
  C.config({ url: BASE, dir: 'NoKeys', user: 'alice', pass: 'secret', syncKeys: false });
  await C.sync();
  const nkSet = dav.json('/dav/NoKeys/settings.json');
  check('syncKeys=false：云端设置清空翻译密钥与模型 Key', !!(nkSet && nkSet.settings.api.youdao.secret === '' && nkSet.settings.api.youdao.key === '' && nkSet.settings.api.youdao.apiKeys === '' && nkSet.settings.api.tencent.secretKey === '' && nkSet.settings.ai.models[0].apiKey === ''), JSON.stringify(nkSet && nkSet.settings.api));
  check('syncKeys=false：非密钥设置照常同步', !!(nkSet && nkSet.settings.theme === 'c-theme' && nkSet.settings.reader.keys.prev === 'j' && !('storageDir' in nkSet.settings)));
  const D = newDevice('D', defaultSettings('D', {
    theme: 'd-theme',
    api: { engine: 'tencent', youdao: { key: 'd-app', apiKeys: '', secret: 'd-secret' } },
    ai: { models: [{ id: 'cm', name: 'D local view', apiKey: 'sk-D', model: 'mc' }] },
    reader: { keys: { prev: 'k', next: ';' } }
  }));
  await D.init();
  D.config({ url: BASE, dir: 'NoKeys', user: 'alice', pass: 'secret', syncKeys: false });
  await D.sync();
  check('syncKeys=false：D 拉取后保留自己的本机密钥', D.IR.settings.data.theme === 'c-theme' && D.IR.settings.data.api.youdao.secret === 'd-secret' && D.IR.settings.data.api.youdao.key === 'd-app' && D.IR.settings.data.ai.models.some(m => m.id === 'cm' && m.apiKey === 'sk-D'), JSON.stringify(D.IR.settings.data.api.youdao));
  D.saveSettings(s => { s.theme = 'd-new-theme'; });
  await D.sync();
  const nkAfterD = dav.json('/dav/NoKeys/settings.json');
  check('syncKeys=false：D 上传新设置时云端仍不含 Key', nkAfterD.settings.theme === 'd-new-theme' && nkAfterD.settings.api.youdao.secret === '' && nkAfterD.settings.ai.models.every(m => !m.apiKey), JSON.stringify(nkAfterD.settings.api.youdao));
  await C.sync();
  check('syncKeys=false：C 拉到 D 的新主题且本机密钥不被清空', C.IR.settings.data.theme === 'd-new-theme' && C.IR.settings.data.api.youdao.secret === 'c-secret' && C.IR.settings.data.api.tencent.secretKey === 'c-skey' && C.IR.settings.data.ai.models.some(m => m.id === 'cm' && m.apiKey === 'sk-C'), JSON.stringify(C.IR.settings.data.api.youdao));

  /* ---- 6. 词库删除（带墓碑）跨端同步；删除后重新标记让墓碑失效 ---- */
  await A.removeWord('clean');
  const rA6 = await A.sync();
  const vAfterDel = dav.json(PA + '/vocab.json');
  const tAfterDel = dav.json(PA + '/vocab-tombstones.json');
  check('A 删除词：云端词库移除、墓碑记录时间', !!(Array.isArray(vAfterDel) && !vAfterDel.some(x => x.word === 'clean') && vAfterDel.some(x => x.word === 'dumb') && Array.isArray(tAfterDel) && tAfterDel.some(t => t.word === 'clean' && t.at > 0) && rA6.summary.pushed.vocab >= 1), JSON.stringify(tAfterDel));
  const tAtDel = tAfterDel.find(t => t.word === 'clean').at;
  await B.sync();
  check('B 同步删除本机 clean 并保存墓碑', !B.vocabMap.has('clean') && B.vocabMap.has('dumb') && !!(B.disk.get('vocab-tombstones.json') || '').includes('clean'), 'size=' + B.vocabMap.size);

  await sleep(20);
  await A.addWord('clean', 'adj. 干净的；清洁的（重标）', 'known');
  const rA7 = await A.sync();
  const vAfterReadd = dav.json(PA + '/vocab.json');
  const tAfterReadd = dav.json(PA + '/vocab-tombstones.json');
  check('A 重新标记：云端词库恢复且墓碑清空', !!(Array.isArray(vAfterReadd) && vAfterReadd.some(x => x.word === 'clean' && x.meaning.includes('重标')) && Array.isArray(tAfterReadd) && !tAfterReadd.some(t => t.word === 'clean') && rA7.summary.pushed.vocab >= 1), JSON.stringify(tAfterReadd));
  await B.sync();
  check('B 同步后重新拿到 clean 新释义', !!(B.vocabMap.has('clean') && B.vocabMap.get('clean').meaning.includes('重标')) && !(B.disk.get('vocab-tombstones.json') || '').includes('clean'), B.vocabMap.get('clean') && B.vocabMap.get('clean').meaning);

  /* ---- 7. 删书：跨端删除，不复活；远端删除后本机又读了 → 以本机为准复活 ---- */
  const delMark = dav.markLog();
  await A.removeBook('bk2');
  const rA8 = await A.sync();
  const manifestDel = dav.json(PA + '/manifest.json');
  check('A 删书：云端 manifest 写删除墓碑并删除正文/进度文件', !!(manifestDel.books.bk2 && manifestDel.books.bk2.deletedAt > 0 && !dav.files.has(PA + '/book-bk2.json') && !dav.files.has(PA + '/meta-bk2.json') && rA8.summary.pushed.deleted === 1), JSON.stringify(manifestDel.books.bk2));
  check('A 删书使用 DELETE 方法', dav.since(delMark).some(e => e.method === 'DELETE' && e.path === PA + '/book-bk2.json') && dav.since(delMark).some(e => e.method === 'DELETE' && e.path === PA + '/meta-bk2.json'));
  const bShelfBefore = B.shelfCalls();
  const rB4 = await B.sync();
  check('B 同步后删除本机 bk2 并刷新书架', !B.books.has('bk2') && !B.disk.has('books/bk2.json') && B.books.has('bk1') && rB4.summary.pulled.deleted === 1 && B.shelfCalls() > bShelfBefore, JSON.stringify(rB4.summary.pulled));
  const rB5 = await B.sync();
  const rA9 = await A.sync();
  check('删书后再同步不会复活', !B.books.has('bk2') && !A.books.has('bk2') && rB5.summary.pushedTotal === 0 && rA9.summary.pushedTotal === 0 && !dav.files.has(PA + '/book-bk2.json'));

  /* 远端删除后，B 在本机又读/改了 bk3 → B 复活并重新上传，A 再拉回 */
  await A.addBook(sampleBook('bk3', 'Revive Me'));
  await A.sync();
  await B.sync();
  check('准备：bk3 已同步到 B', B.books.has('bk3') && dav.files.has(PA + '/book-bk3.json'));
  await A.removeBook('bk3');
  await A.sync();
  check('A 删 bk3 后云端已墓碑', !!(dav.json(PA + '/manifest.json').books.bk3.deletedAt > 0 && !dav.files.has(PA + '/book-bk3.json')));
  await sleep(20);
  await B.updateBook('bk3', { progress: { block: 9, offset: 0 }, readSeconds: 900 });
  const rB6 = await B.sync();
  const manifestRevive = dav.json(PA + '/manifest.json');
  check('B 在删除后更新过 → 保留并重新上传复活', !!(B.books.has('bk3') && manifestRevive.books.bk3 && manifestRevive.books.bk3.deletedAt === 0 && dav.files.has(PA + '/book-bk3.json') && dav.files.has(PA + '/meta-bk3.json') && dav.json(PA + '/meta-bk3.json').meta.progress.block === 9), JSON.stringify(manifestRevive.books.bk3));
  await A.sync();
  check('A 再同步拿回复活的 bk3 与新进度', !!(A.books.has('bk3') && A.books.get('bk3').progress.block === 9 && A.books.get('bk3').readSeconds === 900));

  /* ---- 8. 中途失败恢复：manifest 写入失败时，本机基线不提交，下次重试能补上 ---- */
  {
    /* 8a. 设置：settings.json PUT 成功但 manifest PUT 失败 */
    await sleep(8);
    A.saveSettings(s => { s.theme = 'fail-theme'; });
    const beforeSynced = A.cloudState().settings.syncedAt;
    dav.failNext('PUT', p => p === PA + '/manifest.json', 500);
    const e1 = await rejectOf(A.sync());
    check('设置推送遇 manifest 失败会报错', !!(e1 && e1.code === 'HTTP'), e1 && (e1.code + ' ' + e1.message));
    check('失败后本机设置基线未提交', A.cloudState().settings.syncedAt === beforeSynced, 'before=' + beforeSynced + ' after=' + (A.cloudState() && A.cloudState().settings.syncedAt));
    check('失败后远程 manifest 还是旧主题时间', dav.json(PA + '/manifest.json').settings.updatedAt < dav.json(PA + '/settings.json').updatedAt);
    const rRetry = await A.sync();
    const manAfter = dav.json(PA + '/manifest.json');
    const setAfter = dav.json(PA + '/settings.json');
    check('重试后 manifest 对齐设置文件', rRetry.summary.pushed.settings >= 1 && manAfter.settings.updatedAt === setAfter.updatedAt && setAfter.settings.theme === 'fail-theme', JSON.stringify(rRetry.summary.pushed));
    await B.sync();
    check('B 能拉到重试后上传的主题', B.IR.settings.data.theme === 'fail-theme', B.IR.settings.data.theme);
  }
  {
    /* 8b. 书本进度：meta PUT 成功但 manifest 失败 → 重试必须重新推 meta 并提交 manifest */
    await sleep(8);
    await B.updateBook('bk1', { progress: { block: 21, offset: 0 } });
    const before = B.cloudState().books.bk1;
    dav.failNext('PUT', p => p === PA + '/manifest.json', 500);
    const e2 = await rejectOf(B.sync());
    check('进度推送遇 manifest 失败会报错', !!(e2 && e2.code === 'HTTP'));
    check('进度失败后本机 syncedMetaAt 未提交', B.cloudState().books.bk1.syncedMetaAt === before.syncedMetaAt, 'before=' + before.syncedMetaAt + ' after=' + (B.cloudState().books.bk1 || {}).syncedMetaAt);
    check('进度失败时 manifest 仍指向旧进度', dav.json(PA + '/manifest.json').books.bk1.metaUpdatedAt === before.syncedMetaAt);
    const rRetryB = await B.sync();
    check('重试后进度 meta 再次上传且 manifest 更新', rRetryB.summary.pushed.meta >= 1 && dav.json(PA + '/manifest.json').books.bk1.metaUpdatedAt === dav.json(PA + '/meta-bk1.json').updatedAt && dav.json(PA + '/meta-bk1.json').meta.progress.block === 21, JSON.stringify(rRetryB.summary.pushed));
    await A.sync();
    check('A 拉到重试后的进度 block=21', A.books.get('bk1').progress.block === 21, JSON.stringify(A.books.get('bk1').progress));
  }
  {
    /* 8c. 词库：vocab.json PUT 成功但 manifest 失败 → 本地 localDirty 保留，重试后提交 */
    await sleep(8);
    await A.addWord('resilient', 'adj. 有韧性的', 'learning');
    const before = A.cloudState().vocab;
    dav.failNext('PUT', p => p === PA + '/manifest.json', 500);
    const e3 = await rejectOf(A.sync());
    check('词库推送遇 manifest 失败会报错', !!(e3 && e3.code === 'HTTP'));
    check('词库失败后 localDirty 保留 / remoteSig 未更新', !!(A.cloudState().vocab.localDirty === true && A.cloudState().vocab.remoteSig === before.remoteSig), JSON.stringify(A.cloudState().vocab));
    const rRetryA = await A.sync();
    const manR = dav.json(PA + '/manifest.json');
    const vocabR = dav.json(PA + '/vocab.json');
    check('词库重试成功并写入 manifest', rRetryA.summary.pushed.vocab >= 1 && vocabR.some(x => x.word === 'resilient') && manR.vocab.updatedAt > 0 && A.cloudState().vocab.localDirty === false, JSON.stringify(rRetryA.summary.pushed));
    await B.sync();
    check('B 拉到重试后的新词 resilient', B.vocabMap.has('resilient') && B.vocabMap.get('resilient').meaning.includes('韧性'), B.vocabMap.get('resilient') && B.vocabMap.get('resilient').meaning);
  }

  /* ---- 9. 坏清单 / 高版本清单保护：拒绝同步且不覆盖本地 ---- */
  {
    const goodManifest = dav.files.get(PA + '/manifest.json').toString('utf8');
    dav.putRaw(PA + '/manifest.json', '{not-json');
    const eBad = await rejectOf(A.sync());
    check('云端 manifest 损坏时停止同步并保护本地数据', !!(eBad && eBad.code === 'BADJSON') && A.IR.settings.data.theme === 'fail-theme' && A.vocabMap.has('resilient'), eBad && (eBad.code + ' ' + eBad.message));
    dav.putRaw(PA + '/manifest.json', JSON.stringify(Object.assign(JSON.parse(goodManifest), { version: 999 })));
    const eVer = await rejectOf(A.sync());
    check('云端数据版本过新时提示升级并停止同步', !!(eVer && eVer.code === 'VERSION'), eVer && (eVer.code + ' ' + eVer.message));
    dav.putRaw(PA + '/manifest.json', goodManifest);
    const rOk = await A.sync();
    check('恢复清单后同步恢复正常', !!(rOk && rOk.ok));
  }

  /* ---- 10. 收尾：无变化同步零上传 ---- */
  {
    await B.sync();
    await A.sync();
    const m0 = dav.markLog();
    const r = await A.sync();
    const reqs = dav.since(m0);
    check('最终稳定态：零上传零拉取', r.summary.pushedTotal === 0 && r.summary.pulledTotal === 0 && reqs.every(e => e.method === 'GET' && e.path === PA + '/manifest.json'), JSON.stringify(r.summary) + ' ' + reqs.map(e => e.method + ' ' + e.path).join(' ; '));
  }

  /* ---- 11. 本地 serve.py 的 WebDAV 代理（PUT / DELETE / MKCOL / HEAD / 鉴权透传） ---- */
  {
    const PROXY_PORT = Number(process.env.CLOUD_PROXY_PORT || 8669);
    const proxyBase = `http://127.0.0.1:${PROXY_PORT}`;
    const py = spawn(PY, [path.join(WEB, 'tools', 'serve.py'), String(PROXY_PORT), '--no-open'], {
      stdio: 'ignore',
      env: Object.assign({}, process.env, { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' })
    });
    let up = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(proxyBase + '/__proxy?ping=1');
        const j = await r.json();
        if (j && j.inkproxy === 1) { up = true; break; }
      } catch (e) {}
      await sleep(200);
    }
    check('serve.py 本地服务启动并响应代理探针', up);
    if (up) {
      try {
        const px = target => proxyBase + '/__proxy?url=' + encodeURIComponent(target);
        const auth = 'Basic ' + Buffer.from(dav.user + ':' + dav.pass).toString('base64');
        const authHdr = { Authorization: auth };
        const dirUrl = dav.base + '/ProxyDir';
        let r = await fetch(px(dirUrl), { method: 'MKCOL', headers: authHdr });
        check('代理 MKCOL 建目录成功', r.status === 201 && dav.dirs.has('/dav/ProxyDir'), 'status=' + r.status);
        const fileUrl = dirUrl + '/hello.json';
        r = await fetch(px(fileUrl), { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json; charset=utf-8' }, body: '{"ok":1,"txt":"代理"}' });
        check('代理 PUT 写 JSON 成功', r.status === 201 || r.status === 204, 'status=' + r.status);
        check('代理 PUT 正文完整且保留 Content-Type', dav.json('/dav/ProxyDir/hello.json').txt === '代理' && dav.log.some(e => e.method === 'PUT' && e.path === '/dav/ProxyDir/hello.json' && /application\/json/.test(e.ct)), dav.log.filter(e => e.method === 'PUT' && e.path === '/dav/ProxyDir/hello.json').map(e => e.ct).join(','));
        r = await fetch(px(fileUrl), { headers: authHdr });
        const txt = await r.text();
        check('代理 GET 读回文件', r.status === 200 && txt.includes('代理'), r.status + ' ' + txt);
        r = await fetch(px(fileUrl), { method: 'HEAD', headers: authHdr });
        const buf = await r.arrayBuffer();
        check('代理 HEAD 返回 200 且无响应体', r.status === 200 && buf.byteLength === 0, r.status + ' len=' + buf.byteLength);
        r = await fetch(px(dav.base + '/InkLadder/manifest.json'), { headers: authHdr });
        check('代理透传 Authorization 鉴权头', r.status === 200, 'status=' + r.status);
        r = await fetch(px(dav.base + '/InkLadder/manifest.json'), { headers: { Authorization: 'Basic ' + Buffer.from('alice:bad').toString('base64') } });
        check('代理透传上游 401', r.status === 401, 'status=' + r.status);
        r = await fetch(px(fileUrl), { method: 'DELETE', headers: authHdr });
        check('代理 DELETE 删除成功', r.status === 204 && !dav.files.has('/dav/ProxyDir/hello.json'), 'status=' + r.status);
        r = await fetch(proxyBase + '/__proxy', { method: 'OPTIONS' });
        const allow = r.headers.get('access-control-allow-methods') || '';
        check('代理 OPTIONS 声明 WebDAV 方法', r.status === 204 && /MKCOL/.test(allow) && /PUT/.test(allow) && /DELETE/.test(allow), allow);

        /* /__oauth：OAuth 网页登录回调暂存（POST 存 → GET 取；无结果时 pending） */
        let ro = await fetch(proxyBase + '/__oauth?state=st-unknown');
        let jo = await ro.json();
        check('本地服务 /__oauth 未收到回调时返回 pending', ro.status === 200 && jo.pending === true && jo.state === 'st-unknown', JSON.stringify(jo));
        ro = await fetch(proxyBase + '/__oauth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: 'st-test', code: 'code-123', error: '' }) });
        check('/__oauth POST 暂存授权回调成功', ro.status === 200 && (await ro.json()).ok === true, 'status=' + ro.status);
        ro = await fetch(proxyBase + '/__oauth?state=st-test');
        jo = await ro.json();
        check('/__oauth GET 按 state 取回授权码', ro.status === 200 && jo.state === 'st-test' && jo.code === 'code-123' && !jo.pending, JSON.stringify(jo));
        ro = await fetch(proxyBase + '/__oauth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'no-state' }) });
        jo = await ro.json();
        check('/__oauth POST 缺少 state 时返回 400', ro.status === 400 && jo.ok === false, JSON.stringify(jo));
        ro = await fetch(proxyBase + '/__oauth', { method: 'OPTIONS' });
        check('/__oauth OPTIONS 预检返回 204', ro.status === 204, 'status=' + ro.status);
        const cb = await fetch(proxyBase + '/oauth-callback.html');
        const cbTxt = await cb.text();
        check('oauth-callback.html 静态回调页可访问且引用 __oauth', cb.status === 200 && cbTxt.includes('__oauth'), 'status=' + cb.status);
      } catch (e) {
        check('代理 WebDAV 测试异常', false, e && e.stack || e);
      } finally {
        try { py.kill(); } catch (e) {}
      }
    }
  }

  /* ---- 9. OAuth 云盘：Google Drive（appDataFolder）与 OneDrive（Graph approot） ---- */
  const oauth = createOAuthServer();
  await oauth.start();
  const ofetch = (u, init) => globalThis.fetch(oauth.rewrite(u), init);
  const oauthEnv = () => ({
    location: { protocol: 'http:', origin: 'http://127.0.0.1:17890', pathname: '/index.html' },
    fetch: ofetch
  });
  try {
    const G = newDevice('G', defaultSettings('G'), oauthEnv());
    await G.init();

    /* 9a. Google Drive 内置「ink」客户端：不填 Client ID / Secret 也能直接走官方登录（PKCE） */
    const BUILTIN_GID = '119384096865-59un5tc2pdnrm1cp3qsd1s05amn16rro.apps.googleusercontent.com';
    G.IR.cloud.saveCfg({ provider: 'gdrive', oauthClientIds: { gdrive: '', onedrive: '' }, oauthClientSecrets: { gdrive: '', onedrive: '' } }, { noAuto: true, noUi: true });
    check('Google Drive 已内置公开客户端 ID（ink），自定义配置留空时自动回退', G.IR.cloud.BUILTIN_OAUTH_CLIENT_IDS.gdrive === BUILTIN_GID && G.IR.cloud._clientIdOf('gdrive') === BUILTIN_GID && G.IR.cloud._clientSecretOf('gdrive') === '');
    const gBuiltStart = await G.IR.cloud.startOAuth('gdrive');
    const gBuiltAuth = new URL(gBuiltStart.url);
    check('Google Drive 未填 Client ID：直接生成官方授权 URL（内置 Client ID + PKCE S256 + drive.appdata + 本地回调）', gBuiltStart.url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?') && gBuiltAuth.searchParams.get('client_id') === BUILTIN_GID && gBuiltAuth.searchParams.get('response_type') === 'code' && gBuiltAuth.searchParams.get('redirect_uri') === 'http://127.0.0.1:17890/oauth-callback.html' && (gBuiltAuth.searchParams.get('scope') || '').includes('drive.appdata') && gBuiltAuth.searchParams.get('code_challenge_method') === 'S256' && (gBuiltAuth.searchParams.get('code_challenge') || '').length > 20 && gBuiltAuth.searchParams.get('state') === gBuiltStart.state && gBuiltAuth.searchParams.get('access_type') === 'offline', gBuiltStart.url.slice(0, 180));
    const gBuiltTok = await G.IR.cloud.bindOAuth('gdrive', { silentOpen: true, autoResult: { code: 'code-g-built-in', state: gBuiltStart.state } });
    const gBuiltCall = oauth.tokens.codeCalls[oauth.tokens.codeCalls.length - 1];
    check('Google Drive 内置客户端换 token：无需 client_secret，仍携带 PKCE code_verifier', !!(gBuiltCall && gBuiltCall.get('grant_type') === 'authorization_code' && gBuiltCall.get('code') === 'code-g-built-in' && gBuiltCall.get('client_id') === BUILTIN_GID && !gBuiltCall.has('client_secret') && (gBuiltCall.get('code_verifier') || '').length > 20 && gBuiltCall.get('redirect_uri') === 'http://127.0.0.1:17890/oauth-callback.html') && gBuiltTok.clientId === BUILTIN_GID && gBuiltTok.clientSecret === '' && G.IR.cloud._configured() === true, gBuiltCall ? gBuiltCall.toString().slice(0, 160) : 'no call');
    G.IR.cloud.disconnectOAuth('gdrive');

    /* 9a2. OneDrive 内置客户端：不填 Client ID / Secret 也能直接走 Microsoft 官方登录（PKCE） */
    const BUILTIN_OID = '9eebbb83-0d27-404d-9d30-3e4b670c1095';
    G.IR.cloud.saveCfg({ provider: 'onedrive', oauthClientIds: { gdrive: '', onedrive: '' }, oauthClientSecrets: { gdrive: '', onedrive: '' } }, { noAuto: true, noUi: true });
    check('OneDrive 已内置公开客户端 ID，自定义配置留空时自动回退', G.IR.cloud.BUILTIN_OAUTH_CLIENT_IDS.onedrive === BUILTIN_OID && G.IR.cloud._clientIdOf('onedrive') === BUILTIN_OID && G.IR.cloud._clientSecretOf('onedrive') === '');
    const oBuiltStart = await G.IR.cloud.startOAuth('onedrive');
    const oBuiltAuth = new URL(oBuiltStart.url);
    check('OneDrive 未填 Client ID：直接生成官方授权 URL（内置 Client ID + 个人帐户 consumers + PKCE S256 + AppFolder + localhost 回调）', oBuiltStart.url.startsWith('https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?') && oBuiltAuth.searchParams.get('client_id') === BUILTIN_OID && oBuiltAuth.searchParams.get('response_type') === 'code' && oBuiltAuth.searchParams.get('redirect_uri') === 'http://localhost:17890/oauth-callback.html' && (oBuiltAuth.searchParams.get('scope') || '').includes('Files.ReadWrite.AppFolder') && (oBuiltAuth.searchParams.get('scope') || '').includes('offline_access') && oBuiltAuth.searchParams.get('code_challenge_method') === 'S256' && (oBuiltAuth.searchParams.get('code_challenge') || '').length > 20 && oBuiltAuth.searchParams.get('state') === oBuiltStart.state, oBuiltStart.url.slice(0, 180));
    const oBuiltTok = await G.IR.cloud.bindOAuth('onedrive', { silentOpen: true, autoResult: { code: 'code-ms-built-in', state: oBuiltStart.state } });
    const oBuiltCall = oauth.tokens.codeCalls[oauth.tokens.codeCalls.length - 1];
    check('OneDrive 内置客户端换 token：无需 client_secret，仍携带 PKCE code_verifier', !!(oBuiltCall && oBuiltCall.get('grant_type') === 'authorization_code' && oBuiltCall.get('code') === 'code-ms-built-in' && oBuiltCall.get('client_id') === BUILTIN_OID && !oBuiltCall.has('client_secret') && (oBuiltCall.get('code_verifier') || '').length > 20 && oBuiltCall.get('redirect_uri') === 'http://localhost:17890/oauth-callback.html') && oBuiltTok.clientId === BUILTIN_OID && oBuiltTok.clientSecret === '' && G.IR.cloud._configured() === true, oBuiltCall ? oBuiltCall.toString().slice(0, 160) : 'no call');
    G.IR.cloud.disconnectOAuth('onedrive');

    /* 9a3. 自定义 Client ID / Secret 可覆盖内置（Google / OneDrive 仍可在高级设置覆盖） */
    G.IR.cloud.saveCfg({ provider: 'gdrive', oauthClientIds: { gdrive: 'gid-test.apps.googleusercontent.com', onedrive: '' }, oauthClientSecrets: { gdrive: 'gsec-test', onedrive: '' } }, { noAuto: true, noUi: true });
    const gStart = await G.IR.cloud.startOAuth('gdrive');
    const gAuth = new URL(gStart.url);
    check('Google 授权 URL（自定义客户端覆盖内置）：客户端 ID / PKCE / scope / 回调正确', gStart.url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?') && gAuth.searchParams.get('client_id') === 'gid-test.apps.googleusercontent.com' && gAuth.searchParams.get('response_type') === 'code' && gAuth.searchParams.get('redirect_uri') === 'http://127.0.0.1:17890/oauth-callback.html' && (gAuth.searchParams.get('scope') || '').includes('drive.appdata') && gAuth.searchParams.get('code_challenge_method') === 'S256' && (gAuth.searchParams.get('code_challenge') || '').length > 20 && gAuth.searchParams.get('state') === gStart.state && gAuth.searchParams.get('access_type') === 'offline', gStart.url.slice(0, 180));
    check('发起授权时把 state / verifier 暂存本机（pending）', (() => { try { const p = JSON.parse(G.lsStore.get('ir.cloud.oauth.pending') || '{}'); return p.state === gStart.state && !!p.verifier && p.provider === 'gdrive'; } catch (e) { return false; } })() === true);

    /* 9b. 授权码换 token + 读取账号信息 + 绑定 */
    const gTok = await G.IR.cloud.bindOAuth('gdrive', { silentOpen: true, autoResult: { code: 'code-g-ok', state: gStart.state } });
    const gCodeCall = oauth.tokens.codeCalls[oauth.tokens.codeCalls.length - 1];
    check('Google 授权码换 token：携带 code_verifier / client_id / client_secret / redirect_uri', !!(gCodeCall && gCodeCall.get('grant_type') === 'authorization_code' && gCodeCall.get('code') === 'code-g-ok' && (gCodeCall.get('code_verifier') || '').length > 20 && gCodeCall.get('client_id') === 'gid-test.apps.googleusercontent.com' && gCodeCall.get('client_secret') === 'gsec-test' && gCodeCall.get('redirect_uri') === 'http://127.0.0.1:17890/oauth-callback.html'), gCodeCall ? gCodeCall.toString().slice(0, 160) : 'no call');
    check('Google 绑定成功：token 落地、账号邮箱识别、provider=gdrive、已配置', gTok.accessToken === 'g-tok-1' && gTok.refreshToken === 'g-ref-1' && gTok.email === 'guser@example.com' && G.IR.cloud._loadCfg().provider === 'gdrive' && G.IR.cloud._configured() === true, JSON.stringify({ email: gTok.email, ex: gTok.expiresAt > Date.now() }));
    check('绑定后清掉 pending、不再回退 WebDAV 字段校验', !G.lsStore.get('ir.cloud.oauth.pending') && (() => { try { G.IR.cloud._validateCfg(); return true; } catch (e) { return false; } })() === true);

    /* 9c. 测试连接：Google Drive appDataFolder 写探针 → 删探针 */
    const gTest = await G.IR.cloud.testConnection();
    check('Google Drive 测试连接：列表 + 上传探针 + 删除探针', !!(gTest && gTest.ok) && oauth.log.some(e => e.method === 'GET' && e.path === '/g-drive/files') && oauth.log.some(e => e.method === 'POST' && e.path === '/g-upload/files') && oauth.log.some(e => e.method === 'DELETE' && e.path.startsWith('/g-drive/files/')) && oauth.gFiles.size === 0, JSON.stringify(gTest));
    check('Google Drive 列表请求使用 spaces=appDataFolder', oauth.log.some(e => e.path === '/g-drive/files') && G.IR.cloud._gdFiles && G.IR.cloud._gdFiles.size === 0);

    /* 9d. Google Drive 首次同步：设置/词库/书/进度全上传（multipart 创建到 appDataFolder） */
    await G.addWord('harbor', 'n. 港口', 'learning');
    await G.addBook(sampleBook('g-bk1', 'Google Homeland', { progress: { block: 2, offset: 1 }, readSeconds: 240 }));
    const gSync1 = await G.sync();
    const gNames = [...oauth.gFiles.keys()].sort();
    check('Google Drive 首次同步成功：上传设置/词库/书/进度', !!(gSync1 && gSync1.ok) && gSync1.summary.pushed.books === 1 && gSync1.summary.pushed.meta === 1 && gSync1.summary.pushed.settings >= 1 && gSync1.summary.pushed.vocab >= 1, JSON.stringify(gSync1 && gSync1.summary));
    check('Google Drive 云端文件齐全（7 个扁平文件）', gNames.includes('manifest.json') && gNames.includes('settings.json') && gNames.includes('vocab.json') && gNames.includes('book-g-bk1.json') && gNames.includes('meta-g-bk1.json') && gNames.every(n => !n.includes('/')), gNames.join(','));
    const gManifest = JSON.parse(oauth.gFiles.get('manifest.json').body);
    const gBookRemote = JSON.parse(oauth.gFiles.get('book-g-bk1.json').body);
    check('Google Drive 书正文含图片、进度独立 meta、manifest 记录哈希', gManifest.app === 'inkladder-cloud' && !!(gManifest.books && gManifest.books['g-bk1']) && gBookRemote.kind === 'book-content' && gBookRemote.content.blocks.some(b => b.type === 'image' && String(b.src).startsWith('data:image/png')) && JSON.parse(oauth.gFiles.get('meta-g-bk1.json').body).meta.progress.block === 2, JSON.stringify(gManifest.books));

    /* 9e. Google Drive 第二台设备：只带同一 token / client ID，拉取全部数据 */
    const G2 = newDevice('G2', defaultSettings('G2'), oauthEnv());
    await G2.init();
    G2.IR.cloud.saveCfg({ provider: 'gdrive', oauthClientIds: { gdrive: 'gid-test.apps.googleusercontent.com', onedrive: '' }, oauthClientSecrets: { gdrive: 'gsec-test', onedrive: '' } }, { noAuto: true, noUi: true });
    const g2o = G2.IR.cloud._loadOAuth(); g2o.gdrive = { accessToken: 'g-tok-1', refreshToken: 'g-ref-1', expiresAt: Date.now() + 3600e3, email: 'guser@example.com', account: 'g-1', clientId: 'gid-test.apps.googleusercontent.com', clientSecret: 'gsec-test' }; G2.IR.cloud._saveOAuth(g2o);
    G2.IR.cloud.state = null; G2.IR.cloud._gdFiles = null;
    const gSync2 = await G2.sync();
    const g2Book = await G2.IR.bookStore.get('g-bk1');
    check('Google Drive 第二台设备拉取：书（含图片）/进度/词库/设置', !!(gSync2 && gSync2.ok) && gSync2.summary.pulled.books === 1 && gSync2.summary.pulled.meta === 1 && gSync2.summary.pulled.vocab >= 1 && !!(g2Book && g2Book.blocks.some(b => b.type === 'image') && g2Book.progress.block === 2) && G2.vocabMap.has('harbor') && G2.IR.settings.data.theme === defaultSettings('G2').theme, JSON.stringify(gSync2 && gSync2.summary));

    /* 9f. Google Drive 进度更新只传 meta；401 自动刷新 token 重试 */
    await G.updateBook('g-bk1', { progress: { block: 7, offset: 0 } });
    const gSync3 = await G.sync();
    check('Google Drive 进度更新只上传 meta 小文件，不重传整本书', !!(gSync3 && gSync3.ok) && gSync3.summary.pushed.meta === 1 && gSync3.summary.pushed.books === 0, JSON.stringify(gSync3 && gSync3.summary));
    oauth.tokens.rejectToken = 'g-tok-1';
    const gAfter401 = await G.IR.cloud._dav('GET', 'manifest.json');
    check('Google Drive 遇 401 自动用 refresh_token 换新 token 并重试成功', gAfter401.status === 200 && oauth.tokens.refreshCount >= 1 && G.IR.cloud._loadOAuth().gdrive.accessToken === 'g-tok-2' && oauth.tokens.refreshCalls.some(f => f.get('grant_type') === 'refresh_token' && f.get('refresh_token') === 'g-ref-1' && f.get('client_id') === 'gid-test.apps.googleusercontent.com' && f.get('client_secret') === 'gsec-test'), 'status=' + gAfter401.status + ' refresh=' + oauth.tokens.refreshCount + ' tok=' + G.IR.cloud._loadOAuth().gdrive.accessToken);
    oauth.tokens.rejectToken = '';
    G.IR.cloud._saveOAuth((() => { const o = G.IR.cloud._loadOAuth(); o.gdrive.accessToken = 'g-tok-1'; return o; })());

    /* 9g. 导出/导入云同步配置 + 断开绑定 */
    const gExported = G.IR.cloud.exportData();
    check('云同步配置可导出（含 cfg 与 OAuth token，供全量备份使用）', gExported && gExported.cfg && gExported.cfg.provider === 'gdrive' && gExported.oauth && gExported.oauth.gdrive && !!gExported.oauth.gdrive.accessToken && !!gExported.oauth.gdrive.refreshToken, JSON.stringify({ provider: gExported && gExported.cfg && gExported.cfg.provider, hasTok: !!(gExported && gExported.oauth && gExported.oauth.gdrive && gExported.oauth.gdrive.accessToken) }));
    /* 断开绑定 → 未配置；再用导出数据导入 → 完整复原（全量备份恢复路径） */
    G.IR.cloud.disconnectOAuth('gdrive');
    check('断开 Google Drive 绑定：token 删除、变为未配置', G.IR.cloud._configured() === false && !G.IR.cloud._loadOAuth().gdrive && G.lsStore.get('ir.cloud.oauth.v1').indexOf('g-tok') < 0);
    G.IR.cloud.importData(gExported);
    check('导入云同步配置完整复原（断开后再导入即可恢复已配置，无需重新登录）', G.IR.cloud._configured() === true && !!G.IR.cloud._loadOAuth().gdrive && !!G.IR.cloud._loadOAuth().gdrive.refreshToken && G.IR.cloud._loadCfg().provider === 'gdrive', JSON.stringify({ now: G.IR.cloud._configured() }));
    G.dispose(); G2.dispose();

    /* 9h. OneDrive：授权 URL / token / Graph approot 写入 / 读取 / 刷新 */
    const O = newDevice('O', defaultSettings('O'), oauthEnv());
    await O.init();
    O.IR.cloud.saveCfg({ provider: 'onedrive', oauthClientIds: { gdrive: '', onedrive: 'mid-test-azure-app' } }, { noAuto: true, noUi: true });
    const oStart = await O.IR.cloud.startOAuth('onedrive');
    const oAuth = new URL(oStart.url);
    check('OneDrive 授权 URL：Microsoft 个人帐户登录 + PKCE S256 + Files.ReadWrite.AppFolder + offline_access + localhost 回调', oStart.url.startsWith('https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?') && oAuth.searchParams.get('client_id') === 'mid-test-azure-app' && oAuth.searchParams.get('redirect_uri') === 'http://localhost:17890/oauth-callback.html' && (oAuth.searchParams.get('scope') || '').includes('Files.ReadWrite.AppFolder') && (oAuth.searchParams.get('scope') || '').includes('offline_access') && oAuth.searchParams.get('code_challenge_method') === 'S256' && oAuth.searchParams.get('response_type') === 'code', oStart.url.slice(0, 180));
    const oTok = await O.IR.cloud.bindOAuth('onedrive', { silentOpen: true, autoResult: { code: 'code-ms-ok', state: oStart.state } });
    check('OneDrive 绑定成功：token 落地、账号显示、provider=onedrive', oTok.accessToken === 'm-tok-1' && oTok.refreshToken === 'm-ref-1' && oTok.email === 'ms@example.com' && O.IR.cloud._loadCfg().provider === 'onedrive' && O.IR.cloud._configured() === true, JSON.stringify({ email: oTok.email }));
    const oTest = await O.IR.cloud.testConnection();
    check('OneDrive 测试连接：Graph approot 上传探针并删除', !!(oTest && oTest.ok) && oauth.log.some(e => e.method === 'PUT' && /^\/graph\/v1\.0\/me\/drive\/special\/approot:\//.test(e.path) && /:\/content$/.test(e.path)) && oauth.log.some(e => e.method === 'DELETE' && /^\/graph\/v1\.0\/me\/drive\/special\/approot:\//.test(e.path)) && oauth.odFiles.size === 0, JSON.stringify(oTest));
    await O.addWord('voyage', 'n. 航行', 'learning');
    await O.addBook(sampleBook('od-bk1', 'OneDrive Homeland'));
    const oSync1 = await O.sync();
    const oNames = [...oauth.odFiles.keys()].sort();
    check('OneDrive 首次同步成功：应用专属目录内文件齐全', !!(oSync1 && oSync1.ok) && oSync1.summary.pushed.books === 1 && oSync1.summary.pushed.meta === 1 && oNames.includes('manifest.json') && oNames.includes('settings.json') && oNames.includes('vocab.json') && oNames.includes('book-od-bk1.json') && oNames.includes('meta-od-bk1.json'), oNames.join(','));
    /* 过期自动刷新 token */
    const oo = O.IR.cloud._loadOAuth(); oo.onedrive.expiresAt = Date.now() - 1000; O.IR.cloud._saveOAuth(oo);
    const oAfterRefresh = await O.IR.cloud._dav('GET', 'manifest.json');
    check('OneDrive access_token 过期自动刷新并继续请求', oAfterRefresh.status === 200 && oauth.tokens.msRefreshCount >= 1 && O.IR.cloud._loadOAuth().onedrive.accessToken === 'm-tok-2', 'status=' + oAfterRefresh.status + ' count=' + oauth.tokens.msRefreshCount + ' tok=' + O.IR.cloud._loadOAuth().onedrive.accessToken);
    O.dispose();

    /* 9i. OAuth 错误路径：授权回调 error / token 端点拒绝 */
    const E = newDevice('E', defaultSettings('E'), oauthEnv());
    await E.init();
    E.IR.cloud.saveCfg({ provider: 'gdrive', oauthClientIds: { gdrive: 'gid-test.apps.googleusercontent.com', onedrive: '' }, oauthClientSecrets: { gdrive: 'gsec-test', onedrive: '' } }, { noAuto: true, noUi: true });
    const eStart = await E.IR.cloud.startOAuth('gdrive');
    let eErr = await rejectOf(E.IR.cloud.bindOAuth('gdrive', { silentOpen: true, autoResult: { error: 'access_denied', error_description: '用户取消', state: eStart.state } }));
    check('OAuth 回调返回 error：给出明确失败原因，不写入 token', !!(eErr && eErr.code === 'OAUTH' && eErr.message.includes('用户取消')) && !E.IR.cloud._loadOAuth().gdrive, eErr && (eErr.code + ' ' + eErr.message));
    const eStart2 = await E.IR.cloud.startOAuth('gdrive');
    let eErr2 = await rejectOf(E.IR.cloud.bindOAuth('gdrive', { silentOpen: true, autoResult: { code: 'bad-code', state: eStart2.state } }));
    check('OAuth token 端点拒绝（invalid_grant）：返回授权失败且不写入 token', !!(eErr2 && eErr2.code === 'OAUTH') && !E.IR.cloud._loadOAuth().gdrive, eErr2 && (eErr2.code + ' ' + eErr2.message));
    E.dispose();
  } catch (e) {
    check('OAuth 云盘测试异常', false, e && e.stack || e);
  } finally {
    oauth.close();
  }
} catch (e) {
  check('测试脚本异常', false, e && e.stack || e);
}

for (const d of devices) d.dispose();
dav.close();

for (const line of results) console.log(line);
const failed = results.filter(l => /^FAIL /.test(l)).length;
console.log(`CLOUD OK=${results.length - failed}/${results.length}${failed ? ' FAILS=' + failed : ''}`);
process.exit(failed ? 1 : 0);