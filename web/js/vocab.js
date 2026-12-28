/* 墨阶 InkLadder — 词库 / 生词本页面
   mount() 同时服务于「词库」和「生词本」两个入口（fixed 参数区分） */
window.IR = window.IR || {};

IR.vocab = {
  cache: [],            /* 全量词条 */
  statusMap: null,      /* word → status 的内存映射，阅读着色用 */
  statusText: { known: '已学', learning: '在学', new: '生词' },

  async reload() {
    this.cache = await IR.vocabStore.getAll();
    this.cache.sort((a, b) => b.updatedAt - a.updatedAt);
    this.statusMap = new Map(this.cache.map(e => [e.word, e.status]));
    document.dispatchEvent(new CustomEvent('ir:vocabchange'));
  },

  async mark(word, display, status, meaning, opts) {
    const now = Date.now();
    const old = await IR.vocabStore.get(word);
    const locked = opts && opts.locked != null ? !!opts.locked : !!(old && old.meaningLocked);
    const entry = {
      word,
      display: display || (old && old.display) || word,
      meaning: meaning != null && meaning !== '' ? meaning : (old && old.meaning) || '',
      status, source: old && old.source || 'reader', updatedAt: now,
      addedAt: old && old.addedAt || now
    };
    if (locked) entry.meaningLocked = true;
    await IR.vocabStore.put(entry);
    if (this.statusMap) this.statusMap.set(word, status);
    const i = this.cache.findIndex(e => e.word === word);
    if (i >= 0) this.cache[i] = entry; else this.cache.push(entry);
    document.dispatchEvent(new CustomEvent('ir:vocabchange'));
  },

  async removeWord(word) {
    await IR.vocabStore.remove(word);
    if (this.statusMap) this.statusMap.delete(word);
    this.cache = this.cache.filter(e => e.word !== word);
    document.dispatchEvent(new CustomEvent('ir:vocabchange'));
  },

  /* 释义回填：仅当词条存在且释义为空时写入（词典/翻译结果回存词表，不覆盖已有内容）。
     配合「点词即入生词本」：第二次点同一词直接从词表取中文，不再消耗翻译接口 */
  async fillMeaning(word, meaning) {
    const m = String(meaning || '').trim();
    if (!m) return;
    const old = this.cache.find(e => e.word === word);
    if (!old || (old.meaning && old.meaning.trim())) return;
    await this.mark(word, old.display, old.status, m);
  },

  /* 把释义统一拆成行：支持真实换行、字面量 \n 以及旧版用「；」拼接的释义 */
  meaningLines(meaning) {
    return String(meaning || '')
      .replace(/\\r\\n|\\n|\\r/g, '\n')
      .split(/\r?\n|；/)
      .map(s => s.trim())
      .filter(Boolean);
  },

  /* 合并两段释义：按行去重，前面的优先，多行用换行拼接（保留原有格式，新释义单独一行） */
  mergeMeanings(primary, secondary) {
    const out = [], norms = [];
    const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
    const covered = k => {
      if (!k) return true;
      if (norms.some(n => n === k || n.includes(k))) return true;
      /* 旧版把多行词典释义压成一行时，可由已收录的几行拼出来 → 也视为重复 */
      if (norms.length > 1 && norms.join('').includes(k)) return true;
      return false;
    };
    const add = text => {
      for (const line of this.meaningLines(text)) {
        const k = norm(line);
        if (covered(k)) continue;
        out.push(line); norms.push(k);
      }
    };
    add(primary); add(secondary);
    return out.join('\n');
  },

  /* 直接写入完整释义（保留原状态/来源；内容没变不重复写库）
     opts.locked=true 表示这是用户点「覆盖」明确钉住的释义：之后点词不再自动并入离线词典旧释义 */
  async setMeaning(word, meaning, display, opts) {
    const m = String(meaning || '').trim();
    if (!m) return null;
    const old = await IR.vocabStore.get(word);
    const same = old && String(old.meaning || '').trim() === m;
    const wantLocked = opts && opts.locked != null ? !!opts.locked : !!(old && old.meaningLocked);
    if (same && (!!(old && old.meaningLocked)) === wantLocked) return m;
    await this.mark(word, display || (old && old.display) || word, old ? old.status : 'new', m, { locked: wantLocked });
    return m;
  },

  /* 追加新释义：保留原有释义，新意思单独一行并入（同一意思不重复追加） */
  async addMeaning(word, meaning, display) {
    const sense = String(meaning || '').trim();
    if (!sense) return null;
    const old = await IR.vocabStore.get(word);
    const cur = old && old.meaning ? String(old.meaning).trim() : '';
    const merged = this.mergeMeanings(cur, sense);
    if (merged === cur) return cur;
    return this.setMeaning(word, merged, display);
  },

  /* 批量标记（M2）：一次事务写入 + 重建 statusMap */
  async bulkMark(words, status) {
    const now = Date.now();
    const byWord = new Map(this.cache.map(e => [e.word, e]));
    const entries = words.map(w => {
      const old = byWord.get(w);
      return old
        ? { ...old, status, updatedAt: now }
        : { word: w, display: w, meaning: '', status, source: '批量', addedAt: now, updatedAt: now };
    });
    await IR.vocabStore.bulkPut(entries);
    await this.reload();
  },

  /* 批量移除（M2） */
  async bulkRemove(words) {
    await Promise.all(words.map(w => IR.vocabStore.remove(w)));
    await this.reload();
  },

  /* ---------- 页面挂载（词库 / 生词本共用） ---------- */
  mount(mountEl, opts) {
    const fixed = (opts && opts.fixed) || null;   /* 生词本页固定 status='new' */
    const isStudy = fixed === 'new';
    mountEl.innerHTML = `
      <div class="vocab-toolbar">
        ${isStudy ? '' : '<button class="btn btn-primary" data-act="import">导入词表</button>'}
        ${isStudy ? '' : '<button class="btn btn-ghost" data-act="export-xlsx">导出词表</button>'}
        <button class="btn btn-ghost" data-act="export">导出备份</button>
        <div class="vocab-tabs" data-role="tabs"></div>
        <input class="input vocab-search" data-role="search" placeholder="搜索单词…">
      </div>
      <div class="vocab-meta" data-role="meta"></div>
      <div class="batch-bar" data-role="batch" hidden>
        <span>已选 <b data-role="selcount">0</b> 个</span>
        <button class="btn btn-sm st-learning" data-bulk="learning">标为在学</button>
        <button class="btn btn-sm st-known" data-bulk="known">标为已学</button>
        <button class="btn btn-sm btn-danger" data-bulk="del">移除所选</button>
        <button class="btn btn-sm btn-ghost" data-bulk="clear">取消选择</button>
      </div>
      <div class="vocab-table">
        <div class="vrow vhead"><span class="v-chk"></span><span>单词</span><span>释义</span><span>状态</span><span>来源</span><span>操作</span></div>
        <div data-role="rows"></div>
      </div>`;
    const st = {
      mountEl, fixed, filter: fixed || 'all', query: '', selected: new Set(),
      rowsEl: IR.$('[data-role="rows"]', mountEl),
      metaEl: IR.$('[data-role="meta"]', mountEl),
      tabsEl: IR.$('[data-role="tabs"]', mountEl),
      searchEl: IR.$('[data-role="search"]', mountEl),
      batchEl: IR.$('[data-role="batch"]', mountEl),
      rendered: 0, filtered: []
    };
    mountEl._state = st;

    if (!fixed) {
      st.tabsEl.innerHTML = ['all', 'known', 'learning', 'new'].map(f =>
        `<button class="chip chip-btn${f === 'all' ? ' active' : ''}" data-f="${f}">${{ all: '全部', known: '已学', learning: '在学', new: '生词本' }[f]}</button>`).join('');
      st.tabsEl.addEventListener('click', e => {
        const b = e.target.closest('[data-f]');
        if (!b) return;
        st.filter = b.dataset.f;
        IR.$$('.chip', st.tabsEl).forEach(c => c.classList.toggle('active', c === b));
        this.renderList(st);
      });
    } else {
      st.tabsEl.innerHTML = '<span class="chip active">生词本</span>';
    }
    st.searchEl.addEventListener('input', IR.debounce(() => { st.query = st.searchEl.value.trim().toLowerCase(); this.renderList(st); }, 150));
    mountEl.addEventListener('click', e => {
      const act = e.target.closest('[data-act]');
      if (!act) return;
      if (act.dataset.act === 'import') this.openImportModal();
      if (act.dataset.act === 'export') IR.exportBackup();
      if (act.dataset.act === 'export-xlsx') IR.exportVocabExcel();
    });
    /* 行内操作（状态按钮 / 删除 / 复选框） */
    st.rowsEl.addEventListener('click', async e => {
      const btn = e.target.closest('[data-op]');
      if (!btn) return;
      const word = btn.closest('[data-w]').dataset.w;
      if (btn.dataset.op === 'del') {
        await this.removeWord(word);
        st.selected.delete(word);
        IR.toast('已移除 ' + word);
      } else {
        await this.mark(word, undefined, btn.dataset.op);
        IR.toast(word + ' → ' + this.statusText[btn.dataset.op]);
      }
      this.renderList(st);
    });
    st.rowsEl.addEventListener('change', e => {
      const chk = e.target.closest('[data-check]');
      if (!chk) return;
      const word = chk.closest('[data-w]').dataset.w;
      if (chk.checked) st.selected.add(word); else st.selected.delete(word);
      chk.closest('[data-w]').classList.toggle('row-selected', chk.checked);
      this._syncBatch(st);
    });
    /* 批量操作条 */
    st.batchEl.addEventListener('click', async e => {
      const b = e.target.closest('[data-bulk]');
      if (!b) return;
      const words = [...st.selected];
      if (b.dataset.bulk !== 'clear' && !words.length) return;
      if (b.dataset.bulk === 'clear') {
        st.selected.clear();
      } else if (b.dataset.bulk === 'del') {
        if (!confirm(`移除所选 ${words.length} 个单词？`)) return;
        await this.bulkRemove(words);
        IR.toast(`已移除 ${words.length} 个`, 'ok');
        st.selected.clear();
      } else {
        await this.bulkMark(words, b.dataset.bulk);
        IR.toast(`已把 ${words.length} 个标为「${this.statusText[b.dataset.bulk]}」`, 'ok');
        st.selected.clear();
      }
      this.renderList(st);
    });
    /* 无限滚动 */
    const io = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && st.rendered < st.filtered.length) this._appendRows(st);
    }, { rootMargin: '400px' });
    const sentinel = IR.el('div', { class: 'pager-hint' });
    st.rowsEl.parentNode.appendChild(sentinel);
    io.observe(sentinel);
    this.renderList(st);
  },

  renderList(st) {
    st.filtered = this.cache.filter(e =>
      (st.filter === 'all' || e.status === st.filter) &&
      (!st.query || e.word.includes(st.query)));
    st.rendered = 0;
    st.rowsEl.innerHTML = '';
    const counts = { all: this.cache.length, known: 0, learning: 0, new: 0 };
    for (const e of this.cache) if (counts[e.status] != null) counts[e.status]++;
    st.metaEl.textContent = isStudyText(st)
      ? `生词本 ${counts.new} 词 · 阅读时点击「＋ 生词本」收集`
      : `词库 ${counts.all} 词 · 已学 ${counts.known} · 在学 ${counts.learning} · 生词本 ${counts.new}`;
    if (!st.filtered.length) {
      st.rowsEl.innerHTML = `<div class="vocab-empty">${st.query ? '没有匹配的单词' : (st.fixed ? '生词本还是空的——阅读时点开单词，按「＋ 生词本」收集' : '词库还是空的，点右上角「导入词表」开始')}</div>`;
    } else {
      this._appendRows(st);
    }
    function isStudyText(s) { return !!s.fixed; }
  },

  _syncBatch(st) {
    IR.$('[data-role="selcount"]', st.batchEl).textContent = st.selected.size;
    st.batchEl.hidden = st.selected.size === 0;
  },

  _appendRows(st) {
    const CH = 150;
    const frag = document.createDocumentFragment();
    const end = Math.min(st.rendered + CH, st.filtered.length);
    for (let i = st.rendered; i < end; i++) {
      const e = st.filtered[i];
      const row = IR.el('div', { class: 'vrow' + (st.selected.has(e.word) ? ' row-selected' : ''), 'data-w': e.word });
      row.innerHTML = `
        <span class="v-chk"><input type="checkbox" data-check ${st.selected.has(e.word) ? 'checked' : ''}></span>
        <span class="v-word">${IR.esc(e.display || e.word)}</span>
        <span class="v-meaning" title="${IR.esc(String(e.meaning || '').replace(/\\r\\n|\\n|\\r/g, ' ').replace(/\r?\n/g, ' '))}">${IR.escLines(e.meaning || '—')}</span>
        <span class="chip st-${e.status}">${this.statusText[e.status] || e.status}</span>
        <span class="v-src">${IR.esc(e.source || '')}</span>
        <span class="v-ops">
          <button class="btn btn-sm st-learning" data-op="learning" title="标为在学">在学</button>
          <button class="btn btn-sm st-known" data-op="known" title="标为已学">已学</button>
          <button class="btn btn-sm btn-danger icon-only" data-op="del" title="移除">✕</button>
        </span>`;
      frag.appendChild(row);
    }
    st.rendered = end;
    st.rowsEl.appendChild(frag);
    this._syncBatch(st);
  },

  /* ---------- 导入词表弹窗 ---------- */
  openImportModal() {
    IR.modal.open(`
      <h3>导入词表 <button class="btn btn-sm btn-ghost modal-close" data-x>✕ 关闭</button></h3>
      <div class="modal-body">
        <div class="import-tabs">
          <button class="chip chip-btn active" data-tab="file">文件导入</button>
          <button class="chip chip-btn" data-tab="paste">粘贴导入</button>
        </div>
        <div data-pane="file">
          <label class="file-label">
            点击选择 TXT / CSV / Excel 文件<br>
            <span style="font-size:.78rem;color:var(--text-3)">每行一个单词，或「单词 + 释义」（空格 / 逗号 / Tab 分隔均可）</span>
            <input type="file" accept=".txt,.csv,.tsv,.xlsx,.xls" hidden data-file>
          </label>
        </div>
        <div data-pane="paste" hidden>
          <textarea class="input import-area" data-paste placeholder="每行一个单词或「单词 释义」&#10;# 开头的行会被忽略"></textarea>
        </div>
        <div class="settings-row">
          <label>导入后标记为</label>
          <select class="input" data-status style="width:130px">
            <option value="known">已学</option>
            <option value="learning">在学</option>
          </select>
        </div>
        <label class="settings-row" style="gap:.4rem">
          <input type="checkbox" data-overwrite>
          <span style="color:var(--text-2);font-size:.88rem">已存在的单词：覆盖其标记状态（默认仅补充释义）</span>
        </label>
        <div class="import-summary" data-summary>等待导入…</div>
        <div class="modal-foot">
          <button class="btn btn-ghost" data-x>取消</button>
          <button class="btn btn-primary" data-go disabled>确认导入</button>
        </div>
      </div>`, box => {
      let parsed = [];
      const summary = IR.$('[data-summary]', box);
      const goBtn = IR.$('[data-go]', box);
      const statusSel = IR.$('[data-status]', box);
      const overwrite = IR.$('[data-overwrite]', box);
      const setSummary = () => {
        if (!parsed.length) { summary.innerHTML = '等待导入…'; goBtn.disabled = true; return; }
        const known = new Set(IR.vocab.cache.map(e => e.word));
        const dup = parsed.filter(p => known.has(p.word)).length;
        summary.innerHTML = `解析到 <b>${parsed.length}</b> 个单词` + (dup ? `，其中 <b>${dup}</b> 个已在词库` : '') + `，将标记为「<b>${statusSel.value === 'known' ? '已学' : '在学'}</b>」`;
        goBtn.disabled = false;
      };
      statusSel.addEventListener('change', setSummary);
      box.addEventListener('click', e => {
        if (e.target.closest('[data-x]')) { IR.modal.close(); return; }
        const tab = e.target.closest('[data-tab]');
        if (tab) {
          IR.$$('[data-tab]', box).forEach(t => t.classList.toggle('active', t === tab));
          IR.$('[data-pane="file"]', box).hidden = tab.dataset.tab !== 'file';
          IR.$('[data-pane="paste"]', box).hidden = tab.dataset.tab !== 'paste';
          return;
        }
        if (e.target.closest('[data-go]')) this._doImport(parsed, statusSel.value, overwrite.checked);
      });
      IR.$('[data-file]', box).addEventListener('change', async e => {
        const f = e.target.files[0];
        if (!f) return;
        try {
          if (/\.(xlsx|xls)$/i.test(f.name)) {
            const wb = XLSX.read(await f.arrayBuffer());
            const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
            parsed = rows.map(r => (r[0] + '')).join('\n') ? IR.importers.parseVocabLines(rows.map(r => [r[0], r[1]].filter(x => x != null && x !== '').join('\t')).join('\n')) : [];
          } else {
            const text = new TextDecoder(IR.importers.detectEncoding(new Uint8Array(await f.arrayBuffer()))).decode(await f.arrayBuffer());
            parsed = IR.importers.parseVocabLines(text);
          }
          setSummary();
        } catch (err) { IR.toast('解析失败：' + err.message, 'err'); }
      });
      IR.$('[data-paste]', box).addEventListener('input', IR.debounce(e => {
        parsed = IR.importers.parseVocabLines(e.target.value);
        setSummary();
      }, 200));
    });
  },

  async _doImport(parsed, status, overwrite) {
    if (!parsed.length) return;
    const now = Date.now();
    const existing = new Map(IR.vocab.cache.map(e => [e.word, e]));
    let added = 0, merged = 0;
    const batch = parsed.map(p => {
      const old = existing.get(p.word);
      if (old) {
        merged++;
        return {
          ...old,
          meaning: p.meaning || old.meaning,
          status: overwrite ? status : old.status,
          updatedAt: now
        };
      }
      added++;
      return { word: p.word, display: p.display, meaning: p.meaning, status, source: '导入', addedAt: now, updatedAt: now };
    });
    await IR.vocabStore.bulkPut(batch);
    await this.reload();
    IR.modal.close();
    IR.toast(`导入完成：新增 ${added}，合并 ${merged}`, 'ok');
    document.dispatchEvent(new CustomEvent('ir:vocabimport'));
  }
};

/* ---------- 全量备份（整个软件：书籍含图片/进度/分组/统计 + 词库 + 设置 + API Key + AI + 云同步配置） ---------- */
IR.exportBackup = async () => {
  let books = [];
  try { books = await IR.bookStore.getAll(); } catch (e) { books = []; }
  let tombs = [];
  try {
    if (IR.filestore && typeof IR.filestore.read === 'function') {
      const txt = await IR.filestore.read('vocab-tombstones.json');
      if (txt) tombs = JSON.parse(txt) || [];
    }
  } catch (e) { tombs = []; }
  let cloud = null;
  try { if (IR.cloud && typeof IR.cloud.exportData === 'function') cloud = IR.cloud.exportData(); } catch (e) { cloud = null; }
  const vocab = Array.isArray(IR.vocab.cache) ? IR.vocab.cache : [];
  /* 深拷贝快照：否则导出对象与运行中的 settings / 词库共用引用，之后任何修改都会污染已导出的备份 */
  const snap = x => { try { return JSON.parse(JSON.stringify(x)); } catch (e) { return x; } };
  const data = {
    app: 'inkread', version: 3, kind: 'full', exportedAt: new Date().toISOString(),
    settings: snap(IR.settings.data), vocab: snap(vocab), vocabTombstones: snap(tombs), books: snap(books || []), cloud: cloud
  };
  const filename = 'inkladder-backup-' + IR.fmtDate(Date.now()) + '.json';
  const saved = await IR._saveBackupJson(data, filename, { compact: true });
  if (!saved || !saved.ok) {
    IR.toast('全量备份保存失败：' + ((saved && saved.error) || '未知错误'), 'err');
    return null;
  }
  if (saved.via === 'store') {
    IR.toast(`全量备份已保存到：${saved.path}（${(books || []).length} 本书 · ${vocab.length} 个词）`, 'ok');
  } else {
    IR.toast(`全量备份已导出：${(books || []).length} 本书 · ${vocab.length} 个词 · 全部设置与配置`, 'ok');
  }
  return data;
};

/* 备份 / 配置 JSON 落盘：优先写到软件存档目录下的 backups/（与设置、书本、词库同一目录），
   只有纯 file:// 或无本地服务时才回退到浏览器下载 / 原生下载。 */
IR._saveBackupJson = async (obj, filename, opts) => {
  const text = opts && opts.compact ? JSON.stringify(obj) : JSON.stringify(obj, null, 1);
  if (IR.filestore && typeof IR.filestore.writeBackup === 'function') {
    let r = null;
    try { r = await IR.filestore.writeBackup(filename, text); }
    catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    if (r && r.ok) return { ok: true, path: r.path || ('backups/' + filename), via: 'store' };
    /* 存档目录能用但写入失败（无权限 / 路径异常）时直接报错，不静默改存到 Downloads */
    if (r && !r.unavailable) return { ok: false, error: r.error || '写入存档目录失败' };
  }
  if (IR.shell && IR.shell.canSave) {
    try {
      const r = await IR.shell.saveText(filename, 'application/json', text);
      if (r && r.ok) return { ok: true, path: r.path || filename, via: 'native' };
      return { ok: false, error: (r && r.error) || '保存失败' };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  }
  const blob = new Blob([text], { type: 'application/json' });
  const a = IR.el('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return { ok: true, path: filename, via: 'download' };
};

/* ---------- 仅配置（设置 + 翻译接口 Key）：换端只需替换这个文件 ---------- */
IR.exportConfig = async () => {
  const data = {
    app: 'inkread', version: 2, kind: 'config', exportedAt: new Date().toISOString(),
    settings: JSON.parse(JSON.stringify(IR.settings.data))
  };
  const saved = await IR._saveBackupJson(data, 'inkladder-config-' + IR.fmtDate(Date.now()) + '.json');
  if (!saved || !saved.ok) {
    IR.toast('配置导出失败：' + ((saved && saved.error) || '未知错误'), 'err');
    return null;
  }
  if (saved.via === 'store') IR.toast(`配置已保存到：${saved.path}`, 'ok');
  else IR.toast('配置已导出（含 API Key 与所有设置）', 'ok');
  return data;
};

IR.downloadJson = (obj, filename, opts) => {
  const text = opts && opts.compact ? JSON.stringify(obj) : JSON.stringify(obj, null, 1);
  /* 原生壳（Android / macOS）：交给宿主写到系统下载目录，不走 <a download> */
  if (IR.shell && IR.shell.canSave) {
    return IR.shell.saveText(filename, 'application/json', text).then(r => {
      if (r && r.ok) { if (r.path) IR.toast('已保存：' + r.path, 'ok'); }
      else IR.toast('保存失败：' + ((r && r.error) || '未知错误'), 'err');
      return r;
    });
  }
  const blob = new Blob([text], { type: 'application/json' });
  const a = IR.el('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
};

/* 把恢复出来的 settings 合并进当前设置（逐家深合并 API 配置） */
IR.mergeSettings = saved => {
  const merged = {
    ...IR.settings.data, ...saved,
    tts: { ...IR.settings.data.tts, ...(saved.tts || {}) },
    reader: { ...IR.settings.data.reader, ...(saved.reader || {}) }
  };
  const api = { ...IR.settings.data.api };
  const savedApi = saved.api || {};
  for (const k in savedApi) {
    const cur = api[k], val = savedApi[k];
    api[k] = (cur && typeof cur === 'object' && !Array.isArray(cur) && val && typeof val === 'object')
      ? { ...cur, ...val } : val;
  }
  merged.api = api;
  IR.settings.data = merged;
  IR.settings.save();
};

/* 恢复后重载页面：保证主题 / 字体 / 接口配置全部生效 */
IR.reloadAfterRestore = msg => {
  IR.toast(msg + '，正在刷新…', 'ok');
  setTimeout(() => location.reload(), 700);
};

/* 导入“仅配置”文件：换端只需这一步 */
IR.importConfig = file => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => {
    try {
      const data = JSON.parse(fr.result);
      if (data.app !== 'inkread' || !data.settings) throw new Error('不是墨阶的配置文件');
      IR.mergeSettings(data.settings);
      IR.reloadAfterRestore('配置已恢复');
      resolve();
    } catch (e) { IR.toast('配置恢复失败：' + e.message, 'err'); reject(e); }
  };
  fr.onerror = () => reject(fr.error);
  fr.readAsText(file);
});

/* 导出词表为 Excel（.xlsx，Excel / WPS 均可打开） */
IR.exportVocabExcel = () => {
  if (typeof XLSX === 'undefined') return IR.toast('Excel 组件未加载，请通过本地服务器打开', 'err');
  const rows = [['单词', '释义', '状态', '来源']];
  for (const e of IR.vocab.cache) {
    rows.push([e.display || e.word, e.meaning || '', IR.vocab.statusText[e.status] || e.status, e.source || '']);
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 18 }, { wch: 40 }, { wch: 10 }, { wch: 14 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '词库');
  const fname = 'inkladder-词库-' + IR.fmtDate(Date.now()) + '.xlsx';
  /* 原生壳（Android / macOS）：XLSX.writeFile 的 <a download> 在 WebView 里不可靠，改成字节交给宿主保存 */
  if (IR.shell && IR.shell.canSave) {
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    IR.shell.saveBytes(fname, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', new Uint8Array(buf)).then(r => {
      if (r && r.ok) { if (r.path) IR.toast('已保存：' + r.path, 'ok'); }
      else IR.toast('保存失败：' + ((r && r.error) || '未知错误'), 'err');
    });
  } else {
    XLSX.writeFile(wb, fname);
  }
  IR.toast('已导出 ' + IR.vocab.cache.length + ' 个单词', 'ok');
};

/* 导入备份：
   · v3 全量备份：书籍（含图片/进度/分组/统计）、词库、设置、云同步配置全部覆盖恢复，并重建本机磁盘存档
   · v2 / 旧版备份（只有词库+设置）：继续兼容，只恢复词库与设置
   · kind:'config'：只恢复设置 */
IR.importBackup = file => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = async () => {
    let restoring = false;
    try {
      const data = JSON.parse(fr.result);
      if (!data || data.app !== 'inkread') throw new Error('不是墨阶的备份文件');
      const hasBooks = Array.isArray(data.books);
      const hasVocab = Array.isArray(data.vocab);
      const hasSettings = !!data.settings;
      if (!hasBooks && !hasVocab && !hasSettings) throw new Error('备份文件里没有可恢复的数据');

      if (hasBooks) {
        const nBooks = data.books.length, nVocab = hasVocab ? data.vocab.length : 0;
        if (typeof confirm === 'function' && !confirm(`导入全量备份会覆盖本机当前的书籍、词库、设置与云同步配置，并完整恢复为备份时的状态（${nBooks} 本书 · ${nVocab} 个词）。继续？`)) { resolve(false); return; }
      }

      restoring = true;
      if (IR.filestore) IR.filestore._restoring = true;
      if (IR.cloud) IR.cloud._applying = true;

      /* 1) 书籍：整库覆盖（先清磁盘旧书文件，避免重启后旧书又冒出来） */
      if (hasBooks) {
        try {
          if (IR.filestore && typeof IR.filestore.list === 'function') {
            const files = await IR.filestore.list('books');
            for (const f of files) {
              if (!/\.json$/i.test(f)) continue;
              try { await IR.filestore.removeFile('books/' + f); } catch (e) { /* 忽略单个旧文件 */ }
            }
          }
        } catch (e) { /* 忽略存档目录清理失败 */ }
        await IR.bookStore.clear();
        for (const bk of data.books) {
          if (bk && bk.id) await IR.bookStore.put(bk);
        }
      }

      /* 2) 词库：整库覆盖 */
      if (hasVocab) {
        await IR.vocabStore.clear();
        if (data.vocab.length) await IR.vocabStore.bulkPut(data.vocab);
        if (IR.vocab && typeof IR.vocab.reload === 'function') await IR.vocab.reload();
      }

      /* 3) 设置（含主题、快捷键、翻译接口 Key、AI 模型、书架分组、阅读日志等）；存档目录保留本机路径 */
      if (hasSettings) {
        const curDir = (IR.settings.data && IR.settings.data.storageDir) || '';
        const saved = Object.assign({}, data.settings, { storageDir: curDir || data.settings.storageDir || '' });
        IR.mergeSettings(saved);
      }

      /* 4) 云同步配置与 OAuth 凭据 */
      if (data.cloud && IR.cloud && typeof IR.cloud.importData === 'function') {
        try { IR.cloud.importData(data.cloud); } catch (e) { /* 忽略云配置恢复失败 */ }
      }

      /* 5) 重建本机磁盘存档：设置 / 词库 / 删除墓碑 / 每本书 */
      try {
        const fsx = IR.filestore;
        if (fsx && typeof fsx.write === 'function' && fsx.ready) {
          if (hasVocab) {
            const vTxt = JSON.stringify(data.vocab, null, 1);
            await fsx.write('vocab.json', vTxt);
            if (typeof fsx.csvVocab === 'function') await fsx.write('vocab.csv', fsx.csvVocab(data.vocab));
            fsx._lastDiskText = vTxt;
          }
          if (Array.isArray(data.vocabTombstones)) {
            await fsx.write('vocab-tombstones.json', JSON.stringify(data.vocabTombstones));
          } else if (hasBooks) {
            await fsx.write('vocab-tombstones.json', '[]');
          }
          if (hasSettings && typeof fsx.configFile === 'function') {
            await fsx.writeJson('settings.json', fsx.configFile());
          }
        }
      } catch (e) { /* 存档目录不可用时只恢复本机 IndexedDB / localStorage */ }

      if (IR.filestore) IR.filestore._restoring = false;
      if (IR.cloud) IR.cloud._applying = false;
      restoring = false;

      if (hasBooks) {
        try {
          if (IR.filestore && IR.filestore.ready && typeof IR.filestore.saveBook === 'function') {
            for (const bk of data.books) { if (bk && bk.id) await IR.filestore.saveBook(bk); }
          }
        } catch (e) { /* 忽略单本写盘失败 */ }
      }
      try { if (IR.reader && typeof IR.reader.initShelf === 'function') await IR.reader.initShelf(); } catch (e) { /* 忽略 */ }

      const nBooks = hasBooks ? data.books.length : 0;
      const nVocab = hasVocab ? data.vocab.length : 0;
      if (hasBooks) {
        IR.reloadAfterRestore(`恢复完成：${nBooks} 本书 + ${nVocab} 个词 + 全部设置与配置`);
      } else if (hasSettings) {
        IR.reloadAfterRestore(`恢复完成：${nVocab} 个单词 + 全部设置`);
      } else {
        IR.toast(`恢复完成：${nVocab} 个单词`, 'ok');
      }
      resolve(true);
    } catch (e) {
      if (restoring) {
        if (IR.filestore) IR.filestore._restoring = false;
        if (IR.cloud) IR.cloud._applying = false;
      }
      IR.toast('恢复失败：' + ((e && e.message) || e), 'err');
      reject(e);
    }
  };
  fr.onerror = () => reject(fr.error);
  fr.readAsText(file);
});
