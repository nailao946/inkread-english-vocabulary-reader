/* 墨阶 InkLadder — 磁盘存档（走本地服务的 /__store 端点）
   目的：把生词/已学状态、导入的书籍、设置与接口配置真正存到磁盘文件，
   重开程序自动还原；换端只需替换 settings.json。
   可用场景：桌面版（内置服务）、网页版（start-server.bat / tools/serve.py）。
   纯 file:// 或无本地转发时自动跳过（仍走浏览器 IndexedDB/localStorage）。 */
window.IR = window.IR || {};

IR.filestore = {
  ready: null,        /* null 未探测 / true 可用 / false 不可用 */
  root: '',           /* 服务端实际使用的存档目录 */
  _restoring: false,  /* 恢复过程中不回写 */
  _timers: {},
  _lastMsg: '',
  _chain: null,       /* 词库同步串行锁（避免存档/拉取/保存并发互相覆盖） */
  _lastDiskText: null,/* 最近一次读到/写入的 vocab.json 原文，用来判断磁盘是否被其它端改动 */
  _watchStarted: false,
  _watchBusy: false,

  /* ---------- 基础请求 ---------- */
  dir() {
    const d = (IR.settings.data.storageDir || '').trim();
    return d;
  },
  _q(path, extra) {
    const root = this.dir();
    return '__store/' + path + '?' + (root ? 'root=' + encodeURIComponent(root) + '&' : '') + (extra || '');
  },
  async probe() {
    if (this.ready !== null) return this.ready;
    try {
      const r = await fetch('__store/ping', { cache: 'no-store' });
      const j = await r.json();
      this.ready = !!(j && j.store);
      this.root = (j && j.root) || '';
    } catch (e) { this.ready = false; }
    return this.ready;
  },
  async read(path) {
    if (!await this.probe()) return null;
    try {
      const r = await fetch(this._q('read', 'path=' + encodeURIComponent(path)), { cache: 'no-store' });
      if (!r.ok) return null;
      return await r.text();
    } catch (e) { return null; }
  },
  async write(path, text) {
    if (!await this.probe()) return false;
    try {
      const r = await fetch(this._q('write', 'path=' + encodeURIComponent(path)), { method: 'POST', body: text });
      const j = await r.json();
      if (j && j.ok) { this.lastSaved = Date.now(); return true; }
      return false;
    } catch (e) { return false; }
  },
  /* 写入并返回服务端实际落盘路径（导出备份等需要告知用户保存位置的场景） */
  async writeTo(path, text) {
    if (!await this.probe()) return { ok: false, unavailable: true, error: '存档目录不可用' };
    try {
      const r = await fetch(this._q('write', 'path=' + encodeURIComponent(path)), { method: 'POST', body: text });
      let j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      if (r.ok && j && j.ok) { this.lastSaved = Date.now(); return { ok: true, path: j.file || path }; }
      return { ok: false, error: (j && j.error) || ('HTTP ' + r.status) };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  },
  /* 全量备份固定存到 <存档目录>/backups/，与设置、书本、词库放在同一缓存目录下 */
  async writeBackup(filename, text) {
    return this.writeTo('backups/' + filename, text);
  },
  async writeJson(path, obj) { return this.write(path, JSON.stringify(obj, null, 1)); },
  /* 删除存档文件（删除书籍时同步删掉 books/<id>.json，避免重启又被 restore 读回） */
  async removeFile(path) {
    if (!await this.probe()) return true;
    try {
      const r = await fetch(this._q('delete', 'path=' + encodeURIComponent(path)), { method: 'POST' });
      const j = await r.json();
      return !!(j && j.ok);
    } catch (e) { return false; }
  },
  async list(dir) {
    if (!await this.probe()) return [];
    try {
      const r = await fetch(this._q('list', 'path=' + encodeURIComponent(dir)), { cache: 'no-store' });
      const j = await r.json();
      return (j && j.files) || [];
    } catch (e) { return []; }
  },
  async openFolder() {
    if (!await this.probe()) { IR.toast('存档不可用：请用桌面版或 start-server 启动', 'err'); return false; }
    try {
      const r = await fetch(this._q('open'), { method: 'POST' });
      const j = await r.json().catch(() => null);
      if (r.ok && (!j || j.ok !== false)) return true;
      IR.toast('打开文件夹失败：' + ((j && j.error) || ('HTTP ' + r.status)), 'err');
      return false;
    } catch (e) {
      IR.toast('打开文件夹失败：' + ((e && e.message) || e), 'err');
      return false;
    }
  },

  /* ---------- 序列化 ---------- */
  _ts(ms) {
    if (!ms) return '';
    const d = new Date(ms), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  },
  /* 表格文件：UTF-8 BOM + CRLF，Excel/WPS 双击不乱码 */
  csvVocab(entries) {
    const cell = v => '"' + String(v == null ? '' : v)
      .replace(/"/g, '""')
      .replace(/\\r\\n|\\n|\\r/g, '；')
      .replace(/\r\n|\r|\n/g, '；') + '"';
    const head = ['单词', '原形', '释义', '状态', '来源', '加入时间', '更新时间'];
    const rows = entries.map(e => [
      e.display || e.word, e.word, e.meaning || '',
      (IR.vocab.statusText[e.status] || e.status || ''), e.source || '',
      this._ts(e.addedAt), this._ts(e.updatedAt)
    ].map(cell).join(','));
    return '\uFEFF' + head.join(',') + '\r\n' + rows.join('\r\n') + '\r\n';
  },
  configFile() {
    return {
      app: 'inkread', version: 2, kind: 'config', savedAt: new Date().toISOString(),
      settings: IR.settings.data
    };
  },

  /* ---------- 双向合并：磁盘 vocab.json ⇄ 本机词库 ----------
     桌面版 / 网页版 / 浏览器扩展读写的是同一个 <存档目录>/vocab.json。
     合并规则（不会用「另一端的旧数据」覆盖掉较新的编辑）：
       · 逐词比 updatedAt（缺则用 addedAt），谁改得晚听谁的；
       · 磁盘有、本机没有的词 → 并入本机；
       · 本机有、磁盘没有的词，或本机更新 → 保留本机并写回磁盘；
       · 两端同时间戳但字段不同 → 收敛成同一份（状态取磁盘，释义优先保留非空）；
       · 取消标记（插件把词从词库删掉）通过 vocab-tombstones.json 墓碑生效，
         时间戳早于墓碑的词会被移除，避免「本机旧缓存又把词写回磁盘」。
     返回 { ok, added, updated, pushed, total, disk } */
  _keyOf(e) { return String((e && (e.word || e.display)) || '').trim().toLowerCase(); },
  _tsOf(e) { return Number((e && (e.updatedAt || e.addedAt)) || 0) || 0; },
  _withLock(fn) {
    const prev = this._chain || Promise.resolve();
    let release;
    this._chain = new Promise(r => { release = r; });
    return prev.catch(() => {}).then(fn).finally(() => release());
  },
  _parseTombstones(txt) {
    if (!txt) return [];
    try {
      const a = JSON.parse(txt);
      if (!Array.isArray(a)) return [];
      const out = [];
      for (const t of a) {
        const w = String((t && t.word) || '').trim().toLowerCase();
        if (w) out.push({ word: w, at: Number(t && t.at) || 0 });
      }
      return out;
    } catch (e) { return []; }
  },
  /* 纯合并：返回并集词条 + 需要写入本机的词条 + 需要从本机删除的词 */
  _mergeLists(local, disk, tombMap) {
    const keyOf = e => this._keyOf(e), tsOf = e => this._tsOf(e);
    const tombAt = w => (tombMap && tombMap.get(w)) || 0;
    const out = new Map();
    const picked = new Map();       /* 磁盘更晚 / 磁盘新增 → 写回本机 IndexedDB */
    const removedLocal = [];
    let added = 0, updated = 0, pushed = 0, removed = 0;

    for (const e of (local || [])) {
      const k = keyOf(e);
      if (!k) continue;
      if (tombAt(k) >= tsOf(e)) { removedLocal.push(k); removed++; continue; }
      out.set(k, e);
    }
    for (const de of (disk || [])) {
      const k = keyOf(de);
      if (!k) continue;
      if (tombAt(k) >= tsOf(de)) continue;          /* 墓碑更新 → 磁盘这份也算过期 */
      const cur = out.get(k);
      if (!cur) { out.set(k, de); picked.set(k, de); added++; continue; }
      const dt = tsOf(de), ct = tsOf(cur);
      if (dt > ct) {
        const merged = { ...de };
        if (!String(merged.meaning || '').trim() && String(cur.meaning || '').trim()) merged.meaning = cur.meaning;
        if (!String(merged.display || '').trim() && cur.display) merged.display = cur.display;
        merged.addedAt = merged.addedAt || cur.addedAt;
        out.set(k, merged); picked.set(k, merged); updated++;
      } else if (ct > dt) {
        pushed++;                                   /* 本机较新：写盘时带出去 */
      } else {
        /* 同时间戳：收敛，避免两端永远各执一份 */
        const merged = { ...cur };
        if (!String(merged.meaning || '').trim() && String(de.meaning || '').trim()) merged.meaning = de.meaning;
        if (!String(de.status || '') && merged.status) { /* 保留本机状态 */ }
        else if (merged.status !== de.status) merged.status = de.status;
        if (String(de.display || '').trim() && String(de.display) !== String(cur.display || '')) merged.display = de.display;
        if (merged.status !== cur.status || merged.meaning !== cur.meaning || merged.display !== cur.display) {
          out.set(k, merged); picked.set(k, merged); updated++;
        }
      }
    }
    return { entries: Array.from(out.values()), picked, removedLocal, added, updated, pushed, removed };
  },
  _diskDiffers(disk, entries) {
    if (!Array.isArray(disk) || disk.length !== entries.length) return true;
    const dm = new Map();
    for (const d of disk) { const k = this._keyOf(d); if (!k) continue; dm.set(k, d); }
    if (dm.size !== entries.length) return true;
    for (const e of entries) {
      const d = dm.get(this._keyOf(e));
      if (!d) return true;
      if ((d.status || '') !== (e.status || '')) return true;
      if (String(d.meaning || '') !== String(e.meaning || '')) return true;
      if (String(d.display || '') !== String(e.display || '')) return true;
    }
    return false;
  },
  async _syncVocabInner(opts) {
    opts = opts || {};
    if (!await this.probe()) return { ok: false, reason: 'no-store' };
    const txt = await this.read('vocab.json');
    if (!txt) return { ok: false, reason: 'no-file' };
    if (opts.onlyIfChanged && txt === this._lastDiskText) {
      return { ok: true, unchanged: true, added: 0, updated: 0, pushed: 0, removed: 0, total: (IR.vocab.cache || []).length };
    }
    let disk = null;
    try { disk = JSON.parse(txt); } catch (e) { return { ok: false, reason: 'bad-json' }; }
    if (!Array.isArray(disk)) disk = [];
    const tombstones = this._parseTombstones(await this.read('vocab-tombstones.json'));
    const tombMap = new Map(tombstones.map(t => [t.word, t.at]));

    const res = this._mergeLists(IR.vocab.cache || [], disk, tombMap);
    const changedLocal = (res.picked.size || res.removedLocal.length);
    if (res.picked.size) {
      await IR.vocabStore.bulkPut(Array.from(res.picked.values()));
      await IR.vocab.reload();
    }
    if (res.removedLocal.length) {
      for (const w of res.removedLocal) {
        try { await IR.vocabStore.remove(w); } catch (e) { /* 忽略单个删除失败 */ }
      }
      await IR.vocab.reload();
    }
    if (changedLocal && !this._restoring && IR.cloud && typeof IR.cloud.noteChange === 'function') {
      try { IR.cloud.noteChange('vocab'); } catch (e) { /* 云同步钩子异常不影响本地词库 */ }
    }
    const entries = IR.vocab.cache || [];

    /* 已重新标记（更新时间晚于墓碑）的词 → 墓碑作废；其余保留，防止别的端的旧缓存把词加回来 */
    const liveTomb = tombstones.filter(t => {
      const e = entries.find(x => this._keyOf(x) === t.word);
      return !(e && this._tsOf(e) > t.at);
    });
    const tombOut = liveTomb.map(t => ({ word: t.word, at: t.at }));
    const tombChanged = tombOut.length !== tombstones.length ||
      tombOut.some((t, i) => t.word !== tombstones[i].word || t.at !== tombstones[i].at);

    if (opts.write !== false && !this._restoring) {
      if (this._diskDiffers(disk, entries)) {
        const jsonText = JSON.stringify(entries, null, 1);
        await this.write('vocab.csv', this.csvVocab(entries));
        await this.write('vocab.json', jsonText);
        this._lastDiskText = jsonText;
      } else {
        this._lastDiskText = txt;
      }
      if (tombChanged && (tombOut.length || tombstones.length)) {
        await this.write('vocab-tombstones.json', JSON.stringify(tombOut, null, 1));
      }
    }
    return {
      ok: true, added: res.added, updated: res.updated, pushed: res.pushed,
      removed: res.removed, total: entries.length, disk: disk.length
    };
  },
  async mergeVocab() {
    return this._withLock(() => this._syncVocabInner({ write: true }));
  },

  /* 实时对齐：网页/桌面版开着时，插件写回的词立刻出现在词库里；
     先比对原文，磁盘没变就不解析、不碰 IndexedDB。 */
  watchVocab() {
    if (this._watchStarted || this._noWatch) return;
    this._watchStarted = true;
    const tick = () => {
      if (this._watchBusy || this._restoring) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      this._watchBusy = true;
      this._withLock(() => this._syncVocabInner({ write: true, onlyIfChanged: true }))
        .catch(() => null)
        .finally(() => { this._watchBusy = false; });
    };
    try {
      setInterval(tick, 2000);
      window.addEventListener('focus', tick);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
    } catch (e) { /* 非浏览器环境忽略 */ }
  },

  /* ---------- 存档动作 ---------- */
  async saveSettings() {
    if (this._restoring) return false;
    return this.writeJson('settings.json', this.configFile());
  },
  /* 网页 / 桌面端主动删词时补写删除墓碑：
     否则云同步合并时会把远端旧词库里的同一个词当成「本地缺少」又加回来。
     时间晚于墓碑的重新标记会在合并时自动让墓碑失效。 */
  async _appendVocabTombstones(words) {
    const list = (Array.isArray(words) ? words : [words])
      .map(w => String(w == null ? '' : w).trim().toLowerCase()).filter(Boolean);
    if (!list.length) return [];
    const now = Date.now();
    let cur = [];
    try { cur = this._parseTombstones(await this.read('vocab-tombstones.json')); } catch (e) { cur = []; }
    const map = new Map(cur.map(t => [t.word, t.at]));
    for (const w of list) { if (!map.has(w) || now > map.get(w)) map.set(w, now); }
    const out = Array.from(map, ([word, at]) => ({ word, at })).sort((a, b) => a.word.localeCompare(b.word));
    try { await this.write('vocab-tombstones.json', JSON.stringify(out, null, 1)); } catch (e) { /* 忽略写入失败 */ }
    return out;
  },
  async saveVocab() {
    if (this._restoring) return false;
    return this._withLock(async () => {
      if (this._restoring) return false;
      /* 关键：写盘前先吸收磁盘上更新的词（插件新增/修改/删除），
         否则本机旧缓存整份覆盖会把插件刚标进 vocab.json 的词冲掉（194 → 183 的根因）。 */
      try { await this._syncVocabInner({ write: false }); } catch (e) { /* 合并失败仍尝试保存本机 */ }
      const entries = IR.vocab.cache || [];
      const okCsv = await this.write('vocab.csv', this.csvVocab(entries));
      const okJson = await this.writeJson('vocab.json', entries);
      if (okCsv || okJson) {
        this._lastDiskText = JSON.stringify(entries, null, 1);
        /* 重新标记（时间晚于墓碑）的词 → 顺手清理墓碑，避免墓碑文件越积越大 */
        try {
          const tombTxt = await this.read('vocab-tombstones.json');
          if (tombTxt) {
            const tomb = this._parseTombstones(tombTxt);
            const live = tomb.filter(t => {
              const e = entries.find(x => this._keyOf(x) === t.word);
              return !(e && this._tsOf(e) > t.at);
            });
            if (live.length !== tomb.length) await this.write('vocab-tombstones.json', JSON.stringify(live, null, 1));
          }
        } catch (e) { /* 忽略 */ }
      }
      return okCsv || okJson;
    });
  },
  bookPath(id) { return 'books/' + String(id).replace(/[\\/:*?"<>|]/g, '_') + '.json'; },
  async saveBook(book) {
    if (this._restoring || !book || !book.id) return false;
    return this.writeJson(this.bookPath(book.id), book);
  },
  async removeBook(id) {
    if (!id) return true;
    return this.removeFile(this.bookPath(id));
  },

  /* 导入/解析失败时把详情写到存档目录 logs/，便于事后定位（控制台也打一份） */
  async logImportError(info) {
    try {
      const stamp = this._ts(Date.now()).replace(/[: ]/g, '-');
      const text = [
        '时间: ' + new Date().toString(),
        '文件: ' + (info.file || ''),
        '大小: ' + (info.size || 0) + ' 字节',
        '扩展名: ' + (info.ext || ''),
        '错误: ' + (info.error || ''),
        '环境: ' + (navigator.userAgent || ''),
        '堆栈:\n' + (info.stack || '(无)')
      ].join('\n') + '\n';
      await this.write('logs/import-error-' + stamp + '.txt', text);
      return true;
    } catch (e) { return false; }
  },
  async saveAll() {
    const a = await this.saveSettings();
    const b = await this.saveVocab();
    const books = await IR.bookStore.getAll().catch(() => []);
    let n = 0;
    for (const bk of books) { if (await this.saveBook(bk)) n++; }
    return { settings: a, vocab: b, books: n };
  },

  /* 防抖存档（高频操作不卡界面） */
  soon(kind, fn, ms) {
    clearTimeout(this._timers[kind]);
    this._timers[kind] = setTimeout(() => { this[kind === 'cfg' ? 'saveSettings' : 'saveVocab'](); }, ms || 700);
  },

  /* ---------- 启动恢复：本地为空则从磁盘读回 ---------- */
  async restore() {
    if (!await this.probe()) return null;
    this._restoring = true;
    const out = { settings: false, vocab: 0, books: 0, vocabTotal: 0, pushed: 0 };
    try {
      if (!localStorage.getItem('ir.settings')) {
        const txt = await this.read('settings.json');
        if (txt) {
          const data = JSON.parse(txt);
          if (data && data.settings) { IR.mergeSettings(data.settings); out.settings = true; }
        }
      }
    } catch (e) { /* 忽略损坏存档 */ }

    try {
      const files = await this.list('books');
      for (const f of files) {
        if (!/\.json$/i.test(f)) continue;
        const id = f.replace(/\.json$/i, '');
        const existed = await IR.bookStore.get(id).catch(() => null);
        if (existed) continue;
        const txt = await this.read('books/' + f);
        if (!txt) continue;
        try {
          const book = JSON.parse(txt);
          if (book && book.id) { await IR.bookStore.put(book); out.books++; }
        } catch (e) { /* 跳过损坏文件 */ }
      }
      if (out.books && IR.reader && IR.reader.initShelf) IR.reader.initShelf();
    } catch (e) { /* 忽略 */ }

    this._restoring = false;

    /* 词库：不再是「本地为空才还原」，而是每次都双向合并 ——
       这样在浏览器扩展 / 另一台机器上标的词，重开本端就能拿到（反之亦然）。 */
    try {
      const mv = await this.mergeVocab();
      if (mv && mv.ok) {
        out.vocab = mv.added + mv.updated;
        out.vocabTotal = mv.total;
        out.pushed = mv.pushed;
      }
    } catch (e) { /* 忽略损坏的词库存档 */ }

    return out;
  },

  /* ---------- 初始化：探针 + 挂钩自动存档 ---------- */
  async init() {
    const ok = await this.probe();

    /* 设置保存 → settings.json */
    const origSave = IR.settings.save.bind(IR.settings);
    IR.settings.save = function () {
      origSave();
      IR.filestore.soon('cfg');
      if (IR.cloud && typeof IR.cloud.noteChange === 'function') IR.cloud.noteChange('settings');
    };

    /* 生词/已学等状态变化 → vocab.csv + vocab.json */
    ['mark', 'removeWord', 'bulkMark', 'bulkRemove'].forEach(fn => {
      if (typeof IR.vocab[fn] !== 'function') return;
      const orig = IR.vocab[fn].bind(IR.vocab);
      IR.vocab[fn] = async function (...args) {
        const r = await orig(...args);
        if (fn === 'removeWord') {
          try { await IR.filestore._appendVocabTombstones([args[0]]); } catch (e) { /* 忽略墓碑写入失败 */ }
        } else if (fn === 'bulkRemove') {
          try { await IR.filestore._appendVocabTombstones(args[0] || []); } catch (e) { /* 忽略墓碑写入失败 */ }
        }
        IR.filestore.soon('vocab');
        if (IR.cloud && typeof IR.cloud.noteChange === 'function') IR.cloud.noteChange('vocab');
        return r;
      };
    });

    /* 书籍写入（导入 / 阅读进度）→ books/*.json；删除书籍同时删掉磁盘文件 */
    const origBookPut = IR.bookStore.put.bind(IR.bookStore);
    IR.bookStore.put = async function (book) {
      const r = await origBookPut(book);
      await IR.filestore.saveBook(book);
      if (!IR.filestore._restoring && IR.cloud && typeof IR.cloud.noteChange === 'function') {
        IR.cloud.noteChange('book', book && book.id);
      }
      return r;
    };
    const origBookRemove = IR.bookStore.remove.bind(IR.bookStore);
    IR.bookStore.remove = async function (id) {
      const ok = await IR.filestore.removeBook(id);
      if (!ok) throw new Error('存档文件删除失败（请检查存档目录权限）');
      const r = await origBookRemove(id);
      if (IR.cloud && typeof IR.cloud.noteChange === 'function') IR.cloud.noteChange('book-del', id);
      return r;
    };

    /* 关闭页面前把未落盘的写入补上（best-effort） */
    window.addEventListener('pagehide', () => {
      try { IR.filestore.saveSettings(); } catch (e) { /* 忽略 */ }
    });

    /* 插件/另一端的修改实时拉取：不用重启网页版 / 再点「并入磁盘词库」 */
    this.watchVocab();

    return ok;
  }
};
