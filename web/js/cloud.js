/* 墨阶 InkLadder — 免费云同步（WebDAV + Google Drive / OneDrive 网页授权）
   支持：
     · 国内 WebDAV：坚果云 / 123云盘 / 天翼云盘；海外 WebDAV：InfiniCLOUD / Koofr；自定义 WebDAV
     · Google Drive（appDataFolder 隐藏应用目录）与 Microsoft OneDrive（Graph 应用专属目录）：
       浏览器 OAuth 2.0 + PKCE 网页登录，本地服务 /__oauth 接收回调并回传给客户端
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
  const LS_OAUTH = 'ir.cloud.oauth.v1';
  const LS_PENDING = 'ir.cloud.oauth.pending';
  const APP = 'inkladder-cloud';
  const VERSION = 1;

  /* 这些字段随阅读高频变化，单独走 meta-<id>.json（几 KB），不重传整本书 */
  const META_FIELDS = ['progress', 'bi', 'readState', 'finishedAt', 'lastOpenedAt', 'readSeconds', 'grpId', 'mode', 'stats', 'bookmarks'];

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

  /* OAuth 云盘配置。Google Drive 与 OneDrive 均内置公开客户端 ID（桌面/公共客户端，走 PKCE；
     客户端 ID 本身是公开标识，不内置任何 Client Secret），用户点「网页登录并绑定」直接走官方授权页即可。
     仍支持在设置页「高级设置」里填自定义 Client ID / Secret 覆盖，或构建时通过
     window.IR_CLOUD_CLIENT_IDS = { gdrive: '...', onedrive: '...' } 注入。 */
  const BUILTIN_OAUTH_CLIENT_IDS = {
    gdrive: '119384096865-59un5tc2pdnrm1cp3qsd1s05amn16rro.apps.googleusercontent.com',
    onedrive: '9eebbb83-0d27-404d-9d30-3e4b670c1095'
  };
  const OAUTH = {
    gdrive: {
      id: 'gdrive', name: 'Google Drive',
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scope: 'openid email https://www.googleapis.com/auth/drive.appdata',
      extraAuth: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
      consoleUrl: 'https://console.cloud.google.com/apis/credentials',
      site: 'https://drive.google.com/',
      title: 'Google Drive',
      guide: '已内置 Google 登录客户端「ink」，直接点「网页登录并绑定」即可。如需使用自己的客户端：在 Google Cloud Console「API 和服务 → 库」启用 Google Drive API；到「凭据」创建「OAuth 客户端 ID」（桌面应用），把 Client ID / Client Secret 填到下方；并在「OAuth 同意屏幕」把登录账号加为测试用户。'
    },
    onedrive: {
      id: 'onedrive', name: 'Microsoft OneDrive',
      authUrl: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',
      tokenUrl: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
      scope: 'Files.ReadWrite.AppFolder offline_access openid profile',
      extraAuth: { prompt: 'select_account' },
      consoleUrl: 'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
      site: 'https://onedrive.live.com/',
      title: 'OneDrive',
      guide: '已内置 Microsoft 登录客户端（个人 Microsoft 帐户），直接点「网页登录并绑定」即可，无需填写 Client ID / Secret。如需使用自己的 Azure 应用：在 Azure 门户「应用注册」新建应用 →「身份验证」→ 添加平台选「单页应用程序（SPA）」，重定向 URI 填下方回调地址 → 复制「应用程序(客户端) ID」填到下方。OneDrive 数据保存在应用专属文件夹（special/approot）里。'
    }
  };

  const PROVIDERS = [
    {
      id: 'gdrive', name: 'Google Drive', kind: 'oauth', oauth: 'gdrive',
      title: 'Google Drive', site: OAUTH.gdrive.site,
      hint: '已内置 Google 登录（ink）：点「网页登录并绑定」直接在 Google 官方页面登录即可，无需填写 Client ID；数据保存在 Google Drive 的隐藏应用文件夹（appDataFolder），不会弄乱你的网盘。'
    },
    {
      id: 'onedrive', name: 'Microsoft OneDrive', kind: 'oauth', oauth: 'onedrive',
      title: 'OneDrive', site: OAUTH.onedrive.site,
      hint: '已内置 Microsoft 登录：点「网页登录并绑定」直接在 Microsoft 官方页面登录即可，无需填写 Client ID；数据保存在 OneDrive 的应用专属文件夹（special/approot），不会弄乱你的普通文件。'
    },
    {
      id: 'nutstore', name: '坚果云', kind: 'webdav',
      title: '免费 WebDAV', site: 'https://www.jianguoyun.com/',
      url: 'https://dav.jianguoyun.com/dav/',
      urlPlaceholder: 'https://dav.jianguoyun.com/dav/',
      userPlaceholder: '坚果云登录邮箱',
      passPlaceholder: '第三方应用密码（不是登录密码）',
      hint: '坚果云免费版每月上传 1GB / 下载 3GB；密码在「账户信息 → 安全选项 → 第三方应用管理」生成。'
    },
    {
      id: 'pan123', name: '123云盘', kind: 'webdav',
      title: '免费 WebDAV', site: 'https://www.123pan.com/',
      url: '',
      urlPlaceholder: 'https://webdav-你的UID.pd1.123pan.cn/webdav',
      userPlaceholder: '123云盘注册手机号',
      passPlaceholder: 'WebDAV 应用密码（网页生成）',
      hint: '123云盘 2TB 免费空间；网页「工具中心 → 第三方挂载 → WebDAV」生成专属地址和应用密码（需含 WebDAV 权益，免费额度以官网为准）。'
    },
    {
      id: 'tianyi', name: '天翼云盘', kind: 'webdav',
      title: '免费 WebDAV', site: 'https://cloud.189.cn/',
      url: 'https://dav.cloud.189.cn/',
      urlPlaceholder: 'https://dav.cloud.189.cn/',
      userPlaceholder: '天翼云盘账号（手机号）',
      passPlaceholder: 'WebDAV 授权密码（非登录密码）',
      hint: '天翼云盘免费 30GB；需在官方页面 / 客户端开通 WebDAV 并生成授权密码（入口与权益以官网为准）。'
    },
    {
      id: 'infinicloud', name: 'InfiniCLOUD', kind: 'webdav',
      title: '免费 WebDAV', site: 'https://teracloud.jp/',
      url: '',
      urlPlaceholder: 'https://你的ID.teracloud.jp/dav/',
      userPlaceholder: 'InfiniCLOUD 用户名',
      passPlaceholder: '应用密码',
      hint: 'InfiniCLOUD 免费 20GB；把服务器地址里的「你的ID」换成你的账号 ID（也可用 *.infini-cloud.net/dav/）。'
    },
    {
      id: 'koofr', name: 'Koofr', kind: 'webdav',
      title: '免费 WebDAV', site: 'https://koofr.eu/',
      url: 'https://app.koofr.net/dav/Koofr',
      urlPlaceholder: 'https://app.koofr.net/dav/Koofr',
      userPlaceholder: 'Koofr 注册邮箱',
      passPlaceholder: '应用密码',
      hint: 'Koofr 免费 10GB；在网页版 Preferences → Password 里生成 App password（不能填登录密码）。'
    },
    {
      id: 'custom', name: '自定义 WebDAV', kind: 'webdav',
      title: '自定义 WebDAV', site: 'https://en.wikipedia.org/wiki/WebDAV',
      url: '',
      urlPlaceholder: 'https://example.com/dav/',
      userPlaceholder: '账号（可留空）',
      passPlaceholder: '密码 / 应用密码',
      hint: '支持任何标准 WebDAV（NAS / Nextcloud / 自建）；需要支持 GET / PUT / DELETE / MKCOL。'
    }
  ];

  const DEFAULT_CFG = {
    provider: 'nutstore',
    url: 'https://dav.jianguoyun.com/dav/',
    dir: 'InkLadder',
    user: '',
    pass: '',
    auto: true,
    syncKeys: true,
    oauthClientIds: { gdrive: '', onedrive: '' },
    oauthClientSecrets: { gdrive: '', onedrive: '' }
  };

  const clone = obj => {
    try { return JSON.parse(JSON.stringify(obj == null ? null : obj)); } catch (e) { return obj; }
  };
  const num = v => Number(v) || 0;
  const trimStr = v => String(v == null ? '' : v).trim();
  const b64url = bytes => {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    let out;
    if (typeof btoa === 'function') out = btoa(bin);
    else if (typeof Buffer !== 'undefined') out = Buffer.from(arr).toString('base64');
    else out = '';
    return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const randBytes = n => {
    const arr = new Uint8Array(n);
    const c = (typeof crypto !== 'undefined' && crypto) || (typeof window !== 'undefined' && window.crypto);
    if (c && typeof c.getRandomValues === 'function') c.getRandomValues(arr);
    else for (let i = 0; i < n; i++) arr[i] = Math.floor(Math.random() * 256);
    return arr;
  };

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
    _mountEl: null,
    _gdFiles: null,
    _oauthBusy: false,
    PROVIDERS: PROVIDERS,
    OAUTH: OAUTH,
    BUILTIN_OAUTH_CLIENT_IDS: BUILTIN_OAUTH_CLIENT_IDS,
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
      cfg.oauthClientIds = Object.assign({ gdrive: '', onedrive: '' }, cfg.oauthClientIds && typeof cfg.oauthClientIds === 'object' ? cfg.oauthClientIds : {});
      cfg.oauthClientSecrets = Object.assign({ gdrive: '', onedrive: '' }, cfg.oauthClientSecrets && typeof cfg.oauthClientSecrets === 'object' ? cfg.oauthClientSecrets : {});
      this.cfg = cfg;
      return cfg;
    },
    _loadOAuth() {
      let o = null;
      try { o = JSON.parse(localStorage.getItem(LS_OAUTH) || 'null'); } catch (e) { o = null; }
      if (!o || typeof o !== 'object') o = {};
      return o;
    },
    _saveOAuth(o) {
      try { localStorage.setItem(LS_OAUTH, JSON.stringify(o || {})); } catch (e) { /* 忽略存储异常 */ }
    },
    _builtInClientId(providerId) {
      return trimStr(BUILTIN_OAUTH_CLIENT_IDS[providerId]);
    },
    _clientIdOf(providerId, cfg) {
      const c = cfg || this.cfg || this._loadCfg();
      const ids = (c && c.oauthClientIds) || {};
      const picked = trimStr(ids[providerId]);
      if (picked) return picked;
      const t = this._loadOAuth()[providerId];
      if (t && trimStr(t.clientId)) return trimStr(t.clientId);
      const built = (typeof window !== 'undefined' && window.IR_CLOUD_CLIENT_IDS) || {};
      return trimStr(built[providerId]) || this._builtInClientId(providerId);
    },
    _clientSecretOf(providerId, cfg) {
      const c = cfg || this.cfg || this._loadCfg();
      const sec = (c && c.oauthClientSecrets) || {};
      const picked = trimStr(sec[providerId]);
      if (picked) return picked;
      const t = this._loadOAuth()[providerId];
      if (t && trimStr(t.clientSecret)) return trimStr(t.clientSecret);
      const built = (typeof window !== 'undefined' && window.IR_CLOUD_CLIENT_SECRETS) || {};
      return trimStr(built[providerId]);
    },
    oauthRedirectUri(providerId) {
      if (typeof location === 'undefined' || !/^https?:$/i.test(location.protocol || '')) return '';
      const dir = location.pathname.replace(/[^/]*$/, '');
      let origin = location.origin;
      /* Microsoft 门户不允许在 UI 里登记 http://127.0.0.1 的 loopback 回调（需改 Manifest），
         但允许 http://localhost:<port>/...；本地服务绑定 127.0.0.1，localhost 会解析到本机。
         OneDrive 统一用 localhost 回调，Google 桌面客户端继续用 127.0.0.1。 */
      if (providerId === 'onedrive' && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(origin)) {
        origin = origin.replace(/^http:\/\/(?:127\.0\.0\.1|localhost)/i, 'http://localhost');
      }
      return origin + dir + 'oauth-callback.html';
    },
    /* 将云同步配置与 OAuth 凭据打包进「全量备份」（仅本机用户主动导出时） */
    exportData() {
      const cfg = clone(this.cfg || this._loadCfg());
      const oauth = {};
      const src = this._loadOAuth();
      Object.keys(src).forEach(k => {
        const t = src[k];
        if (t && (t.accessToken || t.refreshToken)) oauth[k] = clone(t);
      });
      return { cfg: cfg, oauth: oauth };
    },
    importData(data) {
      if (!data || typeof data !== 'object') return false;
      if (data.cfg && typeof data.cfg === 'object') {
        const cfg = Object.assign({}, DEFAULT_CFG, data.cfg);
        cfg.provider = providerOf(cfg.provider).id;
        cfg.dir = trimStr(cfg.dir).replace(/^\/+|\/+$/g, '') || 'InkLadder';
        cfg.url = trimStr(cfg.url);
        cfg.user = trimStr(cfg.user);
        cfg.pass = String(cfg.pass == null ? '' : cfg.pass);
        cfg.oauthClientIds = Object.assign({ gdrive: '', onedrive: '' }, cfg.oauthClientIds && typeof cfg.oauthClientIds === 'object' ? cfg.oauthClientIds : {});
        cfg.oauthClientSecrets = Object.assign({ gdrive: '', onedrive: '' }, cfg.oauthClientSecrets && typeof cfg.oauthClientSecrets === 'object' ? cfg.oauthClientSecrets : {});
        try { localStorage.setItem(LS_CFG, JSON.stringify(cfg)); } catch (e) { /* 忽略 */ }
        this.cfg = null;
      }
      if (data.oauth && typeof data.oauth === 'object') {
        const cur = this._loadOAuth();
        Object.keys(data.oauth).forEach(k => { if (data.oauth[k] && typeof data.oauth[k] === 'object') cur[k] = clone(data.oauth[k]); });
        this._saveOAuth(cur);
      }
      this.state = null;
      this._gdFiles = null;
      this._proxyChecked = undefined;
      return true;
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
      const p = providerOf(c.provider);
      if (p.kind === 'oauth') {
        const t = this._loadOAuth()[p.id] || {};
        return p.id + '|' + (trimStr(t.account) || trimStr(t.clientId) || 'bound') + '|' + (trimStr(t.email) || '');
      }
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
      const p = providerOf(c.provider);
      if (p.kind === 'oauth') {
        const t = this._loadOAuth()[p.id];
        return !!(t && (t.accessToken || t.refreshToken) && this._clientIdOf(p.id, c));
      }
      if (!/^https?:\/\//i.test(trimStr(c.url))) return false;
      if (p.id === 'custom') return true;
      return !!(trimStr(c.user) && trimStr(c.pass));
    },
    _validateCfg(cfg) {
      const c = cfg || this.cfg || this._loadCfg();
      const p = providerOf(c.provider);
      if (p.kind === 'oauth') {
        if (!this._clientIdOf(p.id, c)) throw this._err('CFG', p.name + ' 首次使用需要填写 OAuth Client ID（展开卡片里的「Client ID / Secret 设置」）');
        const t = this._loadOAuth()[p.id];
        if (!t || !(t.accessToken || t.refreshToken)) throw this._err('CFG', '请先点击「网页登录并绑定」完成 ' + p.name + ' 授权');
        return;
      }
      if (!/^https?:\/\//i.test(trimStr(c.url))) throw this._err('CFG', '服务器地址要以 http:// 或 https:// 开头');
      if (p.id !== 'custom') {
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
      cfg.oauthClientIds = Object.assign({ gdrive: '', onedrive: '' }, this.cfg.oauthClientIds || {}, (next && next.oauthClientIds) || {});
      cfg.oauthClientSecrets = Object.assign({ gdrive: '', onedrive: '' }, this.cfg.oauthClientSecrets || {}, (next && next.oauthClientSecrets) || {});
      this.cfg = cfg;
      this._saveCfg();
      const nextKey = this._remoteKey(cfg);
      if (nextKey !== prevKey) {
        this.state = null;
        this._gdFiles = null;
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
    async _rawRequest(method, url, body, opts) {
      opts = opts || {};
      const headers = Object.assign({ 'Accept': 'application/json, */*' }, opts.headers || {});
      if (body != null && !headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = opts.contentType || 'application/json; charset=utf-8';
      }
      const init = { method: method, headers: headers, cache: 'no-store' };
      if (body != null) init.body = body;
      let target = url;
      if (!opts.direct && await this._proxyAvailable()) {
        const px = IR.settings && IR.settings.data && IR.settings.data.api && IR.settings.data.api.proxy;
        if (px && px.on && px.url) headers['x-ink-proxy'] = String(px.url).trim();
        target = '__proxy?url=' + encodeURIComponent(url);
      }
      let timer = null;
      if (typeof AbortController !== 'undefined') {
        const ctrl = new AbortController();
        init.signal = ctrl.signal;
        timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, opts.timeout || 60000);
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
    async _request(method, url, body) {
      const cfg = this.cfg || this._loadCfg();
      const u = trimStr(cfg.user), pw = String(cfg.pass || '');
      const headers = { 'Accept': 'application/json, */*' };
      if (u || pw) headers['Authorization'] = 'Basic ' + this._b64(u + ':' + pw);
      if (body != null) headers['Content-Type'] = 'application/json; charset=utf-8';
      return this._rawRequest(method, url, body, { headers: headers });
    },
    _statusError(res, what) {
      const s = res && res.status;
      const p = providerOf((this.cfg && this.cfg.provider) || 'nutstore');
      if (s === 401 || s === 403) {
        if (p.kind === 'oauth') return this._err('AUTH', p.name + ' 登录已失效或未授权，请重新点击「网页登录并绑定」', s);
        return this._err('AUTH', '账号或应用密码不对（坚果云请使用「第三方应用密码」，不是登录密码）', s);
      }
      if (s === 404) return this._err('NOTFOUND', (what || '云端文件') + '不存在（HTTP 404），请检查服务器地址 / 远程目录', s);
      if (s === 409) return this._err('NODIR', '远程目录不存在：请先在网盘里新建对应文件夹，或点「测试连接」自动创建', s);
      if (s === 413 || s === 507) return this._err('QUOTA', '网盘空间或流量不足（免费版有上传 / 下载流量限制）', s);
      if (s === 423) return this._err('LOCKED', '云端文件被锁定，请稍后再试', s);
      return this._err('HTTP', (what || '请求') + '失败（HTTP ' + (s || '?') + '）', s);
    },
    _friendlyError(e) {
      const msg = (e && e.message) ? e.message : String(e || '未知错误');
      if (e && e.code === 'NETWORK' && typeof document !== 'undefined' && location && location.protocol === 'file:') {
        return '浏览器禁止跨域访问网盘：请用桌面版，或网页版 start-server.bat（本地服务）打开后再同步';
      }
      return msg;
    },
    _urlFor(name) {
      const base = this._remoteBase();
      return name == null ? base : base + '/' + encodeURIComponent(name);
    },

    /* ================= OAuth 2.0 + PKCE（Google Drive / OneDrive） ================= */
    async _pkcePair() {
      const c = (typeof crypto !== 'undefined' && crypto) || (typeof window !== 'undefined' && window.crypto);
      if (!c || !c.subtle || typeof c.subtle.digest !== 'function' || typeof TextEncoder === 'undefined') {
        throw this._err('CRYPTO', '当前环境不支持 OAuth 安全校验（请用桌面版、网页版 start-server 或 http://127.0.0.1 打开）');
      }
      const verifier = b64url(randBytes(48));
      const digest = await c.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      return { verifier: verifier, challenge: b64url(new Uint8Array(digest)) };
    },
    _buildAuthUrl(providerId, clientId, redirectUri, state, challenge) {
      const o = OAUTH[providerId];
      if (!o) throw this._err('CFG', '不支持的 OAuth 服务商：' + providerId);
      const params = new URLSearchParams();
      params.set('client_id', clientId);
      params.set('redirect_uri', redirectUri);
      params.set('response_type', 'code');
      params.set('scope', o.scope);
      params.set('state', state);
      params.set('code_challenge', challenge);
      params.set('code_challenge_method', 'S256');
      Object.keys(o.extraAuth || {}).forEach(k => params.set(k, o.extraAuth[k]));
      return o.authUrl + '?' + params.toString();
    },
    _openAuthUrl(url) {
      try {
        if (IR.shell && typeof IR.shell.openExternal === 'function') {
          IR.shell.openExternal(url);
          return true;
        }
      } catch (e) { /* fallback */ }
      try {
        if (typeof window !== 'undefined' && typeof window.open === 'function') {
          window.open(url, '_blank', 'noopener,noreferrer');
          return true;
        }
      } catch (e) { /* ignore */ }
      return false;
    },
    /* 发起授权：记录 PKCE 与 state，返回授权网页地址（不自动打开，方便测试与 UI 统一调用） */
    async startOAuth(providerId) {
      const o = OAUTH[providerId];
      if (!o) throw this._err('CFG', '该服务商不支持网页登录');
      const clientId = this._clientIdOf(providerId);
      if (!clientId) throw this._err('CFG', o.name + ' 首次使用需要先在「Client ID 设置」里填写 OAuth Client ID');
      const redirectUri = this.oauthRedirectUri(providerId);
      if (!redirectUri) throw this._err('CFG', '请通过本地服务（http://127.0.0.1）打开本软件后再进行网页登录');
      const pair = await this._pkcePair();
      const state = b64url(randBytes(18));
      const pending = { provider: providerId, state: state, verifier: pair.verifier, redirectUri: redirectUri, clientId: clientId, at: Date.now() };
      try { localStorage.setItem(LS_PENDING, JSON.stringify(pending)); } catch (e) { /* ignore */ }
      const url = this._buildAuthUrl(providerId, clientId, redirectUri, state, pair.challenge);
      return { url: url, state: state, redirectUri: redirectUri, provider: providerId, verifier: pair.verifier, clientId: clientId };
    },
    /* 轮询本地服务 /__oauth，等待系统浏览器完成回调 */
    async waitOAuthResult(state, timeoutMs) {
      const deadline = Date.now() + (timeoutMs || 180000);
      while (Date.now() < deadline) {
        let j = null;
        try {
          const r = await fetch('__oauth?state=' + encodeURIComponent(state), { cache: 'no-store' });
          if (r && r.ok) j = await r.json();
        } catch (e) { j = null; }
        if (j && j.state === state && (j.code || j.error)) return j;
        await new Promise(resolve => setTimeout(resolve, 1200));
      }
      throw this._err('OAUTH_TIMEOUT', '等待网页授权超时，请重新点击「网页登录并绑定」');
    },
    async _exchangeOAuthCode(providerId, code, verifier, redirectUri, clientId, clientSecret) {
      const o = OAUTH[providerId];
      const body = new URLSearchParams();
      body.set('grant_type', 'authorization_code');
      body.set('code', code);
      body.set('client_id', clientId);
      if (clientSecret) body.set('client_secret', clientSecret);
      body.set('redirect_uri', redirectUri);
      body.set('code_verifier', verifier);
      const res = await this._rawRequest('POST', o.tokenUrl, body.toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' } });
      let j = null;
      try { j = JSON.parse(res.text || '{}'); } catch (e) { j = null; }
      if (res.status < 200 || res.status >= 300 || !j || !j.access_token) {
        let detail = (j && (j.error_description || j.error)) || ('HTTP ' + res.status);
        if (providerId === 'gdrive') {
          if (/client_secret/i.test(detail)) detail += '（该 Google 客户端要求 Client Secret：请在「高级设置」填写，或改用「桌面应用」类型客户端）';
          else if (/redirect_uri_mismatch/i.test(detail)) detail += '（回调地址未登记：桌面应用类型可直接用本地回调；Web 类型需把卡片里的回调地址加入授权重定向 URI）';
        } else if (providerId === 'onedrive') {
          if (/AADSTS7000218|client_secret/i.test(detail)) detail += '（该 Azure 应用可能注册成了 Web 类型：请在「身份验证」添加「单页应用程序（SPA）」平台并登记回调地址，或在「高级设置」填写客户端机密）';
          else if (/AADSTS50011|redirect_uri/i.test(detail)) detail += '（回调地址未在 Azure 应用「身份验证 → 重定向 URI」登记）';
        }
        throw this._err('OAUTH', o.name + ' 授权失败：' + detail, res.status);
      }
      const tok = {
        accessToken: j.access_token,
        refreshToken: j.refresh_token || '',
        expiresAt: Date.now() + (num(j.expires_in) || 3600) * 1000,
        scope: j.scope || o.scope,
        tokenType: j.token_type || 'Bearer',
        clientId: clientId,
        clientSecret: clientSecret || '',
        at: Date.now()
      };
      /* 尝试读取账号信息，仅用于界面显示 / 区分远端，失败不影响授权 */
      try {
        if (providerId === 'gdrive') {
          const r = await this._rawRequest('GET', 'https://www.googleapis.com/oauth2/v3/userinfo', null, { headers: { 'Authorization': 'Bearer ' + tok.accessToken } });
          if (r.status >= 200 && r.status < 300) {
            const u = JSON.parse(r.text || '{}');
            tok.email = trimStr(u.email);
            tok.account = trimStr(u.sub) || tok.email;
          }
        } else if (providerId === 'onedrive') {
          const r = await this._rawRequest('GET', 'https://graph.microsoft.com/v1.0/me?$select=displayName,userPrincipalName', null, { headers: { 'Authorization': 'Bearer ' + tok.accessToken } });
          if (r.status >= 200 && r.status < 300) {
            const u = JSON.parse(r.text || '{}');
            tok.email = trimStr(u.userPrincipalName);
            tok.account = trimStr(u.id) || tok.email;
            tok.displayName = trimStr(u.displayName);
          }
        }
      } catch (e) { /* 忽略账号信息失败 */ }
      return tok;
    },
    /* 完整网页登录：打开系统浏览器 → 等待回调 → 换取 token 并绑定当前服务商 */
    async bindOAuth(providerId, opts) {
      opts = opts || {};
      if (this._oauthBusy) throw this._err('BUSY', '正在等待网页授权，请先在浏览器里完成登录');
      this._oauthBusy = true;
      try {
        const started = await this.startOAuth(providerId);
        if (!opts.silentOpen && !this._openAuthUrl(started.url)) {
          throw this._err('OPEN', '无法自动打开浏览器，请手动复制授权链接打开：' + started.url);
        }
        if (opts.autoResult) {
          /* 测试 / 回调页直连时可直接注入结果 */
          return await this._finishOAuth(providerId, started, opts.autoResult);
        }
        const result = await this.waitOAuthResult(started.state);
        return await this._finishOAuth(providerId, started, result);
      } finally {
        this._oauthBusy = false;
      }
    },
    async _finishOAuth(providerId, started, result) {
      try { localStorage.removeItem(LS_PENDING); } catch (e) { /* ignore */ }
      if (!result || result.error) {
        const o = OAUTH[providerId];
        throw this._err('OAUTH', (o ? o.name : '') + ' 授权未完成：' + ((result && (result.error_description || result.error)) || '用户取消或回调缺少 code'));
      }
      const tok = await this._exchangeOAuthCode(providerId, result.code, started.verifier, started.redirectUri, started.clientId || this._clientIdOf(providerId), this._clientSecretOf(providerId));
      const all = this._loadOAuth();
      all[providerId] = tok;
      this._saveOAuth(all);
      this._gdFiles = null;
      const next = Object.assign({}, this.cfg || this._loadCfg(), { provider: providerId });
      this.saveCfg(next, { noAuto: true, noUi: true });
      try { if (IR.toast) IR.toast(OAUTH[providerId].name + ' 已绑定' + (tok.email ? '：' + tok.email : ''), 'ok'); } catch (e) {}
      this.refreshUI();
      return tok;
    },
    disconnectOAuth(providerId) {
      const all = this._loadOAuth();
      if (all[providerId]) { delete all[providerId]; this._saveOAuth(all); }
      try { localStorage.removeItem(LS_PENDING); } catch (e) { /* ignore */ }
      const c = this.cfg || this._loadCfg();
      if (c.provider === providerId) {
        this.state = null;
        this._alignRemoteState(c, { preserveLocal: true });
      }
      this._gdFiles = null;
      this.refreshUI();
      return true;
    },
    async _oauthToken(providerId, force) {
      const o = OAUTH[providerId];
      const all = this._loadOAuth();
      const t = all[providerId];
      if (!t || (!t.accessToken && !t.refreshToken)) throw this._err('CFG', '请先点击「网页登录并绑定」完成 ' + (o ? o.name : '云盘') + ' 授权');
      if (!force && t.accessToken && num(t.expiresAt) > Date.now() + 30000) return t.accessToken;
      if (!t.refreshToken) throw this._err('AUTH', o.name + ' 登录已过期，请重新点击「网页登录并绑定」');
      const clientId = trimStr(t.clientId) || this._clientIdOf(providerId);
      if (!clientId) throw this._err('CFG', '缺少 OAuth Client ID，请重新填写后再登录');
      const body = new URLSearchParams();
      body.set('grant_type', 'refresh_token');
      body.set('refresh_token', t.refreshToken);
      body.set('client_id', clientId);
      const clientSecret = trimStr(t.clientSecret) || this._clientSecretOf(providerId);
      if (clientSecret) body.set('client_secret', clientSecret);
      const res = await this._rawRequest('POST', o.tokenUrl, body.toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' } });
      let j = null;
      try { j = JSON.parse(res.text || '{}'); } catch (e) { j = null; }
      if (res.status < 200 || res.status >= 300 || !j || !j.access_token) {
        const detail = (j && (j.error_description || j.error)) || ('HTTP ' + res.status);
        throw this._err('AUTH', o.name + ' 登录已过期，请重新点击「网页登录并绑定」（' + detail + '）', res.status);
      }
      t.accessToken = j.access_token;
      if (j.refresh_token) t.refreshToken = j.refresh_token;
      t.expiresAt = Date.now() + (num(j.expires_in) || 3600) * 1000;
      t.clientId = clientId;
      if (clientSecret) t.clientSecret = clientSecret;
      all[providerId] = t;
      this._saveOAuth(all);
      return t.accessToken;
    },
    async _oauthApi(providerId, method, url, body, opts) {
      opts = opts || {};
      const headers = Object.assign({ 'Accept': 'application/json, */*' }, opts.headers || {});
      if (body != null && !headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = opts.contentType || 'application/json; charset=utf-8';
      }
      let token = await this._oauthToken(providerId, false);
      headers['Authorization'] = 'Bearer ' + token;
      let res = await this._rawRequest(method, url, body, { headers: headers, timeout: opts.timeout || 60000 });
      if (res.status === 401) {
        token = await this._oauthToken(providerId, true);
        headers['Authorization'] = 'Bearer ' + token;
        res = await this._rawRequest(method, url, body, { headers: headers, timeout: opts.timeout || 60000 });
      }
      return res;
    },

    /* ================= Google Drive 驱动（appDataFolder） ================= */
    async _gdList(force) {
      if (this._gdFiles && !force) return this._gdFiles;
      const map = new Map();
      let pageToken = '';
      for (let page = 0; page < 20; page++) {
        let url = 'https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&pageSize=1000&fields=' + encodeURIComponent('nextPageToken,files(id,name,createdTime)');
        if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);
        const res = await this._oauthApi('gdrive', 'GET', url, null);
        if (res.status < 200 || res.status >= 300) throw this._statusError(res, '读取 Google Drive 文件列表');
        let j = null;
        try { j = JSON.parse(res.text || '{}'); } catch (e) { throw this._err('BADJSON', 'Google Drive 返回了无法解析的数据'); }
        (j.files || []).forEach(f => {
          if (!f || !f.id || !f.name) return;
          const prev = map.get(f.name);
          /* 同名文件（上传新版本后旧文件删除失败时可能残留）优先保留创建时间最新的那份 */
          if (!prev || String(f.createdTime || '') > String(prev.createdTime || '')) map.set(f.name, { id: f.id, createdTime: f.createdTime || '' });
        });
        pageToken = j.nextPageToken || '';
        if (!pageToken) break;
      }
      this._gdFiles = map;
      return map;
    },
    async _gdId(name, refresh) {
      let map = await this._gdList(!!refresh);
      let hit = map.get(name);
      if (!hit && !refresh) hit = (await this._gdList(true)).get(name);
      return (hit && hit.id) || '';
    },
    async _gd(method, name, body) {
      if (method === 'MKCOL') return { status: 201, text: '' };
      const payload = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
      if (method === 'GET') {
        const id = await this._gdId(name, false);
        if (!id) return { status: 404, text: '' };
        const res = await this._oauthApi('gdrive', 'GET', 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media', null);
        if (res.status === 404) { const m = await this._gdList(); m.delete(name); return { status: 404, text: '' }; }
        return { status: res.status, text: res.text };
      }
      if (method === 'PUT') {
        const oldId = await this._gdId(name, false);
        const boundary = 'inkladder_' + b64url(randBytes(12));
        const meta = JSON.stringify({ name: name, parents: ['appDataFolder'] });
        const multipart = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
          '\r\n--' + boundary + '\r\nContent-Type: application/json; charset=utf-8\r\n\r\n' + (payload == null ? '' : payload) + '\r\n--' + boundary + '--';
        /* 不依赖 PATCH（Android HttpURLConnection 原生不支持且部分代理不放行）：始终 multipart 新建，再删旧文件 */
        const res = await this._oauthApi('gdrive', 'POST', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=' + encodeURIComponent('id,name'), multipart, { contentType: 'multipart/related; boundary=' + boundary });
        if (res.status < 200 || res.status >= 300) return { status: res.status, text: res.text };
        let newId = '';
        try {
          const j = JSON.parse(res.text || '{}');
          newId = (j && j.id) || '';
          if (newId) { const m = await this._gdList(); m.set(name, { id: newId, createdTime: new Date().toISOString() }); }
        } catch (e) { this._gdFiles = null; }
        if (oldId && newId && oldId !== newId) {
          try { await this._oauthApi('gdrive', 'DELETE', 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(oldId), null); } catch (e) { /* 旧文件删不掉也不影响：列表按 createdTime 取最新 */ }
        }
        return { status: 200, text: res.text };
      }
      if (method === 'DELETE') {
        const id = await this._gdId(name, true);
        if (!id) return { status: 404, text: '' };
        const res = await this._oauthApi('gdrive', 'DELETE', 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id), null);
        if (res.status === 200 || res.status === 204 || res.status === 404) { const m = await this._gdList(); m.delete(name); }
        return { status: res.status === 204 ? 204 : res.status, text: res.text };
      }
      return { status: 405, text: '' };
    },

    /* ================= Microsoft OneDrive 驱动（Graph approot 应用专属目录） ================= */
    _odUrl(name, content) {
      const base = 'https://graph.microsoft.com/v1.0/me/drive/special/approot';
      if (name == null) return base;
      const seg = encodeURIComponent(name).replace(/%2F/gi, '/');
      return base + ':/' + seg + (content ? ':/content' : '');
    },
    async _od(method, name, body) {
      if (method === 'MKCOL') return { status: 201, text: '' };
      const payload = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
      if (method === 'GET') {
        const res = await this._oauthApi('onedrive', 'GET', this._odUrl(name, true), null);
        if (res.status === 404) return { status: 404, text: '' };
        return { status: res.status, text: res.text };
      }
      if (method === 'PUT') {
        const res = await this._oauthApi('onedrive', 'PUT', this._odUrl(name, true), payload == null ? '' : payload, { contentType: 'application/json; charset=utf-8' });
        return { status: res.status, text: res.text };
      }
      if (method === 'DELETE') {
        const res = await this._oauthApi('onedrive', 'DELETE', this._odUrl(name, false), null);
        return { status: res.status, text: res.text };
      }
      return { status: 405, text: '' };
    },

    async _dav(method, name, body) {
      const p = providerOf((this.cfg || this._loadCfg()).provider);
      const payload = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
      if (p.oauth === 'gdrive') return this._gd(method, name, payload);
      if (p.oauth === 'onedrive') return this._od(method, name, payload);
      return this._request(method, this._urlFor(name), payload);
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
    async _putText(name, text) {
      let res = await this._dav('PUT', name, text);
      if (res.status === 409) {
        try { await this._ensureDir(true); } catch (e) { /* 保留 PUT 的 409，下面重试后仍失败就提示建目录 */ }
        res = await this._dav('PUT', name, text);
      }
      if (res.status === 200 || res.status === 201 || res.status === 204 || (res.status >= 200 && res.status < 300)) return true;
      throw this._statusError(res, '上传 ' + name);
    },
    async _putJson(name, obj) {
      return this._putText(name, JSON.stringify(obj));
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
    _mergeShelf(localShelf, remoteShelf) {
      const a = localShelf && typeof localShelf === 'object' ? localShelf : {};
      const b = remoteShelf && typeof remoteShelf === 'object' ? remoteShelf : {};
      const gmap = new Map();
      const addGroups = list => {
        if (!Array.isArray(list)) return;
        list.forEach(g => {
          if (!g || typeof g !== 'object' || !g.id) return;
          const cur = gmap.get(g.id);
          if (!cur) { gmap.set(g.id, clone(g)); return; }
          const ct = num(cur.updatedAt) || num(cur.createdAt);
          const nt = num(g.updatedAt) || num(g.createdAt);
          gmap.set(g.id, nt > ct ? Object.assign({}, cur, clone(g)) : Object.assign({}, clone(g), cur));
        });
      };
      addGroups(a.groups);
      addGroups(b.groups);
      const tombs = new Map();
      const addTombs = obj => {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
        Object.keys(obj).forEach(id => {
          const at = num(obj[id]);
          if (id && at > (tombs.get(id) || 0)) tombs.set(id, at);
        });
      };
      addTombs(a.groupTombs);
      addTombs(b.groupTombs);
      Array.from(tombs.keys()).forEach(id => {
        const g = gmap.get(id);
        if (!g) return;
        const gt = num(g.updatedAt) || num(g.createdAt);
        if ((tombs.get(id) || 0) >= gt) gmap.delete(id);
        else tombs.delete(id);
      });
      const groups = Array.from(gmap.values()).sort((x, y) =>
        (num(x.createdAt) || 0) - (num(y.createdAt) || 0) || String(x.id).localeCompare(String(y.id)));
      const groupTombs = {};
      Array.from(tombs.keys()).sort().forEach(id => { groupTombs[id] = tombs.get(id); });
      return { groups, groupTombs };
    },
    _isBlankCfg(v) {
      if (v == null) return true;
      if (typeof v === 'string') return v.trim() === '';
      if (Array.isArray(v)) return v.length === 0;
      if (typeof v === 'object') return Object.keys(v).length === 0;
      return false;
    },
    /* 翻译接口配置按 provider + 字段合并：优先侧的非空值优先，优先侧为空时用另一侧补齐，避免手机空配置把 PC 的接口覆盖掉 */
    _mergeApi(localApi, remoteApi, preferLocal) {
      const la = localApi && typeof localApi === 'object' ? localApi : {};
      const ra = remoteApi && typeof remoteApi === 'object' ? remoteApi : {};
      const out = {};
      const keys = new Set(Object.keys(la).concat(Object.keys(ra)));
      keys.forEach(k => {
        const lv = la[k], rv = ra[k];
        const lObj = lv && typeof lv === 'object' && !Array.isArray(lv);
        const rObj = rv && typeof rv === 'object' && !Array.isArray(rv);
        if (lObj && rObj) {
          const merged = {};
          const fields = new Set(Object.keys(lv).concat(Object.keys(rv)));
          fields.forEach(f => {
            const first = preferLocal ? lv[f] : rv[f];
            const second = preferLocal ? rv[f] : lv[f];
            merged[f] = !this._isBlankCfg(first) ? clone(first) : clone(second);
          });
          out[k] = merged;
        } else {
          const first = preferLocal ? lv : rv;
          const second = preferLocal ? rv : lv;
          if (!this._isBlankCfg(first)) out[k] = clone(first);
          else if (k in la || k in ra) out[k] = clone(second);
        }
      });
      return out;
    },
    /* 大模型配置按 model id 合并：保留两端模型，远端密钥为空时不覆盖本机已有 Key */
    _mergeAi(localAi, remoteAi, preferLocal) {
      const la = localAi && typeof localAi === 'object' ? localAi : {};
      const ra = remoteAi && typeof remoteAi === 'object' ? remoteAi : {};
      const out = preferLocal ? Object.assign({}, ra, la) : Object.assign({}, la, ra);
      const prefModels = Array.isArray(preferLocal ? la.models : ra.models) ? (preferLocal ? la.models : ra.models) : [];
      const otherModels = Array.isArray(preferLocal ? ra.models : la.models) ? (preferLocal ? ra.models : la.models) : [];
      const map = new Map();
      const add = (m, isPref) => {
        if (!m || typeof m !== 'object' || !m.id) return;
        const cur = map.get(m.id) || {};
        if (isPref) cur.pref = clone(m); else cur.other = clone(m);
        map.set(m.id, cur);
      };
      prefModels.forEach(m => add(m, true));
      otherModels.forEach(m => add(m, false));
      const models = [];
      map.forEach(({ pref, other }) => {
        if (!pref && !other) return;
        const merged = clone(pref || other) || {};
        if (pref && other) {
          Object.keys(other).forEach(f => {
            if ((!(f in merged) || this._isBlankCfg(merged[f])) && !this._isBlankCfg(other[f])) merged[f] = clone(other[f]);
          });
        }
        models.push(merged);
      });
      const ids = new Set(models.map(m => m.id));
      const prefAi = preferLocal ? la : ra;
      const otherAi = preferLocal ? ra : la;
      let activeId = prefAi.activeId || '';
      if (!ids.has(activeId)) activeId = otherAi.activeId || '';
      if (!ids.has(activeId)) activeId = models[0] ? models[0].id : '';
      out.models = models;
      out.activeId = activeId;
      /* 创作策略自定义/编辑按 id 合并，避免一端新增被另一端覆盖 */
      if (Array.isArray(la.customStrategies) || Array.isArray(ra.customStrategies)) {
        const m = new Map();
        (Array.isArray(preferLocal ? ra.customStrategies : la.customStrategies) ? (preferLocal ? ra.customStrategies : la.customStrategies) : []).forEach(x => { if (x && x.id) m.set(x.id, clone(x)); });
        (Array.isArray(preferLocal ? la.customStrategies : ra.customStrategies) ? (preferLocal ? la.customStrategies : ra.customStrategies) : []).forEach(x => { if (x && x.id) m.set(x.id, clone(x)); });
        out.customStrategies = Array.from(m.values());
      } else {
        delete out.customStrategies;
      }
      if (la.strategyEdits || ra.strategyEdits) {
        const se = {};
        const eOther = (preferLocal ? ra.strategyEdits : la.strategyEdits) || {};
        const ePref = (preferLocal ? la.strategyEdits : ra.strategyEdits) || {};
        Object.keys(eOther).forEach(k => { se[k] = clone(eOther[k]); });
        Object.keys(ePref).forEach(k => { se[k] = clone(ePref[k]); });
        out.strategyEdits = se;
      } else {
        delete out.strategyEdits;
      }
      return out;
    },
    _shelfSig(shelf) {
      const s = shelf && typeof shelf === 'object' ? shelf : {};
      const gs = (Array.isArray(s.groups) ? s.groups : []).filter(g => g && g.id)
        .map(g => [g.id, g.name || '', g.icon || '', num(g.createdAt), num(g.updatedAt)])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
      const ts = Object.keys(s.groupTombs || {}).filter(k => num(s.groupTombs[k]))
        .map(k => [k, num(s.groupTombs[k])]).sort((x, y) => String(x[0]).localeCompare(String(y[0])));
      return JSON.stringify({ g: gs, t: ts });
    },
    _mergeSettings(remote, cfg, preferLocal) {
      const c = cfg || this.cfg || this._loadCfg();
      const local = (IR.settings && IR.settings.data) || {};
      const r = clone(remote || {}) || {};
      const out = preferLocal ? Object.assign({}, r, local) : Object.assign({}, local, r);
      out.storageDir = local.storageDir || '';
      out.tts = preferLocal ? Object.assign({}, r.tts || {}, local.tts || {}) : Object.assign({}, local.tts || {}, r.tts || {});
      out.reader = preferLocal ? Object.assign({}, r.reader || {}, local.reader || {}) : Object.assign({}, local.reader || {}, r.reader || {});
      const lKeys = (local.reader && local.reader.keys) || {};
      const rKeys = (r.reader && r.reader.keys) || {};
      out.reader.keys = preferLocal ? Object.assign({}, rKeys, lKeys) : Object.assign({}, lKeys, rKeys);
      out.shelf = this._mergeShelf(local.shelf, r.shelf);
      out.api = this._mergeApi(local.api, r.api, preferLocal);
      out.ai = this._mergeAi(local.ai, r.ai, preferLocal);
      if (!c.syncKeys) {
        /* 关闭同步密钥：密钥永远保留本机值，远端旧密钥也不覆盖本机 */
        Object.keys(SECRET_FIELDS).forEach(prov => {
          const lv = local.api && local.api[prov], mv = out.api && out.api[prov];
          if (!lv || !mv || typeof lv !== 'object' || typeof mv !== 'object') return;
          SECRET_FIELDS[prov].forEach(f => { mv[f] = lv[f] || ''; });
        });
        const lm = new Map(((local.ai && local.ai.models) || []).map(x => [x.id, x]));
        out.ai.models.forEach(m => {
          const old = lm.get(m.id);
          m.apiKey = old ? (old.apiKey || '') : '';
        });
      }
      const localLog = local.reader && local.reader.readLog;
      const remoteLog = r.reader && r.reader.readLog;
      if (localLog || remoteLog) {
        out.reader = out.reader || {};
        out.reader.readLog = this._mergeReadLog(localLog, remoteLog);
      }
      return out;
    },
    _settingsMergedNeedsPush(merged, remoteSettings, cfg) {
      const c = cfg || this.cfg || this._loadCfg();
      const norm = s => {
        const x = this._sanitizeSettings(s || {}, c.syncKeys) || {};
        const sh = x.shelf || {};
        const hasShelf = (Array.isArray(sh.groups) && sh.groups.length > 0) || (sh.groupTombs && Object.keys(sh.groupTombs).length > 0);
        const pick = {
          api: x.api || {},
          ai: x.ai || {},
          shelf: hasShelf ? sh : {}
        };
        const stable = v => {
          if (Array.isArray(v)) return v.map(stable);
          if (v && typeof v === 'object') {
            const o = {};
            Object.keys(v).sort().forEach(k => { o[k] = stable(v[k]); });
            return o;
          }
          return v;
        };
        return JSON.stringify(stable(pick));
      };
      return norm(merged) !== norm(remoteSettings);
    },
    async _applyRemoteSettings(settings, preferLocal) {
      const merged = this._mergeSettings(settings, this.cfg, preferLocal);
      this._applying = true;
      try {
        IR.settings.data = merged;
        if (typeof IR.settings.save === 'function') IR.settings.save();
      } finally {
        this._applying = false;
      }
      this._refreshSettingsUi();
      return merged;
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
        const merged = await this._applyRemoteSettings(remoteSettings);
        ctx.pulled.settings++;
        /* 若本机配置/分组/日志补全了远端缺失内容，回传云端让其他设备也能拿到 */
        if (this._settingsMergedNeedsPush(merged, remoteSettings)) {
          const pushAt = Math.max(Date.now(), rAt + 1);
          await this._pushSettings(manifest, ctx, pushAt);
          markSynced(pushAt, pushAt);
        } else {
          markSynced(rAt, rAt);
        }
        return;
      }

      /* 两端都改了：普通偏好字段较新者胜；阅读日志、字段级接口/大模型配置、分组始终合并 */
      if (localAt >= rAt) {
        await this._applyRemoteSettings(remoteSettings, true);
        const pushAt = Math.max(localAt, rAt + 1);
        await this._pushSettings(manifest, ctx, pushAt);
        markSynced(pushAt, pushAt);
      } else {
        const localLog = (IR.settings.data.reader && IR.settings.data.reader.readLog) || {};
        const remoteLog = (remoteSettings.reader && remoteSettings.reader.readLog) || {};
        const merged = await this._applyRemoteSettings(remoteSettings);
        ctx.pulled.settings++;
        /* 阅读日志 / 接口配置 / 大模型 / 分组合并后有本机独有内容 → 补传云端 */
        const needPush = this._settingsMergedNeedsPush(merged, remoteSettings) || this._logHasMore(localLog, remoteLog);
        if (needPush) {
          const pushAt = Math.max(Date.now(), rAt + 1);
          await this._pushSettings(manifest, ctx, pushAt);
          markSynced(pushAt, pushAt);
        } else {
          markSynced(rAt, rAt);
        }
      }
    },

    /* ================= 词库同步 ================= */
    /* 兼容 BOM、旧版/第三方包装格式；返回数组或 null */
    _parseVocabPayload(txt) {
      if (typeof txt !== 'string') return null;
      const s = txt.replace(/^\uFEFF/, '').trim();
      if (!s) return null;
      let j;
      try { j = JSON.parse(s); } catch (e) { return null; }
      if (Array.isArray(j)) return j;
      if (j && typeof j === 'object') {
        if (Array.isArray(j.entries)) return j.entries;
        if (Array.isArray(j.vocab)) return j.vocab;
      }
      return null;
    },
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

      /* 读远端词库 + 墓碑（按 manifest 版本按需 GET）
         云端词库损坏 / 只下到一半时不能把整次同步卡死：先重试一次；确认损坏后若本机有词库，
         把坏文件备份到云端再从本机重建，绝不拿坏数据覆盖本机。 */
      let remoteEntries = [];
      let remoteVocabCorrupt = false;
      if (vAt > 0) {
        let res = await this._dav('GET', 'vocab.json');
        if (res.status === 200) {
          let parsed = this._parseVocabPayload(res.text);
          if (!parsed) {
            await new Promise(r => setTimeout(r, 350));
            res = await this._dav('GET', 'vocab.json');
            if (res.status === 200) parsed = this._parseVocabPayload(res.text);
            else if (res.status !== 404) throw this._statusError(res, '读取云端词库');
          }
          if (res.status === 200) {
            if (parsed) {
              remoteEntries = parsed;
            } else if (localEntries.length > 0) {
              let backed = '';
              try {
                const backupName = 'vocab.corrupt-backup.json';
                await this._putText(backupName, typeof res.text === 'string' ? res.text : '');
                backed = backupName;
              } catch (e) { /* 备份失败不阻止用本机词库修复云端 */ }
              remoteVocabCorrupt = true;
              remoteEntries = [];
              ctx.warnings.push('云端词库文件损坏，已用本机词库重新生成' + (backed ? '（原文件备份为 ' + backed + '）' : ''));
            } else {
              throw this._err('BADJSON', '云端 vocab.json 不是有效的词库数组，且本机词库为空无法自动修复，已停止同步以保护数据');
            }
          }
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
      if (remoteVocabDiff || remoteVocabCorrupt) {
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
        pulled: { settings: 0, vocab: 0, books: 0, meta: 0, deleted: 0 },
        warnings: []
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
        warnings: (ctx.warnings || []).slice(),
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
          if (r.summary.warnings && r.summary.warnings.length && trigger !== 'manual' && IR.toast) {
            IR.toast('云同步：' + r.summary.warnings[0], 'ok');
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
      this._mountEl = mountEl;
      const sec = mountEl.querySelector ? mountEl.querySelector('.settings-section[data-sec="storage"]') : null;
      if (!sec) return;
      const old = sec.querySelector('[data-cloud-card]');
      if (old) old.remove();
      const card = document.createElement('div');
      card.className = 'cloud-card';
      card.setAttribute('data-cloud-card', '');
      card.innerHTML = this._cardHtml();
      /* 云同步放最上面：紧跟分区标题，存档目录 / 备份按钮都在它下面 */
      const h3 = sec.querySelector('h3');
      if (h3 && h3.nextSibling) sec.insertBefore(card, h3.nextSibling);
      else if (h3) sec.appendChild(card);
      else sec.insertBefore(card, sec.firstChild);
      this._uiRoot = card;
      this._bindUi(card);
      this.refreshUI();
    },
    _cardHtml() {
      const c = this.cfg || this._loadCfg();
      const p = providerOf(c.provider);
      const isOauth = p.kind === 'oauth';
      const esc = v => (IR.esc ? IR.esc(v == null ? '' : v) : String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'));
      const optsFor = (ids) => ids.map(id => PROVIDERS.find(x => x.id === id)).filter(Boolean).map(x =>
        `<option value="${x.id}"${x.id === p.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
      const opt = `<optgroup label="OAuth 一键网页登录">${optsFor(['gdrive', 'onedrive'])}</optgroup>` +
        `<optgroup label="国内 WebDAV 网盘">${optsFor(['nutstore', 'pan123', 'tianyi'])}</optgroup>` +
        `<optgroup label="海外 WebDAV 网盘">${optsFor(['infinicloud', 'koofr'])}</optgroup>` +
        `<optgroup label="其他">${optsFor(['custom'])}</optgroup>`;
      const oauthCfg = OAUTH[p.oauth] || {};
      const builtInId = isOauth ? this._builtInClientId(p.id) : '';
      const savedCid = isOauth ? trimStr((c.oauthClientIds || {})[p.id]) : '';
      const tokOAuth = isOauth ? (this._loadOAuth()[p.id] || {}) : {};
      const tokCid = trimStr(tokOAuth.clientId);
      const clientId = isOauth ? (savedCid || (builtInId && tokCid === builtInId ? '' : tokCid) || '') : '';
      const clientSecret = isOauth ? (trimStr((c.oauthClientSecrets || {})[p.id]) || trimStr(tokOAuth.clientSecret) || '') : '';
      const redirect = this.oauthRedirectUri(p.id) || 'http://127.0.0.1:17890/oauth-callback.html';
      const isGoogle = p.id === 'gdrive';
      const builtInLabel = isGoogle ? 'Google 登录客户端「ink」' : 'Microsoft 登录客户端';
      const consoleLabel = isGoogle ? '打开 Google Cloud 控制台 ↗' : '打开 Azure 应用注册入口 ↗';
      const secretTitle = isGoogle ? 'Client Secret（内置桌面应用无需填写）' : 'Client Secret（内置公共客户端无需填写）';
      const secretPlaceholder = isGoogle ? '仅自定义客户端 / Web 类型需要' : '仅自定义 Web 类型 / 机密客户端需要';
      const builtInTip = isGoogle
        ? '若 Google 提示「应用未经验证 / 被阻止」：在 Google Cloud「OAuth 同意屏幕」把登录账号加为测试用户，或发布应用。'
        : '如需使用自己的 Azure 应用：在「身份验证」里添加「单页应用程序（SPA）」平台并登记回调地址，数据保存在应用专属目录 special/approot。';
      const clientBox = builtInId ? `
            <details class="cloud-client" data-cloud-client-box>
              <summary>高级设置（自定义 Client ID / Secret，可选）</summary>
              <div class="cloud-client-body">
                <p class="cloud-client-note">已内置 ${builtInLabel}，直接点上方「网页登录并绑定」即可，无需填写 Client ID / Secret。<a href="${esc(oauthCfg.consoleUrl || '#')}" target="_blank" rel="noopener">${consoleLabel}</a></p>
                <label class="cloud-client-field"><span>自定义 Client ID（留空用内置）</span>
                  <input class="input" data-cloud-client value="${esc(clientId)}" placeholder="留空即可使用内置 Client ID" spellcheck="false" autocomplete="off">
                </label>
                <label class="cloud-client-field"><span>${secretTitle}</span>
                  <input class="input" type="password" data-cloud-client-secret value="${esc(clientSecret)}" placeholder="${secretPlaceholder}" spellcheck="false" autocomplete="off">
                </label>
                <p class="cloud-client-note">${builtInTip} 回调地址：<code data-cloud-redirect>${esc(redirect)}</code></p>
              </div>
            </details>` : `
            <details class="cloud-client" data-cloud-client-box>
              <summary>Client ID / Secret 设置（首次使用需填一次）</summary>
              <div class="cloud-client-body">
                <label class="cloud-client-field"><span>OAuth Client ID</span>
                  <input class="input" data-cloud-client value="${esc(clientId)}" placeholder="粘贴 ${esc(oauthCfg.name || p.name)} 的 Client ID" spellcheck="false" autocomplete="off">
                </label>
                <label class="cloud-client-field"><span>OAuth Client Secret${p.id === 'gdrive' ? '（桌面应用可留空，Web 类型必填）' : '（单页应用可留空）'}</span>
                  <input class="input" type="password" data-cloud-client-secret value="${esc(clientSecret)}" placeholder="${p.id === 'gdrive' ? '桌面应用可留空；自定义 Web 类型才需要' : 'OneDrive 单页应用无需填写，可留空'}" spellcheck="false" autocomplete="off">
                </label>
                <p class="cloud-client-note">${esc(oauthCfg.guide || '')} <a href="${esc(oauthCfg.consoleUrl || p.site || '#')}" target="_blank" rel="noopener">打开开发者控制台 ↗</a><br>
                回调地址：<code data-cloud-redirect>${esc(redirect)}</code>（已随软件本地服务内置）</p>
              </div>
            </details>`;
      const fields = isOauth ? `
          <div class="cloud-oauth" data-cloud-oauth>
            <div class="cloud-oauth-row">
              <span class="cloud-oauth-state" data-cloud-oauth-state>未绑定</span>
              <button type="button" class="btn btn-sm btn-primary" data-cloud-login>网页登录并绑定</button>
              <button type="button" class="btn btn-sm" data-cloud-logout hidden>断开绑定</button>
            </div>
            ${clientBox}
          </div>` : `
          <label class="cloud-field cloud-f-url"><span>服务器地址</span><input class="input" data-cloud-url value="${esc(c.url)}" placeholder="${esc(p.urlPlaceholder)}" spellcheck="false"></label>
          <label class="cloud-field cloud-f-dir"><span>远程目录</span><input class="input" data-cloud-dir value="${esc(c.dir)}" placeholder="InkLadder" spellcheck="false"></label>
          <label class="cloud-field cloud-f-user"><span>账号</span><input class="input" data-cloud-user value="${esc(c.user)}" placeholder="${esc(p.userPlaceholder)}" autocomplete="username" spellcheck="false"></label>
          <label class="cloud-field cloud-f-pass"><span>应用密码</span><input class="input" type="password" data-cloud-pass value="${esc(c.pass)}" placeholder="${esc(p.passPlaceholder)}" autocomplete="current-password"></label>`;
      return `
        <div class="cloud-head">
          <span class="cloud-badge" data-cloud-badge>未配置</span>
          <a class="cloud-title" data-cloud-title href="${esc(p.site || '#')}" target="_blank" rel="noopener" title="打开 ${esc(p.name)} 网页">☁ 云同步 · ${esc(p.title)} <span class="cloud-ext">↗</span></a>
          <span class="cloud-hint" data-cloud-hint title="${esc(p.hint)}">${esc(p.hint)}</span>
        </div>
        <div class="cloud-grid${isOauth ? ' is-oauth' : ''}">
          <label class="cloud-field cloud-f-provider"><span>服务商</span><select class="input" data-cloud-provider>${opt}</select></label>${fields}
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
    _readUi(card, fieldProviderId) {
      const get = s => card.querySelector(s);
      const cur = this.cfg || this._loadCfg();
      const prov = get('[data-cloud-provider]');
      const p = providerOf(prov && prov.value);
      const fp = providerOf(fieldProviderId || p.id);
      const ids = Object.assign({ gdrive: '', onedrive: '' }, cur.oauthClientIds || {});
      const secrets = Object.assign({ gdrive: '', onedrive: '' }, cur.oauthClientSecrets || {});
      const clientEl = get('[data-cloud-client]');
      if (clientEl && fp.kind === 'oauth') ids[fp.id] = trimStr(clientEl.value);
      const secretEl = get('[data-cloud-client-secret]');
      if (secretEl && fp.kind === 'oauth') secrets[fp.id] = trimStr(secretEl.value);
      const valOf = (sel, fallback) => { const el = get(sel); return el ? String(el.value == null ? '' : el.value) : fallback; };
      return {
        provider: p.id,
        url: trimStr(valOf('[data-cloud-url]', cur.url)),
        dir: trimStr(valOf('[data-cloud-dir]', cur.dir || 'InkLadder')).replace(/^\/+|\/+$/g, '') || 'InkLadder',
        user: trimStr(valOf('[data-cloud-user]', cur.user)),
        pass: valOf('[data-cloud-pass]', cur.pass || ''),
        auto: !!(get('[data-cloud-auto]') && get('[data-cloud-auto]').checked),
        syncKeys: !!(get('[data-cloud-keys]') && get('[data-cloud-keys]').checked),
        oauthClientIds: ids,
        oauthClientSecrets: secrets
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
      /* 切换服务商：整张卡片重绘（OAuth 与 WebDAV 字段不同）；WebDAV 预设地址自动带出 */
      const prov = get('[data-cloud-provider]');
      if (prov) prov.addEventListener('change', () => {
        const p = providerOf(prov.value);
        /* 下拉已切到新服务商，但卡片字段还是旧服务商的：OAuth 自定义 ID/Secret 必须记回旧服务商，避免串到新服务商 */
        const prevId = (this.cfg || this._loadCfg()).provider;
        const next = this._readUi(card, prevId);
        next.provider = p.id;
        if (p.kind === 'webdav') {
          const curUrl = trimStr(next.url);
          if (p.url) next.url = p.url;
          else if (!curUrl || PROVIDERS.some(x => x.kind === 'webdav' && x.url && x.url === curUrl)) next.url = '';
        }
        this.saveCfg(next, { noAuto: true, noUi: true });
        const host = this._mountEl || (card.closest && card.closest('#settingsMount')) || card.parentNode;
        this.mountInto(host);
      });
      ['[data-cloud-url]', '[data-cloud-dir]', '[data-cloud-user]', '[data-cloud-pass]', '[data-cloud-client]', '[data-cloud-client-secret]'].forEach(sel => {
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
      const btnLogin = get('[data-cloud-login]');
      if (btnLogin) btnLogin.addEventListener('click', async () => {
        saveFields({ noAuto: true });
        const p = providerOf(this.cfg.provider);
        if (p.kind !== 'oauth' || !p.oauth) return;
        const clientId = this._clientIdOf(p.id);
        if (!clientId) {
          const box = get('[data-cloud-client-box]');
          if (box) box.open = true;
          const inp = get('[data-cloud-client]');
          if (inp) { try { inp.focus(); } catch (e) {} }
          const redirect = this.oauthRedirectUri(p.id) || 'http://127.0.0.1:17890/oauth-callback.html';
          if (IR.toast) IR.toast('请先点开「Client ID 设置」填写 OAuth Client ID（回调地址 ' + redirect + '）', 'err');
          this.refreshUI();
          return;
        }
        if (btnLogin.disabled) return;
        const oldLabel = btnLogin.textContent;
        btnLogin.disabled = true;
        btnLogin.textContent = '等待网页授权…';
        try {
          await this.bindOAuth(p.id);
        } catch (e) {
          if (IR.toast) IR.toast('绑定失败：' + this._friendlyError(e), 'err');
        } finally {
          btnLogin.disabled = false;
          btnLogin.textContent = oldLabel;
          this.refreshUI();
        }
      });
      const btnLogout = get('[data-cloud-logout]');
      if (btnLogout) btnLogout.addEventListener('click', () => {
        const p = providerOf(this.cfg.provider);
        if (p.kind !== 'oauth') return;
        this.disconnectOAuth(p.id);
        if (IR.toast) IR.toast('已断开 ' + p.name + ' 绑定', 'ok');
      });
      const btnTest = get('[data-cloud-test]');
      if (btnTest) btnTest.addEventListener('click', async () => {
        saveFields({ noAuto: true });
        if (this._busy) return;
        if (btnTest.disabled) return;
        btnTest.disabled = true;
        try { await this.test({ toast: true }); } catch (e) { /* toast 已提示 */ } finally { btnTest.disabled = false; this.refreshUI(); }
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
            const base = p + pl > 0 ? `云同步完成：上传 ${p} 项 / 拉取 ${pl} 项` : '云同步完成：云端与本机已是最新';
            IR.toast(base + (s.warnings && s.warnings.length ? '；' + s.warnings[0] : ''), 'ok');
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
      if (!st.lastSyncAt) {
        const p = providerOf((this.cfg || this._loadCfg()).provider);
        if (p.kind === 'oauth') {
          if (this._configured()) return '尚未同步，点「立即同步」或等待自动同步';
          return this._builtInClientId(p.id) ? '点击「网页登录并绑定」直接打开官方登录页，无需填写 Client ID' : '填写 Client ID 并点击「网页登录并绑定」后即可同步';
        }
        return this._configured() ? '尚未同步，点「立即同步」或等待自动同步' : '填好网盘 WebDAV 信息后点「测试连接」';
      }
      const pushed = sum ? this._sum(sum.pushed) : 0;
      const pulled = sum ? this._sum(sum.pulled) : 0;
      const bits = ['上次同步 ' + fmtTime(st.lastSyncAt)];
      if (pushed) bits.push('上传 ' + pushed);
      if (pulled) bits.push('拉取 ' + pulled);
      if (!pushed && !pulled) bits.push('已是最新');
      if (sum && sum.warnings && sum.warnings.length) bits.push(sum.warnings[0]);
      return bits.join(' · ');
    },
    refreshUI() {
      const card = (typeof document !== 'undefined') ? (this._uiRoot && document.body && document.body.contains(this._uiRoot) ? this._uiRoot : document.querySelector('[data-cloud-card]')) : null;
      if (!card) return;
      this._uiRoot = card;
      this._loadCfg();
      this._loadState();
      const c = this.cfg;
      const p = providerOf(c.provider);
      const isOauth = p.kind === 'oauth';
      const badge = card.querySelector('[data-cloud-badge]');
      const status = card.querySelector('[data-cloud-status]');
      const btnSync = card.querySelector('[data-cloud-sync]');
      const btnTest = card.querySelector('[data-cloud-test]');
      const configured = this._configured();
      if (badge) {
        badge.textContent = this._busy ? '同步中…' : (configured ? (c.auto ? '自动同步' : '手动同步') : '未配置');
        badge.className = 'cloud-badge' + (configured ? ' ok' : '') + (this._lastError ? ' bad' : '');
      }
      const title = card.querySelector('[data-cloud-title]');
      if (title) {
        title.innerHTML = '☁ 云同步 · ' + (IR.esc ? IR.esc(p.title) : p.title) + ' <span class="cloud-ext">↗</span>';
        title.href = p.site || '#';
        title.title = '打开 ' + p.name + ' 网页';
      }
      const hint = card.querySelector('[data-cloud-hint]');
      if (hint) { hint.textContent = p.hint; hint.title = p.hint; }
      if (isOauth) {
        const tok = this._loadOAuth()[p.id];
        const bound = !!(tok && (tok.accessToken || tok.refreshToken));
        const stateEl = card.querySelector('[data-cloud-oauth-state]');
        if (stateEl) {
          const builtIn = !!this._builtInClientId(p.id);
          stateEl.textContent = bound ? ('已绑定' + (tok.email ? ' · ' + tok.email : (tok.displayName ? ' · ' + tok.displayName : ''))) : (builtIn ? ('未绑定 · 点右侧按钮直接打开 ' + (p.id === 'gdrive' ? 'Google' : 'Microsoft') + ' 登录') : '未绑定 · 点右侧按钮进入网页登录');
          stateEl.className = 'cloud-oauth-state' + (bound ? ' ok' : '');
        }
        const btnLogin = card.querySelector('[data-cloud-login]');
        if (btnLogin) {
          btnLogin.textContent = this._oauthBusy ? '等待网页授权…' : (bound ? '重新授权' : '网页登录并绑定');
          btnLogin.disabled = !!(this._oauthBusy || this._busy);
        }
        const btnLogout = card.querySelector('[data-cloud-logout]');
        if (btnLogout) btnLogout.hidden = !bound;
        const clientEl = card.querySelector('[data-cloud-client]');
        if (clientEl && document.activeElement !== clientEl) {
          const ccfg = c.oauthClientIds || {};
          const customId = trimStr(ccfg[p.id]);
          const tokId = trimStr(tok && tok.clientId);
          const builtId = this._builtInClientId(p.id);
          const cid = customId || (tokId && tokId !== builtId ? tokId : '');
          if (clientEl.value !== cid) clientEl.value = cid;
        }
        const secretEl = card.querySelector('[data-cloud-client-secret]');
        if (secretEl && document.activeElement !== secretEl) {
          const ccfg = c.oauthClientSecrets || {};
          const sec = trimStr(ccfg[p.id]) || trimStr(tok && tok.clientSecret);
          if (secretEl.value !== sec) secretEl.value = sec;
        }
        const redir = card.querySelector('[data-cloud-redirect]');
        if (redir) redir.textContent = this.oauthRedirectUri(p.id) || 'http://127.0.0.1:17890/oauth-callback.html';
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