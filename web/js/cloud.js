/* 墨阶 InkLadder — 免费云同步（WebDAV）
   支持坚果云 / InfiniCLOUD / Koofr / 任意 WebDAV：
     · 设置（可关「同步 API Key」）、词库（含删除墓碑）、书本内容、阅读进度 / 分组 / 阅读统计、删除书
     · 书本内容（含图片）只在首次或内容变化时上传；阅读进度单独用几 KB 的小文件同步
     · 云端用扁平文件 + manifest.json，只依赖 GET / PUT / DELETE / MKCOL，不依赖 PROPFIND
     · 云同步配置（含应用密码）只存在本机 localStorage，不写入 settings.json，也不会随设置同步
   本地服务（桌面版 / 网页版 start-server / Android / macOS）的 /__proxy 负责代发请求绕开 CORS。 */
(function () {
  'use strict';
  window.IR = window.IR || {};

  const LS_CFG = 'ir.cloud.cfg';
  const LS_STATE = 'ir.cloud.state.v1';
  const APP = 'inkladder-cloud';
  const VERSION = 1;

  /* 这些字段随阅读高频变化，单独走 meta-<id>.json（几 KB），不重传整本书 */
  const META_FIELDS = ['progress', 'bi', 'readState', 'finishedAt', 'lastOpenedAt', 'readSeconds', 'grpId', 'mode', 'stats'];

  /* 翻译接口里的密钥字段：关闭「同步 API Key」时要清空，且拉取远端设置时保留本机密钥 */
  const SECRET_FIELDS = {
    youdao: ['key', 'apiKeys', 'secret'],
    tencent: ['secretId', 'secretKey'],
    aliyun: ['apiKey'],
    alimt: ['accessKeyId', 'accessKeySecret'],
    volcano: ['apiKey'],
    volmt3: ['apiKey'],
    volmt: ['accessKeyId', 'accessKeySecret'],
    deepl: ['apiKey'],
    ms: ['apiKey'],
    libre: ['apiKey']
  };

  const PROVIDERS = [
    {
      id: 'nutstore', name: '坚果云',
      url: 'https://dav.jianguoyun.com/dav/',
      urlPlaceholder: 'https://dav.jianguoyun.com/dav/',
      userPlaceholder: '坚果云登录邮箱',
      passPlaceholder: '第三方应用密码（不是登录密码）',
      hint: '坚果云免费版每月上传 1GB / 下载 3GB；密码在「账户信息 → 安全选项 → 第三方应用管理」生成。'
    },
    {
      id: 'infinicloud', name: 'InfiniCLOUD',
      url: '',
      urlPlaceholder: 'https://你的ID.teracloud.jp/dav/',
      userPlaceholder: 'InfiniCLOUD 用户名',
      passPlaceholder: '应用密码',
      hint: 'InfiniCLOUD 免费 20GB；把服务器地址里的「你的ID」换成你的账号 ID（也可用 *.infini-cloud.net/dav/）。'
    },
    {
      id: 'koofr', name: 'Koofr',
      url: 'https://app.koofr.net/dav/Koofr',
      urlPlaceholder: 'https://app.koofr.net/dav/Koofr',
      userPlaceholder: 'Koofr 注册邮箱',
      passPlaceholder: '应用密码',
      hint: 'Koofr 免费 10GB；在网页版 Preferences → Password 里生成 App password（不能填登录密码）。'
    },
    {
      id: 'custom', name: '自定义 WebDAV',
      url: '',
      urlPlaceholder: 'https://example.com/dav/',
      userPlaceholder: '账号（可留空）',
      passPlaceholder: '密码 / 应用密码',
      hint: '支持任何标准 WebDAV（NAS / Nextcloud / 自建）；需要支持 GET / PUT / DELETE / MKCOL。'
    }
  ];

  const DEFAULT_CFG = {
    provider: 'nutstore',
    url: PROVIDERS[0].url,
    dir: 'InkLadder',
    user: '',
    pass: '',
    auto: true,
    syncKeys: true
  };

  const clone = obj => {
    try { return JSON.parse(JSON.stringify(obj == null ? null : obj)); } catch (e) { return obj; }
  };
  const num = v => Number(v) || 0;
  const trimStr = v => String(v == null ? '' : v).trim();

  function providerOf(id) {
    return PROVIDERS.find(p => p.id === id) || PROVIDERS[PROVIDERS.length - 1];
  }

  IR.cloud = {
    cfg: null,
    state: null,
    _started: false,
    _applying: false,
    _busy: false,
    _busyPromise: null,
    _autoTimer: null,
    _autoDueAt: 0,
    _pollTimer: null,
    _dirtyDuringSync: false,
    _reqCount: 0,
    _proxyChecked: undefined,
    _lastError: '',
    _lastStatusText: '',
    _uiBound: false,
    _uiRoot: null,
    PROVIDERS: PROVIDERS,
    META_FIELDS: META_FIELDS,

    /* ================= 配置与状态 ================= */
    _loadCfg() {
      if (this.cfg) return this.cfg;
      let cfg = null;
      try { cfg = JSON.parse(localStorage.getItem(LS_CFG) || 'null'); } catch (e) { cfg = null; }
      cfg = Object.assign({}, DEFAULT_CFG, cfg && typeof cfg === 'object' ? cfg : {});
      cfg.provider = providerOf(cfg.provider).id;
      cfg.dir = trimStr(cfg.dir).replace(/^\/+|\/+$/g, '') || 'InkLadder';
      cfg.url = trimStr(cfg.url);
      cfg.user = trimStr(cfg.user);
      cfg.pass = String(cfg.pass == null ? '' : cfg.pass);
      cfg.auto = cfg.auto !== false;
      cfg.syncKeys = cfg.syncKeys !== false;
      this.cfg = cfg;
      return cfg;
    },
    _saveCfg() {
      try { localStorage.setItem(LS_CFG, JSON.stringify(this.cfg || DEFAULT_CFG)); } catch (e) { /* 忽略存储异常 */ }
    },
    _loadState() {
      if (this.state) return this.state;
      let st = null;
      try { st = JSON.parse(localStorage.getItem(LS_STATE) || 'null'); } catch (e) { st = null; }
      if (!st || typeof st !== 'object') st = {};
      if (!st.settings || typeof st.settings !== 'object') st.settings = { localAt: 0, syncedAt: 0 };
      if (!st.vocab || typeof st.vocab !== 'object') st.vocab = { remoteSig: null, localDirty: false, localDirtyAt: 0 };
      if (!st.books || typeof st.books !== 'object') st.books = {};
      if (typeof st.lastSyncAt !== 'number') st.lastSyncAt = 0;
      if (typeof st.dirReady !== 'boolean') st.dirReady = false;
      this.state = st;
      return st;
    },
    _saveState() {
      if (!this.state) return;
      try { localStorage.setItem(LS_STATE, JSON.stringify(this.state)); } catch (e) { /* 忽略 */ }
    },
    _remoteBase(cfg) {
      const c = cfg || this.cfg || this._loadCfg();
      const base = trimStr(c.url).replace(/\/+$/, '');
      const dir = trimStr(c.dir).replace(/^\/+|\/+$/g, '');
      if (!dir) return base;
      return base + '/' + dir.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    },
    _remoteKey(cfg) {
      const c = cfg || this.cfg || this._loadCfg();
      return this._remoteBase(c) + '|' + trimStr(c.user);
    },
    _alignRemoteState(cfg, opts) {
      opts = opts || {};
      const st = this._loadState();
      const key = this._remoteKey(cfg || this.cfg);
      if (!st.remoteKey) {
        /* 还没绑定过远端（例如启动初始化的早期钩子）：保留本地改动时间戳 */
        st.remoteKey = key;
        this._saveState();
        return st;
      }
      if (st.remoteKey !== key) {
        const keepLocal = !!opts.preserveLocal;
        const prevLocalAt = keepLocal ? num(st.settings && st.settings.localAt) : 0;
        const prevVocab = keepLocal && st.vocab ? st.vocab : null;
        this.state = {
          remoteKey: key,
          settings: { localAt: prevLocalAt, syncedAt: 0 },
          vocab: { remoteSig: null, localDirty: !!(prevVocab && prevVocab.localDirty), localDirtyAt: prevVocab ? num(prevVocab.localDirtyAt) : 0 },
          books: {},
          dirReady: false,
          lastSyncAt: 0
        };
        this._saveState();
      }
      return this.state;
    },
    _configured(cfg) {
      const c = cfg || this.cfg || this._loadCfg();
      if (!/^https?:\/\//i.test(trimStr(c.url))) return false;
      const p = providerOf(c.provider);
      if (p.id === 'custom') return true;
      return !!(trimStr(c.user) && trimStr(c.pass));
    },
    _validateCfg(cfg) {
      const c = cfg || this.cfg || this._loadCfg();
      if (!/^https?:\/\//i.test(trimStr(c.url))) throw this._err('CFG', '服务器地址要以 http:// 或 https:// 开头');
      if (providerOf(c.provider).id !== 'custom') {
        if (!trimStr(c.user)) throw this._err('CFG', '请填写账号');
        if (!trimStr(c.pass)) throw this._err('CFG', '请填写应用密码（坚果云要用「第三方应用密码」，不是登录密码）');
      }
    },

    /* 修改配置：remote 变了就重置同步基线（保留现有本地数据，下次同步按新远端合并） */
    saveCfg(next, opts) {
      opts = opts || {};
      this._loadCfg();
      const prevKey = this._remoteKey(this.cfg);
      const cfg = Object.assign({}, DEFAULT_CFG, this.cfg, next || {});
      cfg.provider = providerOf(cfg.provider).id;
      cfg.url = trimStr(cfg.url);
      cfg.dir = trimStr(cfg.dir).replace(/^\/+|\/+$/g, '') || 'InkLadder';
      cfg.user = trimStr(cfg.user);
      cfg.pass = String(cfg.pass == null ? '' : cfg.pass);
      cfg.auto = cfg.auto !== false;
      cfg.syncKeys = cfg.syncKeys !== false;
      this.cfg = cfg;
      this._saveCfg();
      if (this._remoteKey(cfg) !== prevKey) {
        this.state = null;
        this._alignRemoteState(cfg, { preserveLocal: true });
        this._proxyChecked = undefined;
        if (this._autoTimer) { clearTimeout(this._autoTimer); this._autoTimer = null; this._autoDueAt = 0; }
      }
      if (!opts.noAuto && this._started && cfg.auto && this._configured()) this._scheduleAuto(2500);
      if (!opts.noUi) this.refreshUI();
      return cfg;
    },

    /* ================= 统一请求 ================= */
    _err(code, msg, status) {
      const e = new Error(msg);
      e.code = code;
      e.status = status || 0;
      return e;
    },
    _b64(str) {
      try {
        if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
          const bytes = new TextEncoder().encode(str);
          let bin = '';
          for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
          return btoa(bin);
        }
      } catch (e) { /* fall through */ }
      try {
        if (typeof Buffer !== 'undefined') return Buffer.from(str, 'utf8').toString('base64');
        return btoa(unescape(encodeURIComponent(str)));
      } catch (e) { return ''; }
    },
    async _proxyAvailable() {
      if (globalThis.__IR_CLOUD_DIRECT__ === true) return false;
      if (typeof location === 'undefined' || !/^https?:/i.test(location.protocol)) return false;
      if (this._proxyChecked !== undefined) return this._proxyChecked;
      try {
        const r = await fetch('__proxy?ping=1', { cache: 'no-store' });
        const j = await r.json();
        this._proxyChecked = !!(j && j.inkproxy);
      } catch (e) { this._proxyChecked = false; }
      return this._proxyChecked;
    },
    async _request(method, url, body) {
      const cfg = this.cfg || this._loadCfg();
      const u = trimStr(cfg.user), pw = String(cfg.pass || '');
      const headers = { 'Accept': 'application/json, */*' };
      if (u || pw) headers['Authorization'] = 'Basic ' + this._b64(u + ':' + pw);
      if (body != null) headers['Content-Type'] = 'application/json; charset=utf-8';
      const init = { method: method, headers: headers, cache: 'no-store' };
      if (body != null) init.body = body;
      let target = url;
      if (await this._proxyAvailable()) {
        const px = IR.settings && IR.settings.data && IR.settings.data.api && IR.settings.data.api.proxy;
        if (px && px.on && px.url) headers['x-ink-proxy'] = String(px.url).trim();
        target = '__proxy?url=' + encodeURIComponent(url);
      }
      let timer = null;
      if (typeof AbortController !== 'undefined') {
        const ctrl = new AbortController();
        init.signal = ctrl.signal;
        timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 60000);
      }
      this._reqCount++;
      let resp;
      try {
        resp = await fetch(target, init);
      } catch (e) {
        if (timer) clearTimeout(timer);
        const msg = (e && e.name === 'AbortError') ? '请求超时，请检查网络或换一个服务器地址' : ('无法连接服务器：' + ((e && e.message) || e || '网络错误'));
        throw this._err('NETWORK', msg);
      }
      let text = '';
      try { text = method === 'HEAD' ? '' : await resp.text(); } catch (e) { text = ''; }
      if (timer) clearTimeout(timer);
      return { status: resp.status, text: text };
    },
    _statusError(res, what) {
      const s = res && res.status;
      if (s === 401 || s === 403) return this._err('AUTH', '账号或应用密码不对（坚果云请使用「第三方应用密码」，不是登录密码）', s);
      if (s === 404) return this._err('NOTFOUND', (what || '云端文件') + '不存在（HTTP 404），请检查服务器地址 / 远程目录', s);
      if (s === 409) return this._err('NODIR', '远程目录不存在：请先在网盘里新建对应文件夹，或点「测试连接」自动创建', s);
      if (s === 413 || s === 507) return this._err('QUOTA', '网盘空间或流量不足（免费版有上传 / 下载流量限制）', s);
      if (s === 423) return this._err('LOCKED', '云端文件被锁定，请稍后再试', s);
      return this._err('HTTP', (what || '请求') + '失败（HTTP ' + (s || '?') + '）', s);
    },
    _friendlyError(e) {
      const msg = (e && e.message) ? e.message : String(e || '未知错误');
      if (e && e.code === 'NETWORK' && typeof document !== 'undefined' && location && location.protocol === 'file:') {
        return '浏览器禁止跨域访问 WebDAV：请用桌面版，或网页版 start-server.bat（本地服务）打开后再同步';
      }
      return msg;
    },
    _urlFor(name) {
      const base = this._remoteBase();
      return name == null ? base : base + '/' + encodeURIComponent(name);
    },
    async _dav(method, name, body) {
      return this._request(method, this._urlFor(name), body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body)));
    },
    async _ensureDir(force) {
      const st = this._loadState();
      if (!force && st.dirReady) return true;
      let res;
      try { res = await this._dav('MKCOL', null); } catch (e) { throw e; }
      const s = res.status;
      if (s === 401 || s === 403) throw this._statusError(res, '创建远程目录');
      if (s === 409) throw this._err('NODIR', '远程目录的上一级不存在（HTTP 409）：请检查服务器地址，或在网盘里手动新建远程目录', s);
      if (s === 413 || s === 507) throw this._statusError(res, '创建远程目录');
      if (s >= 500 && s !== 501) throw this._statusError(res, '创建远程目录');
      /* 200/201/204 成功；405 已存在；3xx 跟随；404/501 可能是某些服务不支持 MKCOL（如 Android 旧代理）或根路径无写权限，
         不在这里直接判失败，后面 PUT 会给出更准确的错误 */
      st.dirReady = true;
      this._saveState();
      return s >= 200 && s < 400;
    },
    async _putJson(name, obj) {
      let res = await this._dav('PUT', name, JSON.stringify(obj));
      if (res.status === 409) {
        try { await this._ensureDir(true); } catch (e) { /* 保留 PUT 的 409，下面重试后仍失败就提示建目录 */ }
        res = await this._dav('PUT', name, JSON.stringify(obj));
      }
      if (res.status === 200 || res.status === 201 || res.status === 204 || (res.status >= 200 && res.status < 300)) return true;
      throw this._statusError(res, '上传 ' + name);
    },
    async _deleteFile(name) {
      try {
        const res = await this._dav('DELETE', name);
        return res.status === 200 || res.status === 204 || res.status === 404 || res.status === 202;
      } catch (e) { return false; }
    },
    async _getManifest() {
      const res = await this._dav('GET', 'manifest.json');
      if (res.status === 404) {
        return {
          app: APP, version: VERSION, updatedAt: 0,
          settings: { updatedAt: 0 }, vocab: { updatedAt: 0 }, tombstones: { updatedAt: 0 },
          books: {}, _isNew: true
        };
      }
      if (res.status < 200 || res.status >= 300) throw this._statusError(res, '读取云端清单');
      let j;
      try { j = JSON.parse(res.text); } catch (e) { throw this._err('BADJSON', '云端 manifest.json 不是有效 JSON，已停止同步以保护数据'); }
      if (!j || typeof j !== 'object') throw this._err('BADJSON', '云端 manifest.json 格式不对，已停止同步以保护数据');
      if (j.app && j.app !== APP) throw this._err('VERSION', '云端的同步数据不是墨阶的（app=' + j.app + '），请换一个远程目录');
      if (j.version && Number(j.version) > VERSION) throw this._err('VERSION', '云端数据来自更新版本的墨阶，请先升级本软件');
      j.app = APP; j.version = VERSION;
      if (!j.settings || typeof j.settings !== 'object') j.settings = { updatedAt: 0 };
      if (!j.vocab || typeof j.vocab !== 'object') j.vocab = { updatedAt: 0 };
      if (!j.tombstones || typeof j.tombstones !== 'object') j.tombstones = { updatedAt: 0 };
      if (!j.books || typeof j.books !== 'object' || Array.isArray(j.books)) j.books = {};
      return j;
    },
    /* 每次有分类上传（设置 / 词库 / 某本书）后立即写回 manifest：
       先提交云端清单，再更新本机同步基线；中途失败时本机基线保持未提交状态，下次重试不会漏传 */
    async _flushManifest(manifest, ctx) {
      if (!manifest) return;
      if (!manifest._isNew && !(ctx && ctx.remoteManifestDirty)) return;
      manifest.updatedAt = Date.now();
      delete manifest._isNew;
      await this._putJson('manifest.json', manifest);
      if (ctx) ctx.remoteManifestDirty = false;
    },

    /* ================= 测试连接 ================= */
    async testConnection(cfgOverride) {
      const cfg = cfgOverride || this.cfg || this._loadCfg();
      this._validateCfg(cfg);
      this._reqCount = 0;
      const oldCfg = this.cfg;
      this.cfg = cfg; /* 用待测试配置发请求，不立即改动状态 */
      try {
        const st = this._loadState();
        const sameRemote = st.remoteKey === this._remoteKey(cfg);
        if (!sameRemote) {
          st.dirReady = false;
          st.remoteKey = this._remoteKey(cfg);
        }
        await this._ensureDir(true);
        const probe = 'inkladder-probe-' + Date.now().toString(36) + '.json';
        await this._putJson(probe, { app: APP, kind: 'probe', at: Date.now() });
        await this._deleteFile(probe);
        st.dirReady = true;
        this._saveState();
        return { ok: true, requests: this._reqCount };
      } finally {
        if (oldCfg) this.cfg = oldCfg;
      }
    },

    /* ================= 设置同步 ================= */
    _mergeReadLog(a, b) {
      const out = {};
      const add = src => {
        if (!src || typeof src !== 'object') return;
        Object.keys(src).forEach(k => {
          const e = src[k] || {};
          const cur = out[k] || (out[k] = { sec: 0, books: [] });
          cur.sec = Math.max(num(cur.sec), num(e.sec));
          const books = new Set(Array.isArray(cur.books) ? cur.books : []);
          (Array.isArray(e.books) ? e.books : []).forEach(id => { if (id) books.add(id); });
          cur.books = Array.from(books);
          Object.keys(e).forEach(f => { if (f !== 'sec' && f !== 'books' && cur[f] === undefined) cur[f] = e[f]; });
        });
      };
      add(a); add(b);
      return out;
    },
    /* a 是否含有 b 没有的阅读日志（更大的当天时长或更多书）：用于远端设置胜出后，把仅本机有的阅读记录补传回去 */
    _logHasMore(a, b) {
      const src = (a && typeof a === 'object') ? a : {};
      const dst = (b && typeof b === 'object') ? b : {};
      for (const k of Object.keys(src)) {
        const e = src[k] || {};
        const r = dst[k] || {};
        if (num(e.sec) > num(r.sec)) return true;
        const rb = new Set(Array.isArray(r.books) ? r.books : []);
        if ((Array.isArray(e.books) ? e.books : []).some(id => id && !rb.has(id))) return true;
      }
      return false;
    },
    _sanitizeSettings(settings, syncKeys) {
      const out = clone(settings || {}) || {};
      delete out.storageDir;
      if (!syncKeys) {
        const api = out.api || {};
        Object.keys(SECRET_FIELDS).forEach(prov => {
          const obj = api[prov];
          if (!obj || typeof obj !== 'object') return;
          SECRET_FIELDS[prov].forEach(f => { if (f in obj) obj[f] = ''; });
        });
        if (out.ai && Array.isArray(out.ai.models)) {
          out.ai.models.forEach(m => { if (m && typeof m === 'object') m.apiKey = ''; });
        }
      }
      return out;
    },
    _mergeSettings(remote, cfg) {
      const c = cfg || this.cfg || this._loadCfg();
      const local = (IR.settings && IR.settings.data) || {};
      const r = clone(remote || {}) || {};
      const out = Object.assign({}, local, r);
      out.storageDir = local.storageDir || '';
      out.tts = Object.assign({}, local.tts || {}, r.tts || {});
      out.reader = Object.assign({}, local.reader || {}, r.reader || {}, {
        keys: Object.assign({}, (local.reader && local.reader.keys) || {}, (r.reader && r.reader.keys) || {})
      });
      out.ai = Object.assign({}, local.ai || {}, r.ai || {});
      if (!Array.isArray(out.ai.models)) out.ai.models = [];
      out.ai.models = out.ai.models.map(m => Object.assign({}, m));
      if (!out.ai.activeId && local.ai && local.ai.activeId) out.ai.activeId = local.ai.activeId;
      const localApi = local.api || {};
      const remoteApi = r.api || {};
      const mergedApi = Object.assign({}, localApi);
      Object.keys(remoteApi).forEach(k => {
        const lv = localApi[k], rv = remoteApi[k];
        mergedApi[k] = (lv && typeof lv === 'object' && !Array.isArray(lv) && rv && typeof rv === 'object' && !Array.isArray(rv))
          ? Object.assign({}, lv, rv) : rv;
      });
      if (!c.syncKeys) {
        /* 关闭同步密钥：远端被清空的密钥字段保留本机值 */
        Object.keys(SECRET_FIELDS).forEach(prov => {
          const lv = localApi[prov], mv = mergedApi[prov];
          if (!lv || !mv || typeof mv !== 'object') return;
          SECRET_FIELDS[prov].forEach(f => {
            const rv = remoteApi[prov] && remoteApi[prov][f];
            if (!trimStr(rv)) mv[f] = lv[f] || '';
          });
        });
        const lm = new Map(((local.ai && local.ai.models) || []).map(x => [x.id, x]));
        out.ai.models.forEach(m => {
          if (!trimStr(m.apiKey)) {
            const old = lm.get(m.id);
            if (old && old.apiKey) m.apiKey = old.apiKey;
          }
        });
      }
      out.api = mergedApi;
      const localLog = local.reader && local.reader.readLog;
      const remoteLog = r.reader && r.reader.readLog;
      if (localLog || remoteLog) {
        out.reader = out.reader || {};
        out.reader.readLog = this._mergeReadLog(localLog, remoteLog);
      }
      return out;
    },
    async _applyRemoteSettings(settings) {
      const merged = this._mergeSettings(settings, this.cfg);
      this._applying = true;
      try {
        IR.settings.data = merged;
        if (typeof IR.settings.save === 'function') IR.settings.save();
      } finally {
        this._applying = false;
      }
      this._refreshSettingsUi();
    },
    _refreshSettingsUi() {
      try {
        if (typeof document === 'undefined') return;
        const s = IR.settings.data || {};
        if (typeof IR.applyTheme === 'function') IR.applyTheme(s.theme);
        const q = sel => (typeof IR.$ === 'function' ? IR.$('#themeSelect') : document.querySelector('#themeSelect'));
        const sel = q('#themeSelect');
        if (sel) sel.value = s.theme;
        const mount = typeof IR.$ === 'function' ? IR.$('#settingsMount') : document.getElementById('settingsMount');
        if (mount && IR.settingsPage && typeof IR.settingsPage.mount === 'function') {
          const y = typeof window !== 'undefined' ? window.scrollY : 0;
          IR.settingsPage.mount(mount);
          if (y && typeof window !== 'undefined' && typeof window.scrollTo === 'function') window.scrollTo(0, y);
        }
      } catch (e) { /* 界面刷新失败不影响同步 */ }
    },
    async _getSettingsFile() {
      const res = await this._dav('GET', 'settings.json');
      if (res.status === 404) return null;
      if (res.status < 200 || res.status >= 300) throw this._statusError(res, '读取云端设置');
      let j;
      try { j = JSON.parse(res.text); } catch (e) { throw this._err('BADJSON', '云端 settings.json 不是有效 JSON，已停止同步以保护本地设置'); }
      if (!j || typeof j !== 'object') throw this._err('BADJSON', '云端 settings.json 格式不对');
      return { updatedAt: num(j.updatedAt), savedAt: j.savedAt || '', settings: j.settings && typeof j.settings === 'object' ? j.settings : null };
    },
    async _pushSettings(manifest, ctx, at) {
      const cfg = this.cfg || this._loadCfg();
      const payload = {
        app: APP, kind: 'settings', version: VERSION,
        updatedAt: at, savedAt: new Date(at).toISOString(),
        settings: this._sanitizeSettings(IR.settings.data, cfg.syncKeys)
      };
      await this._putJson('settings.json', payload);
      manifest.settings = { updatedAt: at };
      ctx.remoteManifestDirty = true;
      await this._flushManifest(manifest, ctx);
      ctx.pushed.settings++;
    },
    async _syncSettings(manifest, ctx) {
      const st = this.state.settings || (this.state.settings = { localAt: 0, syncedAt: 0 });
      const origLocalAt = num(st.localAt);
      const remoteAt = num(manifest.settings && manifest.settings.updatedAt);
      const baseAt = num(st.syncedAt);
      let localAt = origLocalAt;
      let localChanged = localAt > baseAt;
      let remoteChanged = remoteAt > baseAt;
      if (!localChanged && !remoteChanged && remoteAt === 0 && baseAt === 0) {
        localAt = Date.now();
        localChanged = true; /* 首次同步到空云端：把本机设置推上去 */
      }
      if (!localChanged && !remoteChanged) return;
      /* 同步过程中本机又改了设置 → 保留更大的 localAt，下次同步继续推 */
      const markSynced = (syncedAt, appliedLocalAt) => {
        const live = num(st.localAt);
        st.localAt = (live > origLocalAt) ? live : appliedLocalAt;
        st.syncedAt = syncedAt;
      };

      if (localChanged && !remoteChanged) {
        if (!localAt) localAt = Date.now();
        await this._pushSettings(manifest, ctx, localAt);
        markSynced(localAt, localAt);
        return;
      }

      const remoteFile = await this._getSettingsFile();
      const remoteSettings = remoteFile && remoteFile.settings ? remoteFile.settings : null;
      const rAt = Math.max(remoteAt, remoteFile ? num(remoteFile.updatedAt) : 0);

      if (!remoteSettings) {
        /* manifest 说云端有设置，但文件丢了 → 用本机修复上传 */
        const pushAt = Math.max(localAt || 0, Date.now(), rAt + 1);
        await this._pushSettings(manifest, ctx, pushAt);
        markSynced(pushAt, pushAt);
        return;
      }

      if (!localChanged && remoteChanged) {
        await this._applyRemoteSettings(remoteSettings);
        markSynced(rAt, rAt);
        ctx.pulled.settings++;
        return;
      }

      /* 两端都改了：非 readLog 字段较新者胜；阅读日志按天合并、取较大时长并集 */
      if (localAt >= rAt) {
        const localLog = (IR.settings.data.reader && IR.settings.data.reader.readLog) || {};
        const remoteLog = (remoteSettings.reader && remoteSettings.reader.readLog) || {};
        this._applying = true;
        try {
          if (!IR.settings.data.reader) IR.settings.data.reader = {};
          IR.settings.data.reader.readLog = this._mergeReadLog(localLog, remoteLog);
          if (typeof IR.settings.save === 'function') IR.settings.save();
        } finally { this._applying = false; }
        const pushAt = Math.max(localAt, rAt + 1);
        await this._pushSettings(manifest, ctx, pushAt);
        markSynced(pushAt, pushAt);
      } else {
        const copy = clone(remoteSettings) || {};
        const localLog = (IR.settings.data.reader && IR.settings.data.reader.readLog) || {};
        const remoteLog = (copy.reader && copy.reader.readLog) || {};
        copy.reader = copy.reader || {};
        copy.reader.readLog = this._mergeReadLog(localLog, remoteLog);
        await this._applyRemoteSettings(copy);
        ctx.pulled.settings++;
        /* 阅读日志按天合并后，若本机有远端没有的记录，立即把合并结果补传云端（否则本机这一天的阅读记录永远到不了另一台设备） */
        if (this._logHasMore(localLog, remoteLog)) {
          const pushAt = Math.max(Date.now(), rAt + 1);
          await this._pushSettings(manifest, ctx, pushAt);
          markSynced(pushAt, pushAt);
        } else {
          markSynced(rAt, rAt);
        }
      }
    },

    /* ================= 词库同步 ================= */
    _parseTombs(txt) {
      if (!txt) return [];
      try {
        const arr = JSON.parse(txt);
        if (!Array.isArray(arr)) return [];
        const out = [];
        arr.forEach(t => {
          const word = trimStr(t && t.word).toLowerCase();
          if (word) out.push({ word: word, at: num(t.at) });
        });
        return out;
      } catch (e) { return []; }
    },
    _tombMap(list) {
      const m = new Map();
      (list || []).forEach(t => {
        if (!t || !t.word) return;
        const w = String(t.word).trim().toLowerCase();
        if (!w) return;
        if (!m.has(w) || num(t.at) > m.get(w)) m.set(w, num(t.at));
      });
      return m;
    },
    _tombList(map) {
      return Array.from(map, pair => ({ word: pair[0], at: pair[1] })).sort((a, b) => a.word.localeCompare(b.word));
    },
    _sameTombs(a, b) {
      const x = this._tombMap(a), y = this._tombMap(b);
      if (x.size !== y.size) return false;
      for (const [w, at] of x) if (!y.has(w) || y.get(w) !== at) return false;
      return true;
    },
    async _syncVocab(manifest, ctx) {
      /* 词库修改后本地存档有 700ms 防抖：同步前先把待写墓碑刷盘，避免刚删的词被远端旧词库合并回来 */
      try {
        const fs = IR.filestore, timers = fs && fs._timers;
        if (timers && timers.vocab) {
          clearTimeout(timers.vocab);
          timers.vocab = null;
          if (typeof fs.saveVocab === 'function') await fs.saveVocab();
        }
      } catch (e) { /* 本地存档不可用不影响云同步读取 IndexedDB */ }
      const st = this.state.vocab || (this.state.vocab = { remoteSig: null, localDirty: false, localDirtyAt: 0 });
      const startDirtyAt = num(st.localDirtyAt);
      const vAt = num(manifest.vocab && manifest.vocab.updatedAt);
      const tAt = num(manifest.tombstones && manifest.tombstones.updatedAt);
      const sig = vAt + ':' + tAt;
      const firstCheck = st.remoteSig == null;
      const remoteChanged = firstCheck || st.remoteSig !== sig;
      const localDirty = !!st.localDirty;
      const localEntries = ((IR.vocab && Array.isArray(IR.vocab.cache)) ? IR.vocab.cache : []).slice();

      if (!remoteChanged && !localDirty) return;
      if (firstCheck && vAt === 0 && tAt === 0 && localEntries.length === 0) {
        st.remoteSig = sig;
        st.localDirty = false;
        return;
      }

      /* 读远端词库 + 墓碑（按 manifest 版本按需 GET） */
      let remoteEntries = [];
      if (vAt > 0) {
        const res = await this._dav('GET', 'vocab.json');
        if (res.status === 200) {
          try {
            const j = JSON.parse(res.text);
            if (Array.isArray(j)) remoteEntries = j;
            else throw new Error('not-array');
          } catch (e) { throw this._err('BADJSON', '云端 vocab.json 不是有效的词库数组，已停止同步以保护本地词库'); }
        } else if (res.status !== 404) {
          throw this._statusError(res, '读取云端词库');
        }
      }
      let remoteTombs = [];
      if (tAt > 0) {
        const res = await this._dav('GET', 'vocab-tombstones.json');
        if (res.status === 200) remoteTombs = this._parseTombs(res.text);
        else if (res.status !== 404) throw this._statusError(res, '读取云端词库删除记录');
      }
      let localTombs = [];
      try {
        if (IR.filestore && typeof IR.filestore.read === 'function') {
          const txt = await IR.filestore.read('vocab-tombstones.json');
          localTombs = this._parseTombs(txt);
        }
      } catch (e) { localTombs = []; }

      const tombMap = this._tombMap(localTombs);
      this._tombMap(remoteTombs).forEach((at, w) => { if (!tombMap.has(w) || at > tombMap.get(w)) tombMap.set(w, at); });
      if (!IR.filestore || typeof IR.filestore._mergeLists !== 'function') throw this._err('INTERNAL', '词库合并组件未加载');
      const res = IR.filestore._mergeLists(localEntries, remoteEntries, tombMap);

      /* 已重新标记（更新时间晚于墓碑）的词 → 墓碑作废 */
      const keyOf = e => String((e && (e.word || e.display)) || '').trim().toLowerCase();
      const tsOf = e => num(e && (e.updatedAt || e.addedAt));
      const entryMap = new Map(res.entries.map(e => [keyOf(e), e]));
      tombMap.forEach((at, w) => {
        const e = entryMap.get(w);
        if (e && tsOf(e) > at) tombMap.delete(w);
      });
      const liveTombs = this._tombList(tombMap);

      const applied = (res.picked && res.picked.size) || (res.removedLocal && res.removedLocal.length);
      if (applied) {
        try {
          if (res.picked && res.picked.size && IR.vocabStore) await IR.vocabStore.bulkPut(Array.from(res.picked.values()));
          for (const w of (res.removedLocal || [])) {
            if (IR.vocabStore) await IR.vocabStore.remove(w);
          }
          if (IR.vocab && typeof IR.vocab.reload === 'function') await IR.vocab.reload();
        } catch (e) { throw this._err('LOCAL', '写入本机词库失败：' + ((e && e.message) || e)); }
      }
      if (res.added + res.updated + res.removed > 0) {
        ctx.pulled.vocab += res.added + res.updated + res.removed;
      }

      /* 写回本机存档文件（保持插件 / 老版本兼容） */
      try {
        if (IR.filestore && typeof IR.filestore.write === 'function') {
          const jsonText = JSON.stringify(res.entries, null, 1);
          const oldText = typeof IR.filestore.read === 'function' ? await IR.filestore.read('vocab.json') : null;
          if (oldText !== jsonText) {
            await IR.filestore.write('vocab.json', jsonText);
            if (typeof IR.filestore.csvVocab === 'function') await IR.filestore.write('vocab.csv', IR.filestore.csvVocab(res.entries));
          }
          IR.filestore._lastDiskText = jsonText;
          const tombJson = JSON.stringify(liveTombs, null, 1);
          const oldTomb = typeof IR.filestore.read === 'function' ? await IR.filestore.read('vocab-tombstones.json') : null;
          if ((oldTomb || '') !== tombJson && (liveTombs.length || oldTomb)) {
            await IR.filestore.write('vocab-tombstones.json', tombJson);
          }
        }
      } catch (e) { /* 存档写入失败不影响云同步本身 */ }

      let remoteVocabDiff;
      if (IR.filestore && typeof IR.filestore._diskDiffers === 'function') {
        remoteVocabDiff = IR.filestore._diskDiffers(remoteEntries, res.entries);
      } else {
        remoteVocabDiff = JSON.stringify(remoteEntries) !== JSON.stringify(res.entries);
      }
      const tombDiff = !this._sameTombs(remoteTombs, liveTombs);
      const now = Date.now();
      let pushedAny = false;
      if (remoteVocabDiff) {
        await this._putJson('vocab.json', res.entries);
        manifest.vocab = { updatedAt: now };
        pushedAny = true;
      }
      if (tombDiff) {
        await this._putJson('vocab-tombstones.json', liveTombs);
        manifest.tombstones = { updatedAt: now };
        pushedAny = true;
      }
      /* 上次同步可能已经把 vocab/墓碑文件传上去了，只是 manifest 没写成；
         重试时文件内容已一致、看不出差异，但本机仍有未提交改动 → 强制刷新清单版本，让其它设备能拉到 */
      if (!pushedAny && localDirty) {
        manifest.vocab = { updatedAt: now };
        manifest.tombstones = { updatedAt: now };
        pushedAny = true;
      }
      if (pushedAny) {
        ctx.remoteManifestDirty = true;
        await this._flushManifest(manifest, ctx);
        ctx.pushed.vocab++;
      }
      st.remoteSig = num(manifest.vocab && manifest.vocab.updatedAt) + ':' + num(manifest.tombstones && manifest.tombstones.updatedAt);
      if (num(st.localDirtyAt) > startDirtyAt) {
        st.localDirty = true; /* 同步期间词库又改了：下次继续推 */
      } else {
        st.localDirty = false;
        st.localDirtyAt = 0;
      }
    },

    /* ================= 书本同步 ================= */
    _extractMeta(book) {
      const m = {};
      META_FIELDS.forEach(k => { if (book && book[k] !== undefined) m[k] = book[k]; });
      return m;
    },
    _stripMeta(book) {
      const c = {};
      Object.keys(book || {}).forEach(k => { if (META_FIELDS.indexOf(k) < 0) c[k] = book[k]; });
      return c;
    },
    _hashText(str) {
      const s = String(str == null ? '' : str);
      let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ c, 2246822519);
      }
      return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + '-' + s.length;
    },
    _bookContentName(id) { return 'book-' + id + '.json'; },
    _bookMetaName(id) { return 'meta-' + id + '.json'; },
    async _getBookContent(id, remoteEntry, ctx) {
      const res = await this._dav('GET', this._bookContentName(id));
      if (res.status === 404) return null;
      if (res.status < 200 || res.status >= 300) throw this._statusError(res, '下载《' + id + '》正文');
      let j;
      try { j = JSON.parse(res.text); } catch (e) { throw this._err('BADJSON', '云端书籍文件 book-' + id + '.json 损坏（不是有效 JSON）'); }
      if (!j || typeof j !== 'object') return null;
      if (j.kind === 'book-content') return (j.content && typeof j.content === 'object') ? j.content : null;
      return j;
    },
    async _getBookMeta(id, remoteEntry, ctx) {
      const res = await this._dav('GET', this._bookMetaName(id));
      if (res.status === 404) return null;
      if (res.status < 200 || res.status >= 300) throw this._statusError(res, '下载《' + id + '》阅读进度');
      let j;
      try { j = JSON.parse(res.text); } catch (e) { throw this._err('BADJSON', '云端进度文件 meta-' + id + '.json 损坏'); }
      if (!j || typeof j !== 'object') return null;
      return { meta: (j.meta && typeof j.meta === 'object') ? j.meta : {}, updatedAt: num(j.updatedAt) };
    },
    async _putLocalBook(book, id, ctx) {
      const prev = this._applying;
      this._applying = true;
      try {
        await IR.bookStore.put(book);
      } catch (e) { throw this._err('LOCAL', '写入本机书籍失败：' + ((e && e.message) || e)); }
      finally { this._applying = prev; }
      ctx.localBooksChanged = true;
    },
    async _removeLocalBook(id, ctx) {
      const prev = this._applying;
      this._applying = true;
      try {
        await IR.bookStore.remove(id);
      } catch (e) { throw this._err('LOCAL', '删除本机书籍失败：' + ((e && e.message) || e)); }
      finally { this._applying = prev; }
      ctx.localBooksChanged = true;
    },
    async _syncBooks(manifest, ctx) {
      const stateBooks = this.state.books || (this.state.books = {});
      const localBooks = await IR.bookStore.getAll().catch(() => []);
      const localMap = new Map();
      (localBooks || []).forEach(b => { if (b && b.id) localMap.set(b.id, b); });
      const manifestBooks = manifest.books || (manifest.books = {});
      const ids = new Set([].concat(Array.from(localMap.keys()), Object.keys(manifestBooks), Object.keys(stateBooks)));

      for (const id of ids) {
        if (!id) continue;
        const lb = localMap.get(id) || null;
        const re = manifestBooks[id] || null;
        let st = Object.assign({}, stateBooks[id] || {});
        st.deletedAt = num(st.deletedAt);
        st.metaUpdatedAt = num(st.metaUpdatedAt);
        st.syncedMetaAt = num(st.syncedMetaAt);
        st.contentHash = st.contentHash || '';
        st.syncedContentHash = st.syncedContentHash || '';
        st.contentUpdatedAt = num(st.contentUpdatedAt);
        st.contentDirty = !!st.contentDirty;
        if (!lb && !re && st.deletedAt) continue;
        if (lb && !st.metaUpdatedAt) st.metaUpdatedAt = num(lb.lastOpenedAt) || num(lb.addedAt) || Date.now();

        let localDelAt = st.deletedAt;
        let remoteDelAt = re ? num(re.deletedAt) : 0;

        /* ---------- 本机删了，但本机已经没有这本书 ---------- */
        if (!lb && localDelAt) {
          const remoteMetaAt = re && !remoteDelAt ? num(re.metaUpdatedAt) : 0;
          if (re && !remoteDelAt && remoteMetaAt > localDelAt) {
            /* 删除之后另一台设备又读过 / 改过 → 以较新的远端为准，恢复这本书 */
            const content = await this._getBookContent(id, re, ctx);
            if (content) {
              const rm = await this._getBookMeta(id, re, ctx);
              const cleanContent = this._stripMeta(content);
              const nb = Object.assign({}, cleanContent, rm ? rm.meta : {}, { id: id });
              await this._putLocalBook(nb, id, ctx);
              const h = this._hashText(JSON.stringify(cleanContent));
              st = {
                deletedAt: 0, metaUpdatedAt: remoteMetaAt, syncedMetaAt: remoteMetaAt,
                contentUpdatedAt: num(re.contentUpdatedAt), contentHash: h, syncedContentHash: h, contentDirty: false
              };
              stateBooks[id] = st;
              localMap.set(id, nb);
              ctx.pulled.books++;
              if (rm) ctx.pulled.meta++;
            }
            continue;
          }
          const delAt = Math.max(localDelAt, remoteDelAt);
          const dirty = !re || num(re.deletedAt) !== delAt || num(re.metaUpdatedAt) || num(re.contentUpdatedAt) || re.contentHash;
          if (dirty) {
            manifestBooks[id] = { deletedAt: delAt, metaUpdatedAt: 0, contentUpdatedAt: 0, contentHash: '' };
            ctx.remoteManifestDirty = true;
            if (re && !remoteDelAt) {
              await this._deleteFile(this._bookContentName(id));
              await this._deleteFile(this._bookMetaName(id));
              ctx.pushed.deleted++;
            }
            await this._flushManifest(manifest, ctx);
          }
          stateBooks[id] = { deletedAt: delAt, metaUpdatedAt: 0, syncedMetaAt: 0, contentUpdatedAt: 0, contentHash: '', syncedContentHash: '', contentDirty: false };
          continue;
        }

        /* ---------- 本机有书，远端标记删除 ---------- */
        if (lb && remoteDelAt) {
          const localMetaAt = num(st.metaUpdatedAt) || num(lb.lastOpenedAt) || num(lb.addedAt) || 0;
          if (remoteDelAt >= localMetaAt) {
            await this._removeLocalBook(id, ctx);
            localMap.delete(id);
            stateBooks[id] = { deletedAt: remoteDelAt, metaUpdatedAt: 0, syncedMetaAt: 0, contentUpdatedAt: 0, contentHash: '', syncedContentHash: '', contentDirty: false };
            ctx.pulled.deleted++;
            continue;
          }
          /* 删除之后本机又读了 / 改了 → 本机更新，按「重新上传」复活 */
          remoteDelAt = 0;
        }

        /* ---------- 本机有书：上传新书 / 对账内容 + 进度 ---------- */
        if (lb) {
          let remoteEntry = re && !remoteDelAt ? Object.assign({}, re) : null;
          let entryDirty = false;
          const strip = this._stripMeta(lb);
          const sHash0 = st.syncedContentHash || '';
          let lHash = (st.contentDirty || !sHash0) ? this._hashText(JSON.stringify(strip)) : (st.contentHash || '');
          let sHash = sHash0;
          let rHash = remoteEntry ? (remoteEntry.contentHash || '') : '';
          let contentBase = null;
          let contentDownloaded = false;

          const uploadContent = async () => {
            const content = this._stripMeta(lb);
            const hash = lHash || this._hashText(JSON.stringify(content));
            const cAt = Date.now();
            await this._putJson(this._bookContentName(id), {
              app: APP, kind: 'book-content', version: VERSION, id: id, updatedAt: cAt, content: content
            });
            if (!remoteEntry) remoteEntry = { deletedAt: 0, metaUpdatedAt: 0, contentUpdatedAt: 0, contentHash: '' };
            remoteEntry.deletedAt = 0;
            remoteEntry.contentHash = hash;
            remoteEntry.contentUpdatedAt = cAt;
            entryDirty = true;
            ctx.pushed.books++;
            st.contentHash = hash;
            st.syncedContentHash = hash;
            st.contentUpdatedAt = cAt;
            st.contentDirty = false;
            lHash = hash; sHash = hash; rHash = hash;
          };
          const downloadContent = async () => {
            const raw = await this._getBookContent(id, remoteEntry, ctx);
            if (!raw) return false;
            const clean = this._stripMeta(raw);
            const actual = this._hashText(JSON.stringify(clean));
            if (remoteEntry.contentHash !== actual) { remoteEntry.contentHash = actual; entryDirty = true; }
            contentBase = clean;
            contentDownloaded = true;
            rHash = actual;
            st.contentHash = actual;
            st.syncedContentHash = actual;
            st.contentDirty = false;
            st.contentUpdatedAt = num(remoteEntry.contentUpdatedAt);
            ctx.pulled.books++;
            return true;
          };

          if (!remoteEntry) {
            await uploadContent();
          } else if (!rHash || !remoteEntry.contentHash) {
            await uploadContent();
          } else if (!sHash) {
            if (lHash === rHash) {
              sHash = rHash;
              st.contentHash = lHash;
              st.syncedContentHash = lHash;
              st.contentDirty = false;
            } else if (!(await downloadContent())) {
              await uploadContent();
            }
          } else {
            const localContentChanged = lHash !== sHash;
            const remoteContentChanged = rHash !== sHash;
            if (localContentChanged && !remoteContentChanged) {
              await uploadContent();
            } else if (remoteContentChanged && !localContentChanged) {
              if (!(await downloadContent())) await uploadContent();
            } else if (localContentChanged && remoteContentChanged) {
              const localAt = num(st.contentUpdatedAt) || num(lb.addedAt) || 0;
              const remoteAt = num(remoteEntry.contentUpdatedAt) || 0;
              if (localAt >= remoteAt) await uploadContent();
              else if (!(await downloadContent())) await uploadContent();
            }
          }

          /* 内容同步完成后对账进度 / 分组 / 统计（meta 只有几 KB） */
          let localMetaAt = num(st.metaUpdatedAt) || num(lb.lastOpenedAt) || num(lb.addedAt) || 0;
          let baseMetaAt = num(st.syncedMetaAt) || 0;
          let remoteMetaAt = num(remoteEntry && remoteEntry.metaUpdatedAt);
          let localMetaChanged = localMetaAt > baseMetaAt;
          let remoteMetaChanged = remoteMetaAt > baseMetaAt;
          let metaForBook = this._extractMeta(lb);
          let wroteBook = false;

          if (remoteMetaChanged && (!localMetaChanged || remoteMetaAt >= localMetaAt)) {
            const rm = await this._getBookMeta(id, remoteEntry, ctx);
            if (rm) {
              metaForBook = rm.meta || {};
              const nb = Object.assign({}, contentBase || this._stripMeta(lb), metaForBook, { id: id });
              await this._putLocalBook(nb, id, ctx);
              localMap.set(id, nb);
              wroteBook = true;
              st.metaUpdatedAt = remoteMetaAt;
              st.syncedMetaAt = remoteMetaAt;
              localMetaAt = remoteMetaAt;
              localMetaChanged = false;
              ctx.pulled.meta++;
            } else {
              /* 云端进度文件丢了 → 用本机补一份 */
              localMetaAt = Math.max(localMetaAt, Date.now());
              localMetaChanged = true;
              st.metaUpdatedAt = localMetaAt;
            }
          }

          if (localMetaChanged) {
            if (contentBase && !wroteBook) {
              const nb = Object.assign({}, contentBase, metaForBook, { id: id });
              await this._putLocalBook(nb, id, ctx);
              localMap.set(id, nb);
            }
            await this._putJson(this._bookMetaName(id), {
              app: APP, kind: 'book-meta', version: VERSION, id: id, updatedAt: localMetaAt, meta: metaForBook
            });
            if (!remoteEntry) remoteEntry = { deletedAt: 0, metaUpdatedAt: 0, contentUpdatedAt: 0, contentHash: '' };
            remoteEntry.deletedAt = 0;
            remoteEntry.metaUpdatedAt = localMetaAt;
            entryDirty = true;
            ctx.pushed.meta++;
            st.metaUpdatedAt = localMetaAt;
            st.syncedMetaAt = localMetaAt;
          } else if (contentBase && !wroteBook) {
            const nb = Object.assign({}, contentBase, metaForBook, { id: id });
            await this._putLocalBook(nb, id, ctx);
            localMap.set(id, nb);
          }

          if (!remoteEntry) remoteEntry = { deletedAt: 0, metaUpdatedAt: localMetaAt, contentUpdatedAt: 0, contentHash: '' };
          if (entryDirty) {
            manifestBooks[id] = remoteEntry;
            ctx.remoteManifestDirty = true;
            await this._flushManifest(manifest, ctx);
          }

          /* 同步过程中本机又存了更新的进度 → 不要覆盖更大的 metaUpdatedAt */
          const liveSt = stateBooks[id];
          if (liveSt && num(liveSt.metaUpdatedAt) > st.metaUpdatedAt) {
            st.metaUpdatedAt = num(liveSt.metaUpdatedAt);
          }
          stateBooks[id] = st;
          continue;
        }

        /* ---------- 本机没有，远端有且未删除 → 下载到本机 ---------- */
        if (re && !remoteDelAt) {
          const content = await this._getBookContent(id, re, ctx);
          if (!content) continue;
          const rm = await this._getBookMeta(id, re, ctx);
          const cleanContent = this._stripMeta(content);
          const nb = Object.assign({}, cleanContent, rm ? rm.meta : {}, { id: id });
          await this._putLocalBook(nb, id, ctx);
          const h = this._hashText(JSON.stringify(cleanContent));
          const remoteMetaAt = num(re.metaUpdatedAt);
          stateBooks[id] = {
            deletedAt: 0,
            metaUpdatedAt: remoteMetaAt,
            syncedMetaAt: remoteMetaAt,
            contentUpdatedAt: num(re.contentUpdatedAt),
            contentHash: h,
            syncedContentHash: h,
            contentDirty: false
          };
          localMap.set(id, nb);
          ctx.pulled.books++;
          if (rm) ctx.pulled.meta++;
          continue;
        }
      }

      if (ctx.localBooksChanged && IR.reader && typeof IR.reader.initShelf === 'function') {
        try { await IR.reader.initShelf(); } catch (e) { /* 书架刷新失败不影响同步 */ }
      }
    },

    /* ================= 一次完整同步 ================= */
    _newCtx() {
      return {
        remoteManifestDirty: false,
        deletes: [],
        localBooksChanged: false,
        pushed: { settings: 0, vocab: 0, books: 0, meta: 0, deleted: 0 },
        pulled: { settings: 0, vocab: 0, books: 0, meta: 0, deleted: 0 }
      };
    },
    _sum(obj) {
      return Object.keys(obj).reduce((n, k) => n + num(obj[k]), 0);
    },
    async _syncOnce(trigger) {
      this._validateCfg();
      this._loadState();
      this._alignRemoteState(this.cfg);
      this._reqCount = 0;
      const ctx = this._newCtx();
      await this._ensureDir(false);
      const manifest = await this._getManifest();
      await this._syncSettings(manifest, ctx);
      await this._syncVocab(manifest, ctx);
      await this._syncBooks(manifest, ctx);
      if (manifest._isNew || ctx.remoteManifestDirty) await this._flushManifest(manifest, ctx);
      if (ctx.pulled.settings && !ctx.localBooksChanged && IR.reader && typeof IR.reader.initShelf === 'function') {
        try { await IR.reader.initShelf(); } catch (e) { /* 书架刷新失败不影响同步 */ }
      }
      const now = Date.now();
      this.state.lastSyncAt = now;
      this.state.lastError = '';
      this._lastError = '';
      const summary = {
        at: now,
        pushed: ctx.pushed,
        pulled: ctx.pulled,
        pushedTotal: this._sum(ctx.pushed),
        pulledTotal: this._sum(ctx.pulled),
        requests: this._reqCount
      };
      this.state.lastSummary = summary;
      this._saveState();
      ctx.trigger = trigger || 'manual';
      ctx.summary = summary;
      return { ok: true, summary: summary };
    },
    async sync(opts) {
      opts = opts || {};
      const trigger = opts.trigger || 'manual';
      this._loadCfg();
      if (!this._configured()) {
        const e = this._err('CFG', '请先填写服务器地址、账号和应用密码，再点「立即同步」');
        if (trigger === 'manual') throw e;
        return { ok: false, error: this._friendlyError(e) };
      }
      if (this._busy) {
        if (trigger === 'manual' && this._busyPromise) return this._busyPromise;
        return { ok: false, busy: true };
      }
      this._busy = true;
      this._dirtyDuringSync = false;
      this._lastStatusText = '同步中…';
      this.refreshUI();
      this._busyPromise = (async () => {
        try {
          const r = await this._syncOnce(trigger);
          this._lastStatusText = '';
          const pulled = r.summary.pulledTotal;
          if (pulled > 0 && trigger !== 'manual') {
            const parts = [];
            if (r.summary.pulled.settings) parts.push('设置');
            if (r.summary.pulled.vocab) parts.push(r.summary.pulled.vocab + ' 个词');
            if (r.summary.pulled.books) parts.push(r.summary.pulled.books + ' 本书');
            if (r.summary.pulled.meta) parts.push(r.summary.pulled.meta + ' 条进度');
            if (r.summary.pulled.deleted) parts.push(r.summary.pulled.deleted + ' 本删除');
            if (parts.length && IR.toast) IR.toast('云同步：已拉取 ' + parts.join(' / '), 'ok');
          }
          if (this._dirtyDuringSync) this._scheduleAuto(2000);
          return r;
        } catch (e) {
          const msg = this._friendlyError(e);
          this.state.lastError = msg;
          this.state.lastSummary = { at: Date.now(), pushed: { settings: 0, vocab: 0, books: 0, meta: 0, deleted: 0 }, pulled: { settings: 0, vocab: 0, books: 0, meta: 0, deleted: 0 }, pushedTotal: 0, pulledTotal: 0, requests: this._reqCount, error: msg };
          this._saveState();
          this._lastError = msg;
          this._lastStatusText = '';
          if (IR.toast) {
            if (trigger === 'manual' || (trigger === 'auto' && opts.notifyError !== false)) {
              IR.toast('云同步失败：' + msg, 'err');
            }
          }
          throw e;
        } finally {
          this._busy = false;
          this._busyPromise = null;
          this.refreshUI();
        }
      })();
      return this._busyPromise;
    },
    async test(opts) {
      opts = opts || {};
      this._loadCfg();
      this._lastStatusText = '测试连接中…';
      this.refreshUI();
      try {
        const r = await this.testConnection(this.cfg);
        this._lastStatusText = '连接成功 ✓';
        this._lastError = '';
        if (IR.toast && opts.toast !== false) IR.toast('云同步连接成功', 'ok');
        return r;
      } catch (e) {
        const msg = this._friendlyError(e);
        this._lastError = msg;
        this._lastStatusText = '';
        if (IR.toast) IR.toast('连接失败：' + msg, 'err');
        throw e;
      } finally {
        this.refreshUI();
      }
    },

    /* ================= 本地变更钩子（由 filestore.js 调用） ================= */
    noteChange(kind, detail) {
      if (this._applying) return;
      const st = this._loadState();
      const now = Date.now();
      let delay = 2500;
      if (kind === 'settings') {
        st.settings = st.settings || { localAt: 0, syncedAt: 0 };
        st.settings.localAt = now;
      } else if (kind === 'vocab') {
        st.vocab = st.vocab || { remoteSig: null, localDirty: false, localDirtyAt: 0 };
        st.vocab.localDirty = true;
        st.vocab.localDirtyAt = now;
      } else if (kind === 'book' && detail) {
        st.books = st.books || {};
        const cur = st.books[detail] || { metaUpdatedAt: 0, syncedMetaAt: 0, contentHash: '', syncedContentHash: '', deletedAt: 0, contentDirty: false };
        if (!cur.syncedContentHash && !cur.contentHash) cur.contentDirty = true;
        cur.metaUpdatedAt = now;
        cur.deletedAt = 0;
        st.books[detail] = cur;
        delay = 18000; /* 阅读时每 3 秒落盘一次，进度云同步合并成约 18 秒一批 */
      } else if (kind === 'book-del' && detail) {
        st.books = st.books || {};
        const cur = st.books[detail] || {};
        cur.deletedAt = now;
        cur.metaUpdatedAt = 0;
        cur.syncedMetaAt = 0;
        cur.contentDirty = false;
        st.books[detail] = cur;
        delay = 2000;
      }
      this._saveState();
      if (this._busy) { this._dirtyDuringSync = true; return; }
      if (!this._started) return;
      this._loadCfg();
      if (!this._configured() || !this.cfg.auto) return;
      this._scheduleAuto(delay);
    },
    _scheduleAuto(delay) {
      if (!this._started) return;
      this._loadCfg();
      if (!this._configured() || !this.cfg.auto) return;
      const now = Date.now();
      /* 自动同步节流：最快 45 秒一次，避免坚果云等 WebDAV 的 30 分钟请求频率限制 */
      const minGap = 45000;
      const lastEnd = num(this.state && this.state.lastSyncAt);
      const earliest = lastEnd ? lastEnd + minGap : now;
      const due = Math.max(now + num(delay || 2500), earliest);
      if (this._autoTimer && this._autoDueAt && this._autoDueAt <= due) return;
      if (this._autoTimer) clearTimeout(this._autoTimer);
      this._autoDueAt = due;
      this._autoTimer = setTimeout(() => {
        this._autoTimer = null;
        this._autoDueAt = 0;
        if (!this._started || this._busy) return;
        this._loadCfg();
        if (!this._configured() || !this.cfg.auto) return;
        this.sync({ trigger: 'auto' }).catch(() => {});
      }, Math.max(50, due - now));
    },

    /* ================= 启动 / 定时检查远端 ================= */
    _bindLifecycle() {
      if (typeof document === 'undefined' || typeof window === 'undefined') return;
      if (this._lifecycleBound) return;
      this._lifecycleBound = true;
      const poll = () => {
        if (!this._started || this._busy || document.visibilityState === 'hidden') return;
        this._loadCfg();
        if (!this._configured() || !this.cfg.auto) return;
        this.sync({ trigger: 'auto', notifyError: false }).catch(() => {});
      };
      this._pollTimer = setInterval(poll, 5 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (this._busy) return;
        this._loadCfg();
        if (!this._configured() || !this.cfg.auto) return;
        const last = num(this.state && this.state.lastSyncAt);
        if (!last || Date.now() - last >= 60000) {
          this.sync({ trigger: 'auto', notifyError: false }).catch(() => {});
        }
      });
      window.addEventListener('online', () => {
        if (!this._started || this._busy) return;
        this._loadCfg();
        if (this._configured() && this.cfg.auto) this._scheduleAuto(1500);
      });
    },
    init() {
      if (this._started) return;
      this._started = true;
      this._loadCfg();
      this._loadState();
      if (!this.state.remoteKey) this._alignRemoteState(this.cfg);
      this._wrapSettingsMount();
      /* 首次 mount 发生在 init 之前（app.js 先挂设置页再初始化云同步），补挂一次卡片 */
      try {
        const mount = typeof document !== 'undefined' ? document.getElementById('settingsMount') : null;
        if (mount && !mount.querySelector('[data-cloud-card]')) this.mountInto(mount);
      } catch (e) { /* 忽略 */ }
      this._bindLifecycle();
      this.refreshUI();
      if (this._configured() && this.cfg.auto) {
        this._scheduleAuto(1200);
      }
    },

    /* ================= 设置页紧凑 UI ================= */
    _wrapSettingsMount() {
      if (!IR.settingsPage || IR.settingsPage._cloudMountWrapped) return;
      const orig = IR.settingsPage.mount.bind(IR.settingsPage);
      const self = this;
      IR.settingsPage.mount = function (mountEl) {
        orig(mountEl);
        try { self.mountInto(mountEl); } catch (e) { /* 忽略注入失败 */ }
      };
      IR.settingsPage._cloudMountWrapped = true;
    },
    mountInto(mountEl) {
      if (!mountEl || typeof document === 'undefined') return;
      this._loadCfg();
      this._loadState();
      const sec = mountEl.querySelector ? mountEl.querySelector('.settings-section[data-sec="storage"]') : null;
      if (!sec) return;
      const old = sec.querySelector('[data-cloud-card]');
      if (old) old.remove();
      const card = document.createElement('div');
      card.className = 'cloud-card';
      card.setAttribute('data-cloud-card', '');
      card.innerHTML = this._cardHtml();
      sec.appendChild(card);
      this._uiRoot = card;
      this._bindUi(card);
      this.refreshUI();
    },
    _cardHtml() {
      const c = this.cfg || this._loadCfg();
      const p = providerOf(c.provider);
      const opt = PROVIDERS.map(x => `<option value="${x.id}"${x.id === p.id ? ' selected' : ''}>${IR.esc ? IR.esc(x.name) : x.name}</option>`).join('');
      const val = v => (IR.esc ? IR.esc(v == null ? '' : v) : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'));
      return `
        <div class="cloud-head">
          <div class="cloud-title"><span class="cloud-dot">☁</span>云同步 · 免费 WebDAV <span class="cloud-badge" data-cloud-badge>未配置</span></div>
          <span class="cloud-hint" data-cloud-hint title="${val(p.hint)}">${val(p.hint)}</span>
        </div>
        <div class="cloud-grid">
          <label class="cloud-field cloud-f-provider"><span>服务商</span><select class="input" data-cloud-provider>${opt}</select></label>
          <label class="cloud-field cloud-f-url"><span>服务器地址</span><input class="input" data-cloud-url value="${val(c.url)}" placeholder="${val(p.urlPlaceholder)}" spellcheck="false"></label>
          <label class="cloud-field cloud-f-dir"><span>远程目录</span><input class="input" data-cloud-dir value="${val(c.dir)}" placeholder="InkLadder" spellcheck="false"></label>
          <label class="cloud-field cloud-f-user"><span>账号</span><input class="input" data-cloud-user value="${val(c.user)}" placeholder="${val(p.userPlaceholder)}" autocomplete="username" spellcheck="false"></label>
          <label class="cloud-field cloud-f-pass"><span>应用密码</span><input class="input" type="password" data-cloud-pass value="${val(c.pass)}" placeholder="${val(p.passPlaceholder)}" autocomplete="current-password"></label>
          <div class="cloud-toggles">
            <label class="cloud-check" title="开启后：本机改动自动同步到云端，并定时拉取另一台设备的新进度"><input type="checkbox" data-cloud-auto${c.auto ? ' checked' : ''}><span>自动同步</span></label>
            <label class="cloud-check" title="关闭后：只同步设置、词库、书籍，API Key 只留在本机"><input type="checkbox" data-cloud-keys${c.syncKeys ? ' checked' : ''}><span>同步 API Key</span></label>
          </div>
        </div>
        <div class="cloud-foot">
          <button type="button" class="btn btn-sm" data-cloud-test>测试连接</button>
          <button type="button" class="btn btn-sm btn-primary" data-cloud-sync>立即同步</button>
          <span class="cloud-status" data-cloud-status></span>
        </div>`;
    },
    _readUi(card) {
      const get = s => card.querySelector(s);
      const prov = get('[data-cloud-provider]');
      const p = providerOf(prov && prov.value);
      return {
        provider: p.id,
        url: trimStr(get('[data-cloud-url]') && get('[data-cloud-url]').value),
        dir: trimStr(get('[data-cloud-dir]') && get('[data-cloud-dir]').value).replace(/^\/+|\/+$/g, '') || 'InkLadder',
        user: trimStr(get('[data-cloud-user]') && get('[data-cloud-user]').value),
        pass: get('[data-cloud-pass]') ? String(get('[data-cloud-pass]').value || '') : '',
        auto: !!(get('[data-cloud-auto]') && get('[data-cloud-auto]').checked),
        syncKeys: !!(get('[data-cloud-keys]') && get('[data-cloud-keys]').checked)
      };
    },
    _bindUi(card) {
      const get = s => card.querySelector(s);
      if (!this._uiBound || this._uiRoot !== card) {
        this._uiBound = true;
      }
      const saveFields = (opts) => {
        const next = this._readUi(card);
        this.saveCfg(next, Object.assign({ noAuto: true, noUi: true }, opts || {}));
      };
      /* 注意：自动同步开关单独处理（saveFields 默认不自动调度，避免改个字段就触发同步） */
      const prov = get('[data-cloud-provider]');
      if (prov) prov.addEventListener('change', () => {
        const p = providerOf(prov.value);
        const urlEl = get('[data-cloud-url]'), userEl = get('[data-cloud-user]'), passEl = get('[data-cloud-pass]'), hintEl = get('[data-cloud-hint]');
        /* 切换服务商时：预设地址直接带出；用户手填的自定义地址则保留 */
        if (urlEl) {
          const cur = trimStr(urlEl.value);
          if (p.url) urlEl.value = p.url;
          else if (!cur || PROVIDERS.some(x => x.url && x.url === cur)) urlEl.value = '';
          urlEl.placeholder = p.urlPlaceholder;
        }
        if (userEl) userEl.placeholder = p.userPlaceholder;
        if (passEl) passEl.placeholder = p.passPlaceholder;
        if (hintEl) { hintEl.textContent = p.hint; hintEl.title = p.hint; }
        saveFields({ noAuto: true });
        this.refreshUI();
      });
      ['[data-cloud-url]', '[data-cloud-dir]', '[data-cloud-user]', '[data-cloud-pass]'].forEach(sel => {
        const el = get(sel);
        if (el) el.addEventListener('change', () => saveFields({ noAuto: true }));
      });
      ['[data-cloud-auto]', '[data-cloud-keys]'].forEach(sel => {
        const el = get(sel);
        if (!el) return;
        el.addEventListener('change', () => {
          saveFields({ noAuto: sel === '[data-cloud-keys]' });
          if (sel === '[data-cloud-auto]' && el.checked && this.state && this.state.lastSyncAt && Date.now() - this.state.lastSyncAt < 45000) return;
          if (this._started && this._configured() && this.cfg.auto) this._scheduleAuto(sel === '[data-cloud-auto]' ? 800 : 2500);
          this.refreshUI();
        });
      });
      const btnTest = get('[data-cloud-test]');
      if (btnTest) btnTest.addEventListener('click', async () => {
        saveFields({ noAuto: true });
        if (this._busy) return;
        if (btnTest.disabled) return;
        btnTest.disabled = true;
        try { await this.test({ toast: true }); } catch (e) { /* toast 已提示 */ } finally { btnTest.disabled = false; }
      });
      const btnSync = get('[data-cloud-sync]');
      if (btnSync) btnSync.addEventListener('click', async () => {
        saveFields({ noAuto: true });
        if (this._busy) return;
        btnSync.disabled = true;
        try {
          const r = await this.sync({ trigger: 'manual' });
          if (IR.toast) {
            const s = r.summary;
            const p = this._sum ? this._sum(s.pushed) : 0;
            const pl = this._sum ? this._sum(s.pulled) : 0;
            IR.toast(p + pl > 0 ? `云同步完成：上传 ${p} 项 / 拉取 ${pl} 项` : '云同步完成：云端与本机已是最新', 'ok');
          }
        } catch (e) { /* toast 已提示 */ } finally { btnSync.disabled = false; this.refreshUI(); }
      });
    },
    _summaryText() {
      const st = this.state || {};
      const sum = st.lastSummary;
      const pad = n => String(n).padStart(2, '0');
      const fmtTime = ms => {
        const d = new Date(ms);
        return pad(d.getHours()) + ':' + pad(d.getMinutes());
      };
      if (sum && sum.error) return '同步失败：' + sum.error;
      if (!st.lastSyncAt) return this._configured() ? '尚未同步，点「立即同步」或等待自动同步' : '填好网盘 WebDAV 信息后点「测试连接」';
      const pushed = sum ? this._sum(sum.pushed) : 0;
      const pulled = sum ? this._sum(sum.pulled) : 0;
      const bits = ['上次同步 ' + fmtTime(st.lastSyncAt)];
      if (pushed) bits.push('上传 ' + pushed);
      if (pulled) bits.push('拉取 ' + pulled);
      if (!pushed && !pulled) bits.push('已是最新');
      return bits.join(' · ');
    },
    refreshUI() {
      const card = (typeof document !== 'undefined') ? (this._uiRoot && document.body && document.body.contains(this._uiRoot) ? this._uiRoot : document.querySelector('[data-cloud-card]')) : null;
      if (!card) return;
      this._uiRoot = card;
      this._loadCfg();
      this._loadState();
      const c = this.cfg;
      const badge = card.querySelector('[data-cloud-badge]');
      const status = card.querySelector('[data-cloud-status]');
      const btnSync = card.querySelector('[data-cloud-sync]');
      const btnTest = card.querySelector('[data-cloud-test]');
      const configured = this._configured();
      if (badge) {
        badge.textContent = this._busy ? '同步中…' : (configured ? (c.auto ? '自动同步' : '手动同步') : '未配置');
        badge.className = 'cloud-badge' + (configured ? ' ok' : '') + (this._lastError ? ' bad' : '');
      }
      if (status) {
        let txt = this._lastStatusText || this._summaryText();
        let cls = '';
        if (this._lastError && !this._busy && !this._lastStatusText) { txt = '同步失败：' + this._lastError; cls = ' err'; }
        else if (this._lastStatusText === '连接成功 ✓') cls = ' ok';
        else if ((this.state && this.state.lastError) && !this._busy && !this._lastError) { txt = '上次同步失败：' + this.state.lastError; cls = ' err'; }
        else if (configured && this.state && this.state.lastSyncAt && !this._busy) cls = ' ok';
        status.textContent = txt;
        status.className = 'cloud-status' + cls;
        status.title = txt;
      }
      if (btnSync) btnSync.textContent = this._busy ? '同步中…' : '立即同步';
      if (btnSync) btnSync.disabled = this._busy;
      if (btnTest) btnTest.disabled = this._busy;
    },

    /* ================= 给设置页/测试使用 ================= */
    provider(id) { return providerOf(id); }
  };

  /* 脚本加载时（settings.js 已先加载）立刻包住设置页 mount，首次打开设置页就能注入云同步卡片 */
  try { IR.cloud._wrapSettingsMount(); } catch (e) { /* 忽略 */ }
  /* 样式兜底：index.html 已直接引入 css/cloud.css；若旧页面没带，这里补上 */
  try {
    if (typeof document !== 'undefined' && document.head && !document.querySelector('link[data-cloud-css]')) {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = 'css/cloud.css';
      l.setAttribute('data-cloud-css', '');
      document.head.appendChild(l);
    }
  } catch (e) { /* 忽略 */ }
})();