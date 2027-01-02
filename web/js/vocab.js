/* 墨阶 InkLadder — 词库页面（导入 / 筛选 / 批量操作 / 导出 / 全量备份） */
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

  /* ---------- 来源展示：内部仍保存 reader / inkread-plugin 等原始值，界面显示平台友好名 + 悬浮详情 ---------- */
  platformLabel() {
    const p = (IR.shell && IR.shell.platform) ? String(IR.shell.platform).toLowerCase() : '';
    if (p === 'android') return 'Android';
    if (p === 'mac') return 'MAC';
    if (window.chrome && window.chrome.webview) return 'PC';
    if (window.chrome && window.chrome.runtime && window.chrome.runtime.id && /^chrome-extension:/i.test(location.protocol)) return 'Plugin';
    return 'Web';
  },
  sourceLabel(e) {
    const s = String((e && e.source) || 'reader');
    if (/plugin/i.test(s)) return 'Plugin';
    if (s === 'reader') return this.platformLabel();
    if (s === '导入' || s === '批量') return s;
    return s;
  },
  sourceTitle(e) {
    const s = String((e && e.source) || 'reader');
    if (s === 'reader') {
      const parts = [];
      if (e.originBook) parts.push('《' + e.originBook + '》');
      if (e.originChapter) parts.push(e.originChapter);
      return '来自阅读器' + (parts.length ? ' · ' + parts.join(' · ') : '');
    }
    if (/plugin/i.test(s)) return '来自浏览器插件' + (e.originUrl ? ' · ' + e.originUrl : '');
    if (s === '导入') return '来自导入词表';
    if (s === '批量') return '批量标记加入';
    return '来源：' + s;
  },

  /* opts: { locked, source, origin:{ book, chapter, url, bi } } */
  async mark(word, display, status, meaning, opts) {
    const now = Date.now();
    const old = await IR.vocabStore.get(word);
    const locked = opts && opts.locked != null ? !!opts.locked : !!(old && old.meaningLocked);
    const entry = {
      word,
      display: display || (old && old.display) || word,
      meaning: meaning != null && meaning !== '' ? meaning : (old && old.meaning) || '',
      status,
      source: (old && old.source) || (opts && opts.source) || 'reader',
      updatedAt: now,
      addedAt: (old && old.addedAt) || now
    };
    if (old) {
      for (const k of ['originBook', 'originChapter', 'originUrl', 'originBi']) {
        if (old[k] != null) entry[k] = old[k];
      }
    }
    const org = opts && opts.origin;
    if (org) {
      if (org.book) entry.originBook = org.book;
      if (org.chapter) entry.originChapter = org.chapter;
      if (org.url) entry.originUrl = org.url;
      if (org.bi != null) entry.originBi = org.bi;
    }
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

  /* 释义回填：仅当词条存在且释义为空时写入（词典/翻译结果回存词表，不覆盖已有内容）。 */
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

  /* 直接写入完整释义（保留原状态/来源/出处；内容没变不重复写库）
     opts.locked=true 表示用户点「覆盖」明确钉住的释义：之后点词不再自动并入旧释义 */
  async setMeaning(word, meaning, display, opts) {
    const m = String(meaning || '').trim();
    if (!m) return null;
    const old = await IR.vocabStore.get(word);
    const same = old && String(old.meaning || '').trim() === m;
    const wantLocked = opts && opts.locked != null ? !!opts.locked : !!(old && old.meaningLocked);
    if (same && (!!(old && old.meaningLocked)) === wantLocked) return m;
    const o = Object.assign({}, opts || {}, { locked: wantLocked });
    await this.mark(word, display || (old && old.display) || word, old ? old.status : 'new', m, o);
    return m;
  },

  /* 追加新释义：保留原有释义，新意思单独一行并入（同一意思不重复追加） */
  async addMeaning(word, meaning, display, opts) {
    const sense = String(meaning || '').trim();
    if (!sense) return null;
    const old = await IR.vocabStore.get(word);
    const cur = old && old.meaning ? String(old.meaning).trim() : '';
    const merged = this.mergeMeanings(cur, sense);
    if (merged === cur) return cur;
    return this.setMeaning(word, merged, display, opts);
  },

  /* 批量标记：一次事务写入 + 重建 statusMap */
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

  /* 批量移除 */
  async bulkRemove(words) {
    await Promise.all(words.map(w => IR.vocabStore.remove(w)));
    await this.reload();
  },

  /* ---------- 页面挂载 ---------- */
  mount(mountEl) {
    mountEl.innerHTML = `
      <div class="vocab-toolbar">
        <button class="btn btn-primary" data-act="import">导入词表</button>
        <button class="btn btn-ghost" data-act="export-xlsx">导出词表</button>
        <div class="vocab-tabs" data-role="tabs"></div>
        <input class="input vocab-search" data-role="search" placeholder="搜索单词…">
      </div>
      <div class="vocab-meta" data-role="meta"></div>
      <div class="vocab-table">
        <div class="vrow vhead">
          <span class="v-chk"><input type="checkbox" data-check-all title="全选 / 取消全选当前列表" aria-label="全选当前列表"></span>
          <span>单词</span><span>释义</span><span>状态</span><span>来源</span><span>操作</span>
        </div>
        <div data-role="rows"></div>
      </div>
      <div class="batch-bar" data-role="batch" hidden>
        <span>已选 <b data-role="selcount">0</b> 个</span>
        <button class="btn btn-sm st-learning" data-bulk="learning">标为在学</button>
        <button class="btn btn-sm st-known" data-bulk="known">标为已学</button>
        <button class="btn btn-sm btn-danger" data-bulk="del">移除所选</button>
        <button class="btn btn-sm btn-ghost" data-bulk="clear">取消选择</button>
      </div>
      <button class="btn btn-sm vocab-top" type="button" data-role="top" title="回到顶部" aria-label="回到顶部" hidden>↑ 顶部</button>`;
    const st = {
      mountEl, filter: 'all', query: '', selected: new Set(),
      rowsEl: IR.$('[data-role="rows"]', mountEl),
      metaEl: IR.$('[data-role="meta"]', mountEl),
      tabsEl: IR.$('[data-role="tabs"]', mountEl),
      searchEl: IR.$('[data-role="search"]', mountEl),
      batchEl: IR.$('[data-role="batch"]', mountEl),
      topEl: IR.$('[data-role="top"]', mountEl),
      selectAllEl: IR.$('[data-check-all]', mountEl),
      rendered: 0, filtered: []
    };
    mountEl._state = st;

    st.tabsEl.innerHTML = ['all', 'known', 'learning', 'new'].map(f =>
      `<button class="chip chip-btn${f === 'all' ? ' active' : ''}" data-f="${f}">${{ all: '全部', known: '已学', learning: '在学', new: '生词' }[f]}</button>`).join('');
    st.tabsEl.addEventListener('click', e => {
      const b = e.target.closest('[data-f]');
      if (!b) return;
      const changed = st.filter !== b.dataset.f;
      st.filter = b.dataset.f;
      if (changed) st.selected.clear();
      IR.$$('.chip', st.tabsEl).forEach(c => c.classList.toggle('active', c === b));
      this.renderList(st);
    });
    st.searchEl.addEventListener('input', IR.debounce(() => { st.query = st.searchEl.value.trim().toLowerCase(); this.renderList(st); }, 150));
    mountEl.addEventListener('click', e => {
      const act = e.target.closest('[data-act]');
      if (!act) return;
      if (act.dataset.act === 'import') this.openImportModal();
      if (act.dataset.act === 'export-xlsx') this.openExportModal();
    });
    mountEl.addEventListener('change', e => {
      const all = e.target.closest('[data-check-all]');
      if (!all) return;
      st.filtered.forEach(entry => {
        if (all.checked) st.selected.add(entry.word); else st.selected.delete(entry.word);
      });
      IR.$$('[data-check]', st.rowsEl).forEach(chk => {
        const word = chk.closest('[data-w]').dataset.w;
        const on = st.selected.has(word);
        chk.checked = on;
        chk.closest('[data-w]').classList.toggle('row-selected', on);
      });
      this._syncBatch(st);
    });
    /* 行内操作（点击单词发音 / 状态按钮 / 删除 / 复选框） */
    st.rowsEl.addEventListener('click', async e => {
      const wordEl = e.target.closest('.v-word');
      if (wordEl) {
        const w = wordEl.dataset.say || wordEl.textContent.trim();
        if (w) IR.tts.speak(w);
        return;
      }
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
    st.rowsEl.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const wordEl = e.target.closest('.v-word');
      if (!wordEl) return;
      e.preventDefault();
      const w = wordEl.dataset.say || wordEl.textContent.trim();
      if (w) IR.tts.speak(w);
    });
    st.rowsEl.addEventListener('change', e => {
      const chk = e.target.closest('[data-check]');
      if (!chk) return;
      const word = chk.closest('[data-w]').dataset.w;
      if (chk.checked) st.selected.add(word); else st.selected.delete(word);
      chk.closest('[data-w]').classList.toggle('row-selected', chk.checked);
      this._syncBatch(st);
    });
    /* 批量操作条（固定在底部，滚到列表深处也能直接操作） */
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
    /* 回到顶部 */
    const syncTop = () => {
      const page = IR.$('#page-vocab');
      const active = !!(page && page.classList.contains('active'));
      st.topEl.hidden = !(active && (window.scrollY || 0) > 240);
    };
    window.addEventListener('scroll', syncTop, { passive: true });
    st.topEl.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    st._syncTop = syncTop;
    /* 无限滚动 */
    const io = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && st.rendered < st.filtered.length) this._appendRows(st);
    }, { rootMargin: '400px' });
    const sentinel = IR.el('div', { class: 'pager-hint' });
    st.rowsEl.parentNode.appendChild(sentinel);
    io.observe(sentinel);
    this.renderList(st);
    syncTop();
  },

  renderList(st) {
    st.filtered = this.cache.filter(e =>
      (st.filter === 'all' || e.status === st.filter) &&
      (!st.query || e.word.includes(st.query)));
    st.rendered = 0;
    st.rowsEl.innerHTML = '';
    const counts = { all: this.cache.length, known: 0, learning: 0, new: 0 };
    for (const e of this.cache) if (counts[e.status] != null) counts[e.status]++;
    st.metaEl.textContent = `词库 ${counts.all} 词 · 已学 ${counts.known} · 在学 ${counts.learning} · 生词 ${counts.new}` +
      (st.query ? ` · 匹配 ${st.filtered.length}` : '');
    if (!st.filtered.length) {
      const msg = st.query ? '没有匹配的单词'
        : st.filter === 'all' ? '词库还是空的，点上方「导入词表」开始'
        : `还没有标记为「${this.statusText[st.filter] || st.filter}」的单词`;
      st.rowsEl.innerHTML = `<div class="vocab-empty">${IR.esc(msg)}</div>`;
    } else {
      this._appendRows(st);
    }
    this._syncBatch(st);
  },

  _syncBatch(st) {
    IR.$('[data-role="selcount"]', st.batchEl).textContent = st.selected.size;
    st.batchEl.hidden = st.selected.size === 0;
    const all = st.selectAllEl;
    if (all) {
      const total = st.filtered.length;
      let hit = 0;
      for (const e of st.filtered) if (st.selected.has(e.word)) hit++;
      all.disabled = total === 0;
      all.checked = total > 0 && hit === total;
      all.indeterminate = hit > 0 && hit < total;
    }
    if (st._syncTop) setTimeout(st._syncTop, 0);
  },

  _appendRows(st) {
    const CH = 150;
    const frag = document.createDocumentFragment();
    const end = Math.min(st.rendered + CH, st.filtered.length);
    for (let i = st.rendered; i < end; i++) {
      const e = st.filtered[i];
      const row = IR.el('div', { class: 'vrow' + (st.selected.has(e.word) ? ' row-selected' : ''), 'data-w': e.word });
      const srcLabel = this.sourceLabel(e), srcTip = this.sourceTitle(e);
      row.innerHTML = `
        <span class="v-chk"><input type="checkbox" data-check ${st.selected.has(e.word) ? 'checked' : ''} aria-label="选择 ${IR.esc(e.display || e.word)}"></span>
        <span class="v-word" data-say="${IR.esc(e.display || e.word)}" role="button" tabindex="0" title="点击发音">${IR.esc(e.display || e.word)}</span>
        <span class="v-meaning" title="${IR.esc(String(e.meaning || '').replace(/\\r\\n|\\n|\\r/g, ' ').replace(/\r?\n/g, ' '))}">${IR.escLines(e.meaning || '—')}</span>
        <span class="chip st-${e.status}">${this.statusText[e.status] || e.status}</span>
        <span class="v-src" title="${IR.esc(srcTip)}">${IR.esc(srcLabel)}</span>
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
          <button class="chip btn-ghost" data-tab="paste">粘贴导入</button>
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
            <option value="new">生词</option>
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
        summary.innerHTML = `解析到 <b>${parsed.length}</b> 个单词` + (dup ? `，其中 <b>${dup}</b> 个已在词库` : '') + `，将标记为「<b>${IR.vocab.statusText[statusSel.value] || statusSel.value}</b>」`;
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
            const text = this._xlsxToVocabText(wb);
            parsed = IR.importers.parseVocabLines(text);
          } else {
            const buf = await f.arrayBuffer();
            const text = new TextDecoder(IR.importers.detectEncoding(new Uint8Array(buf))).decode(buf);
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

  /* Excel → 词表文本：自动识别表头（单词/释义/状态/来源），兼容本软件导出的完整词表与普通两列表格 */
  _xlsxToVocabText(wb) {
    const SHEET_NAMES = ['单词表', '词库', '背默表'];
    let sheet = null;
    for (const n of SHEET_NAMES) if (wb.Sheets[n]) { sheet = wb.Sheets[n]; break; }
    if (!sheet) sheet = wb.Sheets[wb.SheetNames[0]];
    if (!sheet) return '';
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    if (!rows.length) return '';
    let header = -1, ci = { word: 0, meaning: 1 };
    const norm = v => String(v == null ? '' : v).trim().toLowerCase();
    for (let i = 0; i < Math.min(5, rows.length); i++) {
      const r = rows[i] || [];
      const wi = r.findIndex(c => /^(单词|word|英文|vocabulary)$/.test(norm(c)));
      if (wi >= 0) {
        header = i;
        ci = { word: wi, meaning: r.findIndex(c => /^(释义|中文|meaning|翻译)$/.test(norm(c))) };
        break;
      }
    }
    if (header < 0 && rows[0] && /^(单词|word)$/.test(norm(rows[0][0]))) header = 0;
    const lines = [];
    for (let i = header >= 0 ? header + 1 : 0; i < rows.length; i++) {
      const r = rows[i] || [];
      const w = String(r[ci.word] == null ? '' : r[ci.word]).trim();
      if (!w || /^(单词|word)$/i.test(w)) continue;
      const m = ci.meaning >= 0 ? String(r[ci.meaning] == null ? '' : r[ci.meaning]).replace(/\s*\n\s*/g, '；').trim() : '';
      lines.push(m ? w + '\t' + m : w);
    }
    return lines.join('\n');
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
  },

  /* ---------- 导出词表：按“已勾选 > 当前状态筛选 > 全部”确定范围；支持多种格式 ---------- */
  exportScope(st) {
    const all = this.cache.slice();
    if (st && st.selected && st.selected.size) {
      return { entries: all.filter(e => st.selected.has(e.word)), desc: `已勾选 ${st.selected.size} 个单词` };
    }
    if (st && st.filter && st.filter !== 'all') {
      const list = all.filter(e => e.status === st.filter);
      return { entries: list, desc: `当前筛选「${this.statusText[st.filter] || st.filter}」共 ${list.length} 个` };
    }
    return { entries: all, desc: `全部词库 ${all.length} 个` };
  },
  _singleLineMeaning(meaning) {
    return String(meaning || '').replace(/\\r\\n|\\n|\\r/g, '；').replace(/\r?\n/g, '；').replace(/\s+/g, ' ').trim();
  },
  _isSingleWord(e) {
    return /^[A-Za-z]+(?:[-'][A-Za-z]+)*$/.test(String((e && e.word) || '').trim());
  },
  openExportModal() {
    const st = IR.$('#vocabMount') && IR.$('#vocabMount')._state;
    const scope = this.exportScope(st);
    const eligible = scope.entries.filter(e => this._isSingleWord(e)).length;
    const fmtInfo = {
      bbdc: { name: '不背单词 TXT', desc: '每行一个纯英文单词，自动过滤词组；不背单词要求成功识别不少于 20 个单词。' },
      momo: { name: '默默记单词 TXT', desc: '每行「单词 + 释义」（Tab 分隔，释义压成单行），适合支持释义的背单词导入。' },
      'excel-dictation': { name: 'Excel 背默格式', desc: '生成「背默表」和「默写纸」两个工作表，含单词、释义和空白默写栏，可直接打印。' },
      'excel-full': { name: 'Excel 完整词表', desc: '包含单词、释义、状态、来源四列，可再次导入本软件。' }
    };
    IR.modal.open(`
      <h3>导出词表 <button class="btn btn-sm btn-ghost modal-close" data-x>✕ 关闭</button></h3>
      <div class="modal-body">
        <div class="export-scope" data-export-scope>导出范围：<b>${IR.esc(scope.desc)}</b></div>
        <div class="export-formats" data-export-formats>
          ${Object.keys(fmtInfo).map((id, i) => `
            <label class="export-fmt${i === 0 ? ' selected' : ''}">
              <input type="radio" name="exportFmt" value="${id}" data-export-fmt ${i === 0 ? 'checked' : ''}>
              <span class="export-fmt-main"><b>${fmtInfo[id].name}</b><i>${fmtInfo[id].desc}</i></span>
            </label>`).join('')}
        </div>
        <div class="import-summary" data-export-note></div>
        <div class="modal-foot">
          <button class="btn btn-ghost" data-x>取消</button>
          <button class="btn btn-primary" data-export-go disabled>导出</button>
        </div>
      </div>`, box => {
      const goBtn = IR.$('[data-export-go]', box);
      const note = IR.$('[data-export-note]', box);
      const sync = () => {
        const sel = IR.$('[data-export-fmt]:checked', box);
        const fmt = sel ? sel.value : '';
        IR.$$('.export-fmt', box).forEach(l => l.classList.toggle('selected', l.querySelector('input').checked));
        if (!scope.entries.length) {
          note.innerHTML = '<span style="color:var(--danger)">当前范围内没有可导出的单词。</span>';
          goBtn.disabled = true;
          return;
        }
        if (fmt === 'bbdc' && eligible < 20) {
          note.innerHTML = `<span style="color:var(--danger)">不背单词要求至少 20 个可识别的纯单词；当前只有 <b>${eligible}</b> 个（词组不计入），请多勾选一些单词或改选其它格式。</span>`;
          goBtn.disabled = true;
          return;
        }
        if (fmt === 'bbdc') note.innerHTML = `将导出 <b>${eligible}</b> 个纯英文单词（共 ${scope.entries.length} 个词条，词组已自动跳过）。`;
        else note.innerHTML = `将导出 <b>${scope.entries.length}</b> 个词条。`;
        goBtn.disabled = false;
      };
      box.addEventListener('change', e => { if (e.target.closest('[data-export-fmt]')) sync(); });
      box.addEventListener('click', e => {
        if (e.target.closest('[data-x]')) { IR.modal.close(); return; }
        if (e.target.closest('[data-export-go]')) {
          const sel = IR.$('[data-export-fmt]:checked', box);
          if (!sel) return;
          IR.modal.close();
          this._doExport(scope.entries, sel.value);
        }
      });
      sync();
    });
  },
  async _saveBytes(filename, mime, bytes) {
    if (IR.shell && IR.shell.canSave) {
      try {
        const r = await IR.shell.saveBytes(filename, mime, bytes);
        if (r && r.ok) { if (r.path) IR.toast('已保存：' + r.path, 'ok'); else IR.toast('已导出：' + filename, 'ok'); }
        else IR.toast('保存失败：' + ((r && r.error) || '未知错误'), 'err');
        return r;
      } catch (e) { IR.toast('保存失败：' + ((e && e.message) || e), 'err'); return { ok: false, error: String(e) }; }
    }
    const blob = new Blob([bytes], { type: mime });
    const a = IR.el('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return { ok: true, path: filename, via: 'download' };
  },
  async _doExport(entries, fmt) {
    if (!entries.length) return;
    const stamp = IR.fmtDate(Date.now());
    const enc = new TextEncoder();
    if (fmt === 'bbdc') {
      const words = entries.filter(e => this._isSingleWord(e)).map(e => e.word);
      if (words.length < 20) {
        return IR.toast(`不背单词至少需要 20 个可识别的纯单词（当前 ${words.length} 个，词组不计入）`, 'err');
      }
      const text = words.join('\r\n') + '\r\n';
      const r = await this._saveBytes('inkladder-不背单词-' + stamp + '.txt', 'text/plain;charset=utf-8', enc.encode(text));
      if (r && r.ok) IR.toast(`已导出 ${words.length} 个单词（不背单词 TXT）`, 'ok');
      return;
    }
    if (fmt === 'momo') {
      const text = entries.map(e => {
        const m = this._singleLineMeaning(e.meaning);
        return (e.display || e.word) + (m ? '\t' + m : '');
      }).join('\r\n') + '\r\n';
      const r = await this._saveBytes('inkladder-默默记单词-' + stamp + '.txt', 'text/plain;charset=utf-8', enc.encode(text));
      if (r && r.ok) IR.toast(`已导出 ${entries.length} 个单词（默默记单词 TXT）`, 'ok');
      return;
    }
    if (typeof XLSX === 'undefined') return IR.toast('Excel 组件未加载，请通过本地服务器打开', 'err');
    const wb = XLSX.utils.book_new();
    if (fmt === 'excel-dictation') {
      const rows = [['序号', '单词', '释义', '默写']];
      entries.forEach((e, i) => rows.push([i + 1, e.display || e.word, this._singleLineMeaning(e.meaning), '']));
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 7 }, { wch: 20 }, { wch: 46 }, { wch: 24 }];
      XLSX.utils.book_append_sheet(wb, ws, '背默表');
      const paper = [['序号', '释义提示', '默写单词']];
      entries.forEach((e, i) => paper.push([i + 1, this._singleLineMeaning(e.meaning) || '（无释义）', '']));
      const ws2 = XLSX.utils.aoa_to_sheet(paper);
      ws2['!cols'] = [{ wch: 7 }, { wch: 50 }, { wch: 26 }];
      XLSX.utils.book_append_sheet(wb, ws2, '默写纸');
      const fname = 'inkladder-背默-' + stamp + '.xlsx';
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const r = await this._saveBytes(fname, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', new Uint8Array(buf));
      if (r && r.ok) IR.toast(`已导出 ${entries.length} 个单词（Excel 背默格式）`, 'ok');
      return;
    }
    /* excel-full */
    const rows = [['单词', '释义', '状态', '来源']];
    for (const e of entries) {
      rows.push([e.display || e.word, e.meaning || '', this.statusText[e.status] || e.status, this.sourceLabel(e)]);
    }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 18 }, { wch: 40 }, { wch: 10 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, ws, '单词表');
    const fname = 'inkladder-词表-' + stamp + '.xlsx';
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const r = await this._saveBytes(fname, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', new Uint8Array(buf));
    if (r && r.ok) IR.toast(`已导出 ${entries.length} 个单词（Excel 完整词表）`, 'ok');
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

/* 兼容旧入口：导出全部词库为 Excel（完整词表格式） */
IR.exportVocabExcel = async () => {
  const entries = IR.vocab.cache.slice();
  if (typeof XLSX === 'undefined') return IR.toast('Excel 组件未加载，请通过本地服务器打开', 'err');
  await IR.vocab._doExport(entries, 'excel-full');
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

      if (hasBooks) {
        IR.reloadAfterRestore(`恢复完成：${data.books.length} 本书 + ${hasVocab ? data.vocab.length : 0} 个词 + 全部设置与配置`);
      } else if (hasSettings) {
        IR.reloadAfterRestore(`恢复完成：${hasVocab ? data.vocab.length : 0} 个单词 + 全部设置`);
      } else {
        IR.toast(`恢复完成：${hasVocab ? data.vocab.length : 0} 个单词`, 'ok');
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
