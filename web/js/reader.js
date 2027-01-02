/* 墨阶 InkLadder — 阅读器
   书架（封面/信息）+ 电子书导入 + 三色着色 + 点词弹窗
   M2.5：blocks 渲染（含图片）/ 目录 / 翻页·滚动模式 / 全文朗读 / 划词翻译 / 生词清单 */
window.IR = window.IR || {};

const DEMO_TEXT = `Chapter 1 · The Ascent

Emma had spent years nurturing this quiet ambition, and now the summit lay within reach. A strange trepidation crept over her — not fear, but the weight of expectation. She remained undaunted, tightening her grip on the icy rock, one deliberate move at a time, breath steady and heart full of an extraordinary, quiet joy.

Chapter 2 · The Valley Below

The valley below had shrunk to a map; the wind carried the scent of pine and cold stone. Every summit she had conquered seemed, from up here, less a triumph than a promise. The rope hummed against the anchor, resilient and familiar, and she trusted it the way one trusts an old friend who never speaks but always listens.

Chapter 3 · The Gathering Clouds

By noon the clouds gathered like an unruly crowd. She read the sky the way her father had taught her, watching the deliberate shift of light across the ridge. Somewhere far behind her, the world went on with its meetings and its noise, utterly unaware that a woman on a mountainside was learning, again, what her own resilience was worth.`;

/* 阅读器动作图标：内联 SVG（线性、currentColor），段落末尾按钮共用同一套视觉 */
const READER_ICONS = {
  translate: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h9M8.5 3v2M5.8 5c.5 4.2 3 7.6 7.2 9.5M11.5 5c-.8 4.1-3.4 7.4-7.5 9.6"/><path d="M14 20l3.3-8.5L20.6 20M15.2 17.4h4.2"/></svg>',
  speaker: '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.2L11 6.2v11.6l-3.8-3.3H4z"/><path d="M14.5 9a4 4 0 010 6M17 6.5a7.5 7.5 0 010 11"/></svg>'
};

IR.reader = {
  currentBook: null,
  blocks: [],
  rendered: 0,
  mode: 'scroll',   /* scroll | page */
  counts: { total: 0, unknown: 0, learning: 0, known: 0 },
  _seenKeys: new Map(),     /* key → status：生词/在学/已学 按不同单词去重计数 */
  articleEl: null,
  /* 阅读字体栈：内置 6 款本地 woff2（@font-face 见 css/app.css，文件在 web/fonts/）+ 系统字体 */
  READING_FONTS: {
    literata: "'Ink Literata', Georgia, 'Times New Roman', 'Songti SC', 'SimSun', serif",
    lora: "'Ink Lora', Georgia, 'Times New Roman', 'Songti SC', 'SimSun', serif",
    sourceserif: "'Ink Source Serif', Georgia, 'Times New Roman', 'Songti SC', 'SimSun', serif",
    newsreader: "'Ink Newsreader', Georgia, 'Times New Roman', 'Songti SC', 'SimSun', serif",
    ebgaramond: "'Ink EB Garamond', Garamond, Georgia, 'Times New Roman', 'Songti SC', 'SimSun', serif",
    atkinson: "'Ink Atkinson', Verdana, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    serif: "Georgia,'Times New Roman',serif",
    sans: "'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif",
    kai: "KaiTi,STKaiti,serif"
  },
  /* 设置 → 主题 与阅读页 Aa 面板共用的字体分组 */
  FONT_GROUPS: [
    { label: '内置英文阅读字体', items: [
      ['literata', 'Literata · 屏幕长读'],
      ['lora', 'Lora · 温暖书卷'],
      ['sourceserif', 'Source Serif · 清晰现代'],
      ['newsreader', 'Newsreader · 报刊长文'],
      ['ebgaramond', 'EB Garamond · 古典优雅'],
      ['atkinson', 'Atkinson Hyperlegible · 易读无衬线']
    ] },
    { label: '系统字体', items: [
      ['serif', '衬线（Georgia）'],
      ['sans', '无衬线（系统）'],
      ['kai', '楷体']
    ] }
  ],
  fontOptionsHtml(selected) {
    const cur = this.READING_FONTS[selected] ? selected : 'serif';
    return this.FONT_GROUPS.map(g => `<optgroup label="${g.label}">` +
      g.items.map(([v, label]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label}</option>`).join('') +
      '</optgroup>').join('');
  },

  /* ---------- 书架状态 / 分组 / 阅读统计工具 ---------- */
  shelfFilter: 'all',        /* all | __none__ | <groupId> */
  readStateText: { unread: '未读', reading: '在读', done: '已读' },
  tocOpen: false,
  tocTab: 'toc',
  _tocResizeTimer: null,
  _pageJumpEditing: false,
  _pageNumCache: null,
  _readStart: 0,
  _readTimer: null,
  _progTimer: null,

  groups() {
    const s = IR.settings.data;
    s.shelf = s.shelf || {};
    if (!Array.isArray(s.shelf.groups)) s.shelf.groups = [];
    return s.shelf.groups;
  },
  saveGroups() { IR.settings.save(); },
  groupName(id) { const g = this.groups().find(x => x.id === id); return g ? g.name : ''; },
  groupIcon(id) { const g = this.groups().find(x => x.id === id); return g ? (g.icon || '') : ''; },
  /* 可选分组图标（含"无图标"） */
  GROUP_ICONS: ['', '📁', '📚', '🌟', '🧙', '🚀', '🕵️', '🏰', '🌍', '🧠', '🎯', '❤️', '🔍', '🐉', '🌙'],
  /* 词汇等级（按「已学 + 在学」的词汇量计算；下一等级门槛 min 用于显示还差多少词） */
  VOCAB_LEVELS: [
    { lv: 1, name: '启程', band: 'A1', min: 0 },
    { lv: 2, name: '基础', band: 'A2', min: 100 },
    { lv: 3, name: '进阶', band: 'B1', min: 300 },
    { lv: 4, name: '熟练', band: 'B2', min: 700 },
    { lv: 5, name: '高阶', band: 'C1', min: 1500 },
    { lv: 6, name: '精通', band: 'C2', min: 3000 },
    { lv: 7, name: '大师', band: 'C2+', min: 6000 },
    { lv: 8, name: '传奇', band: '∞', min: 10000 }
  ],
  newGroup(name, icon) {
    const now = Date.now();
    const g = {
      id: 'g_' + now.toString(36) + Math.random().toString(36).slice(2, 5),
      name: (name || '').trim() || '未命名分组',
      icon: icon || '', createdAt: now, updatedAt: now
    };
    this.groups().push(g);
    this.saveGroups();
    return g;
  },
  updateGroup(id, name, icon) {
    const g = this.groups().find(x => x.id === id);
    if (!g) return;
    if (name != null && name.trim()) g.name = name.trim();
    if (icon != null) g.icon = icon;
    g.updatedAt = Date.now();
    this.saveGroups();
  },
  removeGroup(id) {
    const i = this.groups().findIndex(x => x.id === id);
    if (i < 0) return;
    this.groups().splice(i, 1);
    const s = IR.settings.data;
    s.shelf = s.shelf || {};
    s.shelf.groupTombs = s.shelf.groupTombs || {};
    s.shelf.groupTombs[id] = Date.now();
    this.saveGroups();
    IR.bookStore.getAll().then(books => {
      books.filter(b => b.grpId === id).forEach(b => { b.grpId = ''; IR.bookStore.put(b); });
      if (this.shelfFilter === id) this.shelfFilter = 'all';
      this.initShelf();
    });
  },
  /* 新建 / 编辑分组弹窗（可选图标、可删除；opts.assignTo 表示建好后把某本书移入） */
  openGroupDialog(mode, groupId, opts) {
    const R = this;
    opts = opts || {};
    const g = mode === 'edit' ? this.groups().find(x => x.id === groupId) : null;
    if (mode === 'edit' && !g) return;
    let picked = g ? (g.icon || '') : (opts.icon || '');
    const iconHtml = R.GROUP_ICONS.map(ic =>
      `<button class="icon-opt${(ic || '') === picked ? ' active' : ''}" data-ic="${IR.esc(ic)}">${ic || '无'}</button>`).join('');
    IR.modal.open(`
      <h3 style="margin-top:0">${mode === 'edit' ? '编辑分组' : '新建分组'}</h3>
      <div class="bd-row"><span>名称</span><input class="input" data-gname value="${g ? IR.esc(g.name) : ''}" placeholder="例如：奇幻小说 / 待读清单" style="flex:1"></div>
      <div class="bd-row" style="align-items:flex-start"><span>图标</span><div class="icon-grid" data-icons>${iconHtml}</div></div>
      <div class="modal-foot">
        <button class="btn btn-primary" data-gsave>保存</button>
        ${mode === 'edit' ? '<button class="btn btn-sm btn-danger" data-gdel>删除分组</button>' : ''}
        <button class="btn btn-ghost" data-gcancel>取消</button>
      </div>`, box => {
      IR.$$('[data-ic]', box).forEach(btn => btn.addEventListener('click', () => {
        picked = btn.dataset.ic;
        IR.$$('[data-ic]', box).forEach(b => b.classList.toggle('active', b === btn));
      }));
      IR.$('[data-gcancel]', box).addEventListener('click', () => IR.modal.close());
      IR.$('[data-gsave]', box).addEventListener('click', async () => {
        const name = IR.$('[data-gname]', box).value.trim();
        if (!name) return IR.toast('请填写分组名称', 'err');
        if (mode === 'edit') {
          R.updateGroup(g.id, name, picked);
          IR.toast('分组已更新', 'ok');
        } else {
          const ng = R.newGroup(name, picked);
          if (opts.assignTo) await R.assignGroup(opts.assignTo, ng.id);
          IR.toast('分组「' + ng.name + '」已创建', 'ok');
        }
        IR.modal.close();
        R.initShelf();
      });
      const del = IR.$('[data-gdel]', box);
      if (del) del.addEventListener('click', () => {
        if (!confirm('删除分组「' + g.name + '」？组内书籍会回到「未分组」。')) return;
        R.removeGroup(g.id);
        IR.modal.close();
      });
    });
  },
  async assignGroup(bookId, groupId) {
    const b = await IR.bookStore.get(bookId);
    if (!b) return;
    b.grpId = groupId || '';
    await IR.bookStore.put(b);
    this.initShelf();
  },

  /* 阅读状态：手动优先，未手动设置时按进度推断 */
  readStateOf(b) {
    const st = b.readState;
    if (st === 'done' || st === 'reading' || st === 'unread') return st;
    if ((b.progress || 0) >= 0.995) return 'done';
    if ((b.progress || 0) > 0.001 || b.lastOpenedAt) return 'reading';
    return 'unread';
  },
  async setReadState(bookId, state) {
    const b = await IR.bookStore.get(bookId);
    if (!b) return;
    b.readState = state;
    if (state === 'done') { b.progress = 1; b.finishedAt = b.finishedAt || Date.now(); }
    if (state === 'unread') { b.progress = 0; b.finishedAt = 0; }
    if (state === 'reading' && (b.progress || 0) >= 0.995) b.progress = 0.99;
    await IR.bookStore.put(b);
    if (this.currentBook && this.currentBook.id === bookId) {
      Object.assign(this.currentBook, { readState: b.readState, progress: b.progress });
    }
    this.initShelf();
  },

  /* 阅读视图是否真正可见：既要在「阅读」标签页，也要已经打开书（不在书架） */
  _isReaderVisible() {
    const pv = IR.$('#page-reader');
    return !!(pv && pv.classList.contains('active') && !IR.$('#readingView').hidden);
  },
  /* 阅读时长：只在「阅读页可见 + 阅读标签激活 + 页面在前台」时累计，避免挂机/切后台把时间算进去 */
  _isReadingActive() {
    return !!(this.currentBook && this._isReaderVisible() && !document.hidden);
  },
  _startReadTimer(book) {
    if (!book) return;
    if (this._readTimer) return;
    this._readStart = Date.now();
    this._readPendingMs = 0;
    this._readTimer = setInterval(() => {
      /* 兜底：只要任一「前台且正在阅读」条件不成立就立刻结算并停表 */
      if (!this._isReadingActive()) { this._flushRead(); this._stopReadTimer(); return; }
      this._flushRead();
    }, 60000);
  },
  _stopReadTimer() {
    if (this._readTimer) { clearInterval(this._readTimer); this._readTimer = null; }
    this._readStart = 0;
    this._readPendingMs = 0;
  },
  _flushRead() {
    const b = this.currentBook;
    if (!b || !this._readStart) return;
    const now = Date.now();
    /* 用毫秒累计再向下取整秒，避免每次 60 秒取整造成长期少算/多算 */
    const elapsed = Math.max(0, now - this._readStart);
    this._readStart = now;
    this._readPendingMs = (this._readPendingMs || 0) + elapsed;
    const delta = Math.floor(this._readPendingMs / 1000);
    if (delta > 0) {
      this._readPendingMs -= delta * 1000;
      b.readSeconds = (b.readSeconds || 0) + delta;
      this._logRead(delta, b);
    }
    b.lastOpenedAt = now;
    if ((b.progress || 0) >= 0.995) { b.readState = 'done'; b.finishedAt = b.finishedAt || now; }
    else if (!b.readState || b.readState === 'unread') b.readState = 'reading';
    IR.bookStore.put(b);
  },
  /* 进度落库节流：滚动/翻页时只在内存更新，最多每 3 秒写一次 */
  _saveProgressSoon() {
    if (this._progTimer) return;
    this._progTimer = setTimeout(() => {
      this._progTimer = null;
      const b = this.currentBook;
      if (!b) return;
      if ((b.progress || 0) >= 0.995) { b.readState = 'done'; b.finishedAt = b.finishedAt || Date.now(); }
      else if (!b.readState || b.readState === 'unread') b.readState = 'reading';
      IR.bookStore.put(b);
    }, 3000);
  },
  fmtDuration(sec) {
    sec = Math.round(sec || 0);
    if (sec <= 0) return '—';
    if (sec < 60) return sec + ' 秒';
    const m = Math.floor(sec / 60);
    if (m < 60) return m + ' 分钟';
    return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分钟';
  },
  fmtTime(ms) {
    if (!ms) return '—';
    const d = new Date(ms), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  },

  /* ---------- 词汇等级 / 每日阅读记录 / 书架右下角悬浮组件 ---------- */
  _dayKey(ts) {
    const d = new Date(ts == null ? Date.now() : ts), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  },
  _logRead(sec, book) {
    if (!(sec > 0)) return;
    const s = IR.settings.data;
    if (!s.reader) s.reader = {};
    const log = (s.reader.readLog = s.reader.readLog || {});
    const k = this._dayKey();
    const day = log[k] || (log[k] = { sec: 0, books: [] });
    day.sec = (day.sec || 0) + sec;
    if (book && book.id && day.books.indexOf(book.id) < 0) day.books.push(book.id);
    /* 只保留最近 60 天，避免 settings.json 无限膨胀 */
    const keys = Object.keys(log).sort();
    while (keys.length > 60) delete log[keys.shift()];
    IR.settings.save();
  },
  vocabStats() {
    const all = (IR.vocab && Array.isArray(IR.vocab.cache)) ? IR.vocab.cache : [];
    let known = 0, learning = 0, fresh = 0;
    for (const e of all) {
      if (e.status === 'known') known++;
      else if (e.status === 'learning') learning++;
      else fresh++;
    }
    const size = known + learning;          /* 词汇量 = 已学 + 在学（正在掌握/已掌握登记的词） */
    let idx = 0;
    for (let i = 0; i < this.VOCAB_LEVELS.length; i++) if (size >= this.VOCAB_LEVELS[i].min) idx = i;
    const cur = this.VOCAB_LEVELS[idx], next = this.VOCAB_LEVELS[idx + 1] || null;
    const need = next ? Math.max(0, next.min - size) : 0;
    const pct = next ? Math.max(0, Math.min(100, Math.round((size - cur.min) / (next.min - cur.min) * 100))) : 100;
    return { total: all.length, known, learning, fresh, size, cur, next, need, pct };
  },
  recentReading(days) {
    const n = days || 7;
    /* 只统计真实写入的每日阅读日志：旧数据没有日志就保持 0，
       绝不再拿书籍累计 readSeconds 回填到「最后打开那天」（会把整本累计时长错算成一天） */
    const log = (IR.settings.data.reader && IR.settings.data.reader.readLog) || {};
    const books = this._hudBooks || [];
    const base = new Date(); base.setHours(12, 0, 0, 0);
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(base.getTime() - i * 86400000);
      const key = this._dayKey(d.getTime());
      const entry = log[key];
      const sec = Math.max(0, Math.round(Number(entry && entry.sec) || 0));
      const ids = entry && Array.isArray(entry.books) ? entry.books.slice() : [];
      const titles = ids.map(id => { const b = books.find(x => x.id === id); return b ? (b.title || '未命名') : ''; }).filter(Boolean);
      out.push({
        key, sec, titles, isToday: i === 0,
        label: i === 0 ? '今天' : i === 1 ? '昨天' : `${d.getMonth() + 1}/${d.getDate()} ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]}`
      });
    }
    return out;
  },
  /* 悬浮组件内单行用的紧凑时长：保证「时长」一列不换行、不挤进度条 */
  fmtHudDuration(sec) {
    sec = Math.round(sec || 0);
    if (sec <= 0) return '未读';
    if (sec < 60) return sec + ' 秒';
    const m = Math.floor(sec / 60);
    if (m < 60) return m + ' 分钟';
    const h = Math.floor(m / 60), rem = m % 60;
    return rem ? `${h} 小时 ${rem} 分` : `${h} 小时`;
  },
  renderVocabHud() {
    const btn = IR.$('#vocabHudBtn');
    if (!btn) return;
    const st = this.vocabStats();
    const lv = IR.$('#vocabHudLv'), cnt = IR.$('#vocabHudCount');
    if (lv) lv.textContent = 'Lv.' + st.cur.lv;
    if (cnt) cnt.textContent = st.size.toLocaleString();
    btn.title = `词汇量 ${st.size} · Lv.${st.cur.lv} ${st.cur.name}（${st.cur.band}）｜点击查看等级与近期阅读`;
    const pop = IR.$('#vocabHudPop');
    if (pop && !pop.hidden) this.renderVocabHudPop();
  },
  renderVocabHudPop() {
    const pop = IR.$('#vocabHudPop');
    if (!pop) return;
    const st = this.vocabStats();
    const hist = this.recentReading(7);
    const maxSec = Math.max(1, ...hist.map(x => x.sec));
    const weekSec = hist.reduce((sum, x) => sum + x.sec, 0);
    const weekBooks = new Set(hist.flatMap(x => x.titles)).size;
    const rows = hist.map(d => {
      const barW = d.sec > 0 ? Math.max(4, Math.round(d.sec / maxSec * 100)) : 0;
      return `<div class="vh-day${d.isToday ? ' today' : ''}">
        <span class="vh-day-name">${IR.esc(d.label)}</span>
        <div class="vh-day-bar"><i style="width:${barW}%"></i></div>
        <span class="vh-day-time">${IR.esc(this.fmtHudDuration(d.sec))}</span>
      </div>${d.titles.length ? `<div class="vh-day-books" title="${IR.esc(d.titles.join(' · '))}">${IR.esc(d.titles.join(' · '))}</div>` : ''}`;
    }).join('');
    pop.innerHTML = `
      <div class="vh-pop-head"><b>词汇等级与阅读</b><button class="vh-close" type="button" data-vh-close title="关闭">✕</button></div>
      <div class="vh-top">
        <div class="vh-metric"><span class="vh-metric-num">${st.size.toLocaleString()}</span><span class="vh-metric-unit">词汇量</span></div>
        <div class="vh-rating"><span class="vh-rating-badge">Lv.${st.cur.lv} ${IR.esc(st.cur.name)}</span><span class="vh-rating-band">${IR.esc(st.cur.band)}</span></div>
      </div>
      <div class="vh-breakdown">已学 <b>${st.known}</b> · 在学 <b>${st.learning}</b> · 生词本 <b>${st.fresh}</b><span>（词库共 ${st.total} 词）</span></div>
      <div class="vh-progress-box">
        <div class="vh-progress"><i style="width:${st.pct}%"></i></div>
        <div class="vh-next">${st.next ? `距离 <b>Lv.${st.next.lv} ${IR.esc(st.next.name)}（${IR.esc(st.next.band)}）</b> 还差 <b>${st.need}</b> 词` : '已到最高等级 · 继续保持阅读 🎉'}</div>
      </div>
      <div class="vh-hist-head"><b>最近 7 天阅读</b><span>${weekSec > 0 ? `本周 ${this.fmtDuration(weekSec)}${weekBooks ? ' · ' + weekBooks + ' 本' : ''}` : '还没有阅读记录'}</span></div>
      <div class="vh-hist">${rows}</div>`;
  },
  bindVocabHud() {
    const btn = IR.$('#vocabHudBtn'), pop = IR.$('#vocabHudPop');
    if (!btn || !pop) return;
    const close = () => { pop.hidden = true; btn.classList.remove('open'); };
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (pop.hidden) { this.renderVocabHudPop(); pop.hidden = false; btn.classList.add('open'); }
      else close();
    });
    document.addEventListener('click', e => { if (!pop.hidden && !e.target.closest('#vocabHud')) close(); });
    pop.addEventListener('click', e => { if (e.target.closest('[data-vh-close]')) close(); });
    document.addEventListener('ir:vocabchange', () => this.renderVocabHud());
  },

  /* 兼容旧调用 */
  renameGroup(id, name) { this.updateGroup(id, name, undefined); },

  /* ---------- 词频统计 + 阶梯阅读法难度评估 ----------
     口径与阅读着色一致：已标记「已学」= 已知，已标记「在学」= 半知，
     词库里没有的 = 生词。覆盖率按【词次】算（教学法与 SSR/lexile 类指标都用词次覆盖）。 */
  wordStatusOf(word) {
    const map = IR.vocab.statusMap;
    for (const c of IR.lemmas(word)) {
      const st = map && map.get(c);
      if (st) return { key: c, status: st };
    }
    return { key: String(word).toLowerCase(), status: 'unknown' };
  },
  /* 阶梯阅读法档位（可理解输入阈值） */
  levelOf(coverage) {
    if (coverage >= 0.98) return { level: 1, text: '轻松', tier: '自由阅读区', desc: '可理解度 ≥98%：几乎不用查词，适合泛读、提速与保持语感。' };
    if (coverage >= 0.95) return { level: 2, text: '适中', tier: 'i+1 理想区', desc: '可理解度 95–98%：阶梯阅读法的黄金区间，少量生词正好用来扩展词汇。' };
    if (coverage >= 0.90) return { level: 3, text: '偏难', tier: '教学挑战区', desc: '可理解度 90–95%：需要边读边查，建议先攻高频生词再读，或每天只读一小节。' };
    return { level: 4, text: '困难', tier: '挫败区', desc: '可理解度 <90%：远超当前词汇量，建议先读更简单的书，或先把高频生词加入生词本。' };
  },
  async computeBookStats(book) {
    const text = book.text || (book.blocks || []).filter(b => b.t !== 'img').map(b => b.text || '').join(' ');
    const tokens = text.match(/[A-Za-z][A-Za-z'’\-]*/g) || [];
    const uniq = new Map();
    let ut = 0, lt = 0, kt = 0;
    for (const t of tokens) {
      const { key, status } = this.wordStatusOf(t);
      let e = uniq.get(key);
      if (!e) { e = { display: t, count: 0, status }; uniq.set(key, e); }
      e.count++;
      if (status === 'known') kt++;
      else if (status === 'learning') lt++;
      else ut++;
    }
    let uu = 0, lu = 0, ku = 0;
    uniq.forEach(e => { if (e.status === 'known') ku++; else if (e.status === 'learning') lu++; else uu++; });
    const total = tokens.length || 1;
    const coverage = (kt + lt) / total;
    const lv = this.levelOf(coverage);
    /* 高频词：只统计【未学 / 生词本 / 在学】，已学不再进榜；这里的 c 是词次（出现次数） */
    const top = Array.from(uniq.values()).filter(e => e.status !== 'known')
      .sort((a, b) => b.count - a.count).slice(0, 12)
      .map(e => ({ w: e.display, c: e.count, s: e.status }));
    return {
      tokens: tokens.length, unique: uniq.size,
      unknown: uu, learning: lu, known: ku,
      unknownTok: ut, learningTok: lt, knownTok: kt,
      coverage: Math.round(coverage * 1000) / 1000,
      level: lv.level, levelText: lv.text, tier: lv.tier, levelDesc: lv.desc,
      topUnknown: top, at: Date.now(), v: 2
    };
  },
  async refreshBookStats(book) {
    const stats = await this.computeBookStats(book);
    book.stats = stats;
    await IR.bookStore.put(book);
    return stats;
  },

  /* ---------- 书架 ---------- */
  /* 展示进度：优先按段落号换算，顺带修正旧版本按「当前已分页页数」存错的百分比 */
  _bookProgress(b) {
    if (!b) return 0;
    const p = Math.max(0, Math.min(1, +b.progress || 0));
    if (p >= 0.995 || b.readState === 'done') return 1;
    if (typeof b.bi === 'number' && b.bi >= 0 && Array.isArray(b.blocks) && b.blocks.length > 1) {
      return Math.max(0, Math.min(1, b.bi / (b.blocks.length - 1)));
    }
    return p;
  },
  /* 分组文件夹卡（手机桌面式）：占一个书卡位，封面区固定 2×2 四宫格，点开进入分组。
     无论组内几本书都占满四格——不足 4 本的空位留白（这样两本书也是四宫格，不会缩成一格）。 */
  _folderCellHtml(g, books) {
    const slots = books.slice(0, 4).map(b => b.cover
      ? `<img src="${b.cover}" alt="">`
      : `<span class="folder-tile">${IR.esc((b.title || '?').slice(0, 1))}</span>`);
    while (slots.length < 4) slots.push('<span class="folder-tile empty"></span>');
    const previews = slots.join('');
    const avg = books.length ? Math.round(books.reduce((s, b) => s + this._bookProgress(b), 0) / books.length * 100) : 0;
    const st = !books.length ? 'unread'
      : books.some(b => this.readStateOf(b) === 'reading') ? 'reading'
      : books.every(b => this.readStateOf(b) === 'done') ? 'done' : 'unread';
    return `
      <div class="sg-cell folder-cell" data-goto="${g.id}" title="打开分组：${IR.esc(g.name)}">
        <div class="sg-cover folder-cover">
          <div class="folder-icons">${previews}</div>
          ${g.icon ? `<span class="folder-emoji">${g.icon}</span>` : ''}
          <span class="book-state ${st}">${books.length ? this.readStateText[st] : '空'}</span>
          <button class="sg-more" data-folder-menu="${g.id}" title="重命名 / 图标 / 删除">⋯</button>
        </div>
        <div class="sg-title">${IR.esc(g.name)}</div>
        <div class="sg-bar"><i class="st-${st}" style="width:${avg}%"></i></div>
        <div class="sg-pct">${books.length} 本</div>
      </div>`;
  },

  /* 封面宫格（点进分组后看到的那种） */
  _coverCellHtml(b) {
    const st = this.readStateOf(b);
    const pct = Math.round(this._bookProgress(b) * 100);
    const cover = b.cover
      ? `<img class="sg-cover-img" src="${b.cover}" alt="">`
      : `<div class="sg-cover-img book-cover-fallback">${IR.esc((b.title || '?').slice(0, 1))}</div>`;
    return `
      <div class="sg-cell" data-id="${b.id}" title="${IR.esc(b.title)}">
        <div class="sg-cover">
          ${cover}
          <span class="book-state ${st}">${this.readStateText[st]}</span>
          <button class="sg-more" data-detail title="详情 / 分组 / 删除">⋯</button>
        </div>
        <div class="sg-title">${IR.esc(b.title)}</div>
        <div class="sg-bar"><i class="st-${st}" style="width:${pct}%"></i></div>
        <div class="sg-pct">${pct}%</div>
      </div>`;
  },
  _coverGridHtml(books) {
    return `<div class="shelf-grid">${books.map(b => this._coverCellHtml(b)).join('')}</div>`;
  },

  /* 分组内按阅读顺序排列：最近打开/读过的排最前，其次按导入时间 */
  sortByReading(books) {
    return books.slice().sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0) || (b.addedAt || 0) - (a.addedAt || 0));
  },
  async initShelf() {
    const listEl = IR.$('#shelfList');
    const barEl = IR.$('#shelfGroups');
    const books = await IR.bookStore.getAll();
    const groups = this.groups();
    const gids = new Set(groups.map(g => g.id));
    /* 分组未同步到/被删时，书不能从「全部」视图消失：仅展示层按未分组处理，不改写原始 grpId（分组稍后同步到会自动归位） */
    const effGrp = b => (b && b.grpId && gids.has(b.grpId)) ? b.grpId : '';
    books.sort((a, b) => b.addedAt - a.addedAt);
    if (this.shelfFilter !== 'all' && this.shelfFilter !== '__none__' && !gids.has(this.shelfFilter)) this.shelfFilter = 'all';
    this._hudBooks = books;
    this.renderVocabHud();
    IR.$('#shelfEmptyActions').hidden = books.length > 0;

    if (!books.length) {
      barEl.innerHTML = '';
      listEl.className = 'shelf-list';
      listEl.innerHTML = `<div class="book-empty">书架空空如也<br><span style="font-size:.82rem">导入一本英文电子书开始阅读，或点下方按钮先看示例</span></div>`;
      return;
    }

    const counts = { '': books.filter(b => !effGrp(b)).length };
    groups.forEach(g => { counts[g.id] = books.filter(b => effGrp(b) === g.id).length; });

    /* 分组条（保留最初的形态）：全部 / 未分组 / 各分组 / ＋新建 */
    const chip = (val, label) => `<button class="group-chip${this.shelfFilter === val ? ' active' : ''}" data-goto="${IR.esc(val)}">${label}</button>`;
    barEl.innerHTML =
      chip('all', '全部 <b>' + books.length + '</b>') +
      chip('__none__', '未分组 <b>' + counts[''] + '</b>') +
      groups.map(g => chip(g.id, (g.icon ? g.icon + ' ' : '') + IR.esc(g.name) + ' <b>' + counts[g.id] + '</b>')).join('') +
      '<button class="group-new" data-group-new>＋ 新建分组</button>';

    if (this.shelfFilter === 'all') {
      /* 全部视图（手机桌面式）：分组＝文件夹卡（占一个书位，点开进入分组），
         未分组的书像散落的 App 一样直接平铺在同一宫格 */
      const cells = [];
      groups.forEach(g => cells.push(this._folderCellHtml(g, this.sortByReading(books.filter(b => effGrp(b) === g.id)))));
      const un = books.filter(b => !effGrp(b));
      un.forEach(b => cells.push(this._coverCellHtml(b)));
      listEl.className = 'shelf-grid-wrap';
      listEl.innerHTML = cells.length
        ? `<div class="shelf-grid">${cells.join('')}</div>`
        : `<div class="book-empty">书架空空如也<br><span style="font-size:.82rem">导入一本英文电子书开始阅读，或点下方按钮先看示例</span></div>`;
    } else {
      /* 分组视图（含"未分组"）：封面宫格 */
      const g = this.shelfFilter === '__none__' ? null : groups.find(x => x.id === this.shelfFilter);
      const inGroup = this.sortByReading(this.shelfFilter === '__none__'
        ? books.filter(b => !effGrp(b))
        : books.filter(b => effGrp(b) === this.shelfFilter));
      listEl.className = 'shelf-grid-wrap';
      listEl.innerHTML = inGroup.length
        ? this._coverGridHtml(inGroup)
        : `<div class="book-empty">这个分组里还没有书<br><span style="font-size:.82rem">在书籍「详情」里把书移入本组</span></div>`;
      IR.$('#shelfCrumb').innerHTML =
        `<b>${g ? (g.icon ? g.icon + ' ' : '') + IR.esc(g.name) : '未分组'}</b> · ${inGroup.length} 本` +
        (g ? ` <button class="frame-more" data-folder-menu="${g.id}" title="重命名 / 图标 / 删除">⋯</button>` : '');
      IR.$('#shelfCrumb').hidden = false;
    }
    if (this.shelfFilter === 'all' && IR.$('#shelfCrumb')) IR.$('#shelfCrumb').hidden = true;

    /* 交互（事件委托） */
    listEl.onclick = e => {
      const del = e.target.closest('[data-detail]');
      if (del) { e.stopPropagation(); const c = del.closest('[data-id]'); if (c) this.openBookDetail(c.dataset.id); return; }
      const go = e.target.closest('[data-goto]');
      if (go) { this.shelfFilter = go.dataset.goto; this.initShelf(); return; }
      const fm = e.target.closest('[data-folder-menu]');
      if (fm) { e.stopPropagation(); this.openGroupDialog('edit', fm.dataset.folderMenu); return; }
      const cell = e.target.closest('.book-card') || e.target.closest('.sg-cell');
      if (cell) this.openBook(cell.dataset.id);
    };
    listEl.oncontextmenu = e => {
      const cell = e.target.closest('.book-card') || e.target.closest('.sg-cell');
      if (!cell) return;
      e.preventDefault();
      /* 右键分组文件夹卡 → 管理 / 编辑这个分组（重命名 / 图标 / 删除） */
      if (cell.dataset.goto) { this.openGroupDialog('edit', cell.dataset.goto); return; }
      this.openBookDetail(cell.dataset.id);
    };
    barEl.onclick = e => {
      const go = e.target.closest('[data-goto]');
      if (go) { this.shelfFilter = go.dataset.goto; this.initShelf(); return; }
      if (e.target.closest('[data-group-new]')) this.openGroupDialog('new');
    };
    const crumb = IR.$('#shelfCrumb');
    if (crumb) crumb.onclick = e => {
      if (e.target.closest('[data-folder-menu]')) return;
      this.shelfFilter = 'all'; this.initShelf();
    };
  },

  /* ---------- 书籍详情（进度 / 时长 / 状态 / 分组 / 词频难度） ---------- */
  _statsHtml(s) {
    const pct = Math.round((s.coverage || 0) * 1000) / 10;
    return `
      <div class="bd-stat-grid">
        <div class="bd-stat un"><b>${s.unknown.toLocaleString()}</b><span>生词</span></div>
        <div class="bd-stat le"><b>${s.learning.toLocaleString()}</b><span>在学</span></div>
        <div class="bd-stat kn"><b>${s.known.toLocaleString()}</b><span>已学</span></div>
        <div class="bd-stat to"><b>${s.unique.toLocaleString()}</b><span>全书不同词</span></div>
      </div>
      <div class="bd-stat-note">生词 / 在学 / 已学按<b>不同单词</b>计数：同一个词出现 100 次也只算 1 个</div>
      <div class="bd-diff d${s.level}">
        <b>难度：${IR.esc(s.levelText)}</b><span>${IR.esc(s.tier || '')}</span>
      </div>
      <div class="bd-cov">
        <div class="bd-cov-bar"><i class="d${s.level}" style="width:${Math.min(100, pct)}%"></i></div>
        <div class="bd-cov-text">可理解度 <b>${pct}%</b>（已学＋在学的词次占比）· 共 ${s.tokens.toLocaleString()} 词次</div>
      </div>
      <p class="bd-diff-desc">${IR.esc(s.levelDesc || '')}</p>
      <div class="bd-cov-scale">阶梯阅读法：≥98% 自由阅读 · 95–98% i+1 理想 · 90–95% 教学挑战 · &lt;90% 挫败</div>
      ${s.topUnknown && s.topUnknown.length ? `
        <div class="bd-top">
          <div class="bd-top-head">高频词 Top ${s.topUnknown.length}（未学 · 生词本 · 在学，先攻这些收益最大）
            <button class="btn btn-sm" data-add-top>全部加入生词本</button>
          </div>
          <div class="bd-chips">${s.topUnknown.map(t => {
            const tag = t.s === 'learning' ? '在学' : t.s === 'new' ? '生词本' : '';
            return `<span class="bd-chip${tag ? ' ' + t.s : ''}" title="出现 ${t.c} 次${tag ? ' · 已标为' + tag : ''}">${IR.esc(t.w)}<i>×${t.c}</i></span>`;
          }).join('')}</div>
        </div>` : '<div class="bd-top bd-top-none">这本书没有未学 / 在学的词了 —— 全在你的词库里，可以放心读。</div>'}`;
  },
  _renderStats(box, book, force) {
    const el = IR.$('[data-bd-stats]', box);
    if (!el) return;
    const paint = s => { el.innerHTML = s ? this._statsHtml(s) : '<div class="bd-stat-empty">正在统计全书词频…</div>'; };
    if (book.stats && !force) {
      paint(book.stats);
      /* 老版本统计（去重口径 / 高频词口径已变）：重算一次 */
      if (book.stats.v !== 2) { this._renderStats(box, book, true); }
      return;
    }
    paint(null);
    setTimeout(async () => {
      try {
        const s = await this.refreshBookStats(book);
        paint(s);
        IR.toast(`难度统计完成：${s.levelText} · 可理解度 ${Math.round(s.coverage * 100)}%`, 'ok');
        this.initShelf();     /* 让书架上的难度徽标同步 */
      } catch (e) {
        el.innerHTML = '<div class="bd-stat-empty">统计失败：' + IR.esc(e.message) + '</div>';
      }
    }, 30);
  },

  async openBookDetail(id) {
    const b = await IR.bookStore.get(id);
    if (!b) return IR.toast('书本不存在', 'err');
    const R = this;
    const st = this.readStateOf(b);
    const pct = Math.round(this._bookProgress(b) * 100);
    const grpOpts = ['<option value="">（未分组）</option>']
      .concat(this.groups().map(g => `<option value="${g.id}"${b.grpId === g.id ? ' selected' : ''}>${g.icon ? g.icon + ' ' : ''}${IR.esc(g.name)}</option>`))
      .join('');
    IR.modal.open(`
      <div class="bd-head">
        <div class="bd-cover">${b.cover ? `<img src="${b.cover}" alt="">` : `<div class="book-cover-img book-cover-fallback">${IR.esc((b.title || '?').slice(0, 1))}</div>`}</div>
        <div class="bd-info">
          <h3 class="bd-title">${IR.esc(b.title)}</h3>
          <div class="bd-author">${b.author ? IR.esc(b.author) : '未知作者'} · ${IR.esc(b.fmt || '')} · ${(b.wordCount || 0).toLocaleString()} 词</div>
          ${((b.fmt === 'EPUB' || b.fmt === 'MOBI') && !b.imgVer) || (b.blocks || []).some(x => x.t === 'img' && !x.data)
            ? '<div class="bd-legacy-note">旧版导入未保存插图；若本书含图片，重新导入原电子书即可显示（不会影响词库）。</div>' : ''}
          <div class="bd-bar st-${st}"><i style="width:${pct}%"></i></div>
          <div class="bd-prog-line"><span>已读 <b>${pct}%</b></span><span class="bd-state ${st}">${this.readStateText[st]}</span></div>
          <button class="btn btn-primary bd-continue" data-bd-open>继续阅读</button>
        </div>
      </div>
      <div class="bd-row"><span>阅读状态</span>
        <div class="seg" data-bd-seg>
          ${['unread', 'reading', 'done'].map(k =>
            `<button class="seg-btn${st === k ? ' active s-' + k : ''}" data-state="${k}">${this.readStateText[k]}</button>`).join('')}
        </div>
      </div>
      <div class="bd-row"><span>分组</span>
        <select class="input select-sm" data-bd-group>${grpOpts}</select>
        <button class="btn btn-sm btn-ghost" data-bd-newgroup>＋新建</button>
      </div>
      <div class="bd-grid">
        <div class="bd-cell"><span>累计阅读</span><b>${this.fmtDuration(b.readSeconds)}</b></div>
        <div class="bd-cell"><span>最后阅读</span><b>${this.fmtTime(b.lastOpenedAt)}</b></div>
        <div class="bd-cell"><span>加入书架</span><b>${this.fmtTime(b.addedAt)}</b></div>
        <div class="bd-cell"><span>读完时间</span><b>${this.fmtTime(b.finishedAt)}</b></div>
      </div>

      <div class="bd-section">
        <div class="bd-section-head">词汇难度（按你当前的词汇量统计）
          <button class="btn btn-sm btn-ghost" data-bd-restat title="重新扫描全书">重新统计</button>
        </div>
        <div data-bd-stats><div class="bd-stat-empty">正在统计全书词频…</div></div>
      </div>

      <div class="modal-foot bd-foot">
        <button class="btn btn-sm btn-danger" data-bd-del>删除本书</button>
        <button class="btn btn-ghost" data-bd-close>关闭</button>
      </div>`, box => {
      IR.$('[data-bd-close]', box).addEventListener('click', () => IR.modal.close());
      IR.$('[data-bd-open]', box).addEventListener('click', () => { IR.modal.close(); R.openBook(b.id); });
      IR.$('[data-bd-group]', box).addEventListener('change', async e => {
        await R.assignGroup(b.id, e.target.value);
        IR.toast(e.target.value ? '已移入分组「' + R.groupName(e.target.value) + '」' : '已移出分组', 'ok');
      });
      IR.$('[data-bd-newgroup]', box).addEventListener('click', () => R.openGroupDialog('new', null, { assignTo: b.id }));
      IR.$('[data-bd-restat]', box).addEventListener('click', () => R._renderStats(box, b, true));
      /* 阅读状态：一个分段控件搞定（不再一排按钮） */
      IR.$$('[data-bd-seg] .seg-btn', box).forEach(btn => btn.addEventListener('click', async () => {
        const k = btn.dataset.state;
        await R.setReadState(b.id, k);
        IR.$$('[data-bd-seg] .seg-btn', box).forEach(x => {
          x.className = 'seg-btn' + (x === btn ? ' active s-' + k : '');
        });
        IR.toast('已标记为「' + R.readStateText[k] + '」', 'ok');
      }));
      IR.$('[data-bd-del]', box).addEventListener('click', async () => {
        if (!confirm(`删除《${b.title}》？词库标记不受影响。`)) return;
        try {
          await IR.bookStore.remove(b.id);
        } catch (e) {
          IR.toast('删除失败：' + (e.message || e), 'err');
          return;
        }
        IR.modal.close();
        IR.toast('已从书架删除', 'ok');
        R.initShelf();
      });
      /* 高频词一键加入生词本（已在词表里的「生词本 / 在学」不重复处理） */
      box.addEventListener('click', async e => {
        if (!e.target.closest('[data-add-top]')) return;
        const top = ((b.stats && b.stats.topUnknown) || []).filter(t => !t.s || t.s === 'unknown');
        if (!top.length) { IR.toast('这些词都已经在你的词表里了', 'ok'); return; }
        for (const t of top) await IR.vocab.mark(t.w.toLowerCase(), t.w, 'new');
        IR.toast(`已把 ${top.length} 个高频词加入生词本`, 'ok');
        R._renderStats(box, b, true);
      });
      R._renderStats(box, b, false);
    });
  },

  /* ---------- 找书：打开各站点自己的搜索结果页 ---------- */
  FIND_SOURCES: [
    { id: 'gutenberg', name: 'Project Gutenberg（7 万+ 免费公版书）', url: 'https://www.gutenberg.org/ebooks/search/?query={q}' },
    { id: 'standard', name: 'Standard Ebooks（精校公版书）', url: 'https://standardebooks.org/ebooks?query={q}' },
    { id: 'openlibrary', name: 'Open Library（图书信息 / 在线借阅）', url: 'https://openlibrary.org/search?q={q}' },
    { id: 'douban', name: '豆瓣读书（中文书信息与评分）', url: 'https://search.douban.com/book/subject_search?search_text={q}' },
    { id: 'custom', name: '自定义搜索源（自己填 URL 模板）', url: '' }
  ],
  openFindBook() {
    const R = this;
    const s = IR.settings.data;
    s.finder = s.finder || { custom: '', last: 'gutenberg' };
    const opts = R.FIND_SOURCES.map(x =>
      `<option value="${x.id}"${s.finder.last === x.id ? ' selected' : ''}>${x.name}</option>`).join('');
    const curAi = (IR.ai && typeof IR.ai.active === 'function') ? IR.ai.active() : null;
    IR.modal.open(`
      <h3 style="margin-top:0">找书</h3>
      <div class="find-tabs">
        <button type="button" class="find-tab active" data-ftab="site">站点搜索</button>
        <button type="button" class="find-tab" data-ftab="ai">AI 找书</button>
      </div>
      <div data-fpane="site">
        <div class="bd-row"><span>书名 / 作者</span>
          <input class="input" data-fq placeholder="例如：Boundless Salvatore" style="flex:1">
        </div>
        <div class="bd-row"><span>搜索源</span>
          <select class="input select-sm" data-fsrc>${opts}</select>
        </div>
        <div class="bd-row" data-fcustom hidden><span>URL 模板</span>
          <input class="input" data-furl value="${IR.esc(s.finder.custom || '')}" placeholder="https://站点/search?q={q}" style="flex:1">
        </div>
        <p class="settings-note">会直接用<b>系统默认浏览器</b>打开该站点的搜索结果页，找到后下载文件再拖进书架导入。
        下载电子书请遵守当地法律与版权：内置的都是公版书/图书信息站点；
        其他来源（如影子图书馆）分发的是未经授权的副本，没有内置为默认源——可在「自定义搜索源」里填任意站点地址（用 <code>{q}</code> 代表关键词）。</p>
        <div class="modal-foot">
          <button class="btn btn-primary" data-fgo>搜索并打开</button>
          <button class="btn btn-ghost" data-fcancel>取消</button>
        </div>
      </div>
      <div data-fpane="ai" hidden>
        <p class="settings-note">AI 会读取你词库里的<b>已学 / 在学 / 生词本</b>词汇，按 <b>i+1（可理解度 95%–98%）</b>推荐下一本真实存在、能让你进步的英文书；提示词与公版书检索工具（Project Gutenberg / Open Library）都已内置，无需配置 MCP。</p>
        <div class="bd-row"><span>想看的题材</span>
          <input class="input" data-af-genre placeholder="可留空，如：科幻 / 悬疑 / 短篇经典" style="flex:1">
        </div>
        <div class="bd-row"><span>推荐数量</span>
          <select class="input select-sm" data-af-count style="width:110px">
            <option value="3">3 本</option><option value="5" selected>5 本</option><option value="8">8 本</option>
          </select>
          <span class="settings-note" style="margin:0 0 0 auto">当前模型：<b data-af-model>${curAi ? IR.esc(IR.ai.label(curAi)) : '未导入'}</b></span>
        </div>
        ${curAi ? '' : '<p class="settings-note ai-warn">还没有导入大模型：请先到「设置 → 大模型」导入并选中模型，再回来 AI 找书。</p>'}
        <div class="modal-foot" style="margin-top:.5rem;justify-content:flex-start">
          <button class="btn btn-primary" data-af-go ${curAi ? '' : 'disabled'}>AI 推荐下一本书</button>
        </div>
        <div class="api-status" data-af-status></div>
        <div class="ai-rec-list" data-af-results></div>
      </div>`, box => {
      /* ---- 站点搜索（原有功能） ---- */
      const srcSel = IR.$('[data-fsrc]', box);
      const customRow = IR.$('[data-fcustom]', box);
      const syncSrc = () => {
        const isCustom = srcSel.value === 'custom';
        customRow.hidden = !isCustom;
        if (isCustom) IR.$('[data-furl]', box).focus();
      };
      srcSel.addEventListener('change', syncSrc);
      syncSrc();
      IR.$('[data-fcancel]', box).addEventListener('click', () => IR.modal.close());
      const go = () => {
        const q = IR.$('[data-fq]', box).value.trim();
        if (!q) return IR.toast('先输入书名或作者', 'err');
        const src = R.FIND_SOURCES.find(x => x.id === srcSel.value) || R.FIND_SOURCES[0];
        let tpl = src.id === 'custom' ? IR.$('[data-furl]', box).value.trim() : src.url;
        if (!tpl) return IR.toast('请填写 URL 模板（用 {q} 代表关键词）', 'err');
        if (tpl.indexOf('{q}') < 0) tpl += (tpl.indexOf('?') >= 0 ? '&q=' : '?q=') + '{q}';
        s.finder.last = src.id;
        if (src.id === 'custom') s.finder.custom = IR.$('[data-furl]', box).value.trim();
        IR.settings.save();
        const url = tpl.replace('{q}', encodeURIComponent(q));
        try { window.open(url, '_blank'); IR.toast('已在浏览器打开搜索结果', 'ok'); }
        catch (e) { IR.toast('打开失败：' + e.message, 'err'); }
        IR.modal.close();
      };
      IR.$('[data-fgo]', box).addEventListener('click', go);
      IR.$('[data-fq]', box).addEventListener('keydown', e => { if (e.key === 'Enter') go(); });

      /* ---- 标签切换：站点搜索 / AI 找书 ---- */
      IR.$$('[data-ftab]', box).forEach(tab => tab.addEventListener('click', () => {
        IR.$$('[data-ftab]', box).forEach(t => t.classList.toggle('active', t === tab));
        IR.$$('[data-fpane]', box).forEach(p => { p.hidden = p.dataset.fpane !== tab.dataset.ftab; });
      }));

      /* ---- AI 找书 ---- */
      const resultsEl = IR.$('[data-af-results]', box);
      const statusEl = IR.$('[data-af-status]', box);
      const setAfStatus = (cls, text) => {
        statusEl.className = 'api-status' + (cls ? ' ' + cls : '');
        statusEl.textContent = text || '';
      };
      let recs = [];
      const recCardHtml = (r, i) => {
        const badges = [];
        if (r._checking) badges.push('<span class="ai-rec-badge">正在核验公版资源…</span>');
        if (r.gutenberg) badges.push(`<span class="ai-rec-badge ok">Gutenberg #${r.gutenberg.id} · 可免费获取</span>`);
        if (r.openLibrary) badges.push('<span class="ai-rec-badge">Open Library 收录</span>');
        if (r._checked && !r.gutenberg && !r.openLibrary) badges.push('<span class="ai-rec-badge">未匹配到公版资源</span>');
        const tags = (r.tags || []).map(t => `<span class="ai-rec-tag">${IR.esc(t)}</span>`).join('');
        let foot = '';
        if (r._importing) foot += '<button class="btn btn-sm" disabled>正在下载并导入…</button>';
        else if (r._imported) foot += '<span class="api-status ok">已导入书架 ✓</span>';
        else if (r.gutenberg) foot += `<button class="btn btn-sm btn-primary" data-rec-import="${i}">导入公版书到书架</button>`;
        foot += `<button class="btn btn-sm" data-rec-open="${i}">在浏览器搜索</button>`;
        return `<div class="ai-rec-card" data-rec-i="${i}">
          <div class="ai-rec-head"><b>${IR.esc(r.title)}</b>
            <span class="ai-rec-level">${IR.esc(r.level || '')}${r.fit ? ' · 可理解度 ' + IR.esc(r.fit) : ''}</span></div>
          <div class="ai-rec-meta">${IR.esc(r.author || '未知作者')}${r.year ? ' · ' + IR.esc(r.year) : ''}</div>
          ${tags ? `<div class="ai-rec-tags">${tags}</div>` : ''}
          <p class="ai-rec-reason">${IR.esc(r.reason || '')}</p>
          <div class="ai-rec-badges">${badges.join('')}</div>
          <div class="ai-rec-foot">${foot}</div>
        </div>`;
      };
      const renderRecs = () => { resultsEl.innerHTML = recs.map(recCardHtml).join(''); };
      resultsEl.addEventListener('click', async e => {
        const imp = e.target.closest('[data-rec-import]');
        const open = e.target.closest('[data-rec-open]');
        if (imp) {
          const i = +imp.dataset.recImport, r = recs[i];
          if (!r || !r.gutenberg || r._importing) return;
          r._importing = true; renderRecs();
          try {
            const book = await IR.ai.importGutenberg(r.gutenberg, r);
            r._importing = false; r._imported = true; renderRecs();
            IR.toast(`《${book.title}》已导入书架`, 'ok');
            await R.initShelf();
            IR.modal.close();
            R.openBook(book.id);
          } catch (err) {
            r._importing = false; renderRecs();
            setAfStatus('err', '导入失败：' + (err.message || err));
          }
        } else if (open) {
          const r = recs[+open.dataset.recOpen];
          if (!r) return;
          const url = (r.gutenberg && r.gutenberg.url) || (r.openLibrary && r.openLibrary.url) ||
            ('https://www.gutenberg.org/ebooks/search/?query=' + encodeURIComponent(r.searchQuery || r.title));
          try { window.open(url, '_blank'); } catch (err) { IR.toast('打开失败：' + err.message, 'err'); }
        }
      });
      const goAi = IR.$('[data-af-go]', box);
      if (goAi) goAi.addEventListener('click', async () => {
        if (!IR.ai || !IR.ai.active()) return IR.toast('请先在 设置 → 大模型 导入模型', 'err');
        const genre = IR.$('[data-af-genre]', box).value.trim();
        const count = parseInt(IR.$('[data-af-count]', box).value, 10) || 5;
        goAi.disabled = true;
        goAi.textContent = 'AI 正在选书…';
        resultsEl.innerHTML = '';
        setAfStatus('', '正在结合你的词库分析并推荐…');
        try {
          recs = await IR.ai.recommendBooks({ genre, count });
          recs.forEach(r => { r._checking = true; });
          renderRecs();
          setAfStatus('ok', `已推荐 ${recs.length} 本，正在核验公版书可获取性…`);
          await Promise.all(recs.map(async r => {
            try {
              const hit = await IR.ai.lookupBook(r);
              r.gutenberg = hit.gutenberg; r.openLibrary = hit.openLibrary;
            } catch (err) { /* 忽略单个核验失败 */ }
            r._checking = false; r._checked = true;
          }));
          if (!box.isConnected) return;
          renderRecs();
          setAfStatus('ok', `已推荐 ${recs.length} 本 · 有公版版本的可以直接「导入公版书到书架」开始读`);
        } catch (err) {
          setAfStatus('err', err.message || String(err));
        } finally {
          goAi.disabled = false;
          goAi.textContent = 'AI 推荐下一本书';
        }
      });
      IR.$('[data-fq]', box).focus();
    });
  },

  async importBooks(files) {
    for (const file of files) {
      const ext = '.' + (file.name.split('.').pop() || '').toLowerCase();
      try {
        IR.toast('正在解析 ' + file.name + ' …');
        const res = await IR.importers.importBookFile(file);
        const words = (res.text.match(/[A-Za-z][A-Za-z'’\-]*/g) || []).length;
        const blocks = res.blocks && res.blocks.length ? res.blocks : res.text.split(/\n{2,}/).filter(Boolean).map(t => ({ t: 'p', text: t }));
        const book = {
          id: 'bk_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
          title: res.title || file.name, author: res.author || '', description: res.description || '',
          cover: res.cover || '', fmt: ext.slice(1).toUpperCase(),
          text: res.text, blocks, toc: res.toc || [], wordCount: words, addedAt: Date.now(), progress: 0, imgVer: 2
        };
        await IR.bookStore.put(book);
        IR.toast(`《${book.title}》导入成功 · ${words.toLocaleString()} 词`, 'ok');
      } catch (err) {
        console.error('[Import]', file.name, err);
        /* 失败详情写到存档目录 logs/，便于定位（没有本地服务时静默跳过） */
        let logged = false;
        try {
          logged = await IR.filestore.logImportError({
            file: file.name, size: file.size, ext,
            error: (err && err.message) || String(err), stack: (err && err.stack) || ''
          });
        } catch (e) { /* 忽略 */ }
        IR.toast(`${file.name} 导入失败：${err.message}`, 'err');
        if (logged) IR.toast('失败详情已写入存档目录 logs/（可在设置 → 存储与存档 → 打开文件夹查看）', 'err');
      }
    }
    this.initShelf();
  },

  async importDemo() {
    const exist = await IR.bookStore.get('demo');
    if (exist && exist.toc && exist.toc.length && exist.blocks && exist.blocks.length) {
      return this.openBook('demo');
    }
    const words = (DEMO_TEXT.match(/[A-Za-z][A-Za-z'’\-]*/g) || []).length;
    const blocks = [];
    DEMO_TEXT.split(/\n{2,}/).filter(Boolean).forEach(seg => {
      const t = seg.trim();
      blocks.push(/^Chapter\b/.test(t) ? { t: 'h', text: t } : { t: 'p', text: t });
    });
    await IR.bookStore.put({
      id: 'demo', title: '示例 · The Ascent（山巅）', author: 'Demo Author', description: '内置示例文章', cover: '',
      fmt: 'DEMO', blocks, toc: IR.importers.buildToc(blocks), wordCount: words, addedAt: Date.now(), progress: 0
    });
    this.openBook('demo');
  },

  /* ---------- AI 生成书 ---------- */
  openAiBookDialog() {
    const R = this;
    const curAi = (IR.ai && typeof IR.ai.active === 'function') ? IR.ai.active() : null;
    const genreList = ['奇幻', '科幻', '悬疑推理', '冒险', '成长', '爱情', '惊悚', '幽默', '历史', '日常治愈'];
    IR.modal.open(`
      <h3 style="margin-top:0">AI 生成书</h3>
      <p class="settings-note">填好想看的类型、题材、想法大纲和篇幅，AI 会按你的词汇水平分章写一本原创英文书，完成后自动加入书架。提示词、分级难度和「强钩子 · 追读感」创作策略都已内置。当前模型：<b data-aib-model>${curAi ? IR.esc(IR.ai.label(curAi)) : '未导入'}</b>${curAi ? '' : '（请先到「设置 → 大模型」导入）'}</p>
      <div class="bd-row"><span>类型</span>
        <input class="input" data-aib-genre list="aibGenreList" placeholder="如：科幻 / 悬疑 / 奇幻冒险" style="flex:1">
        <datalist id="aibGenreList">${genreList.map(g => `<option value="${g}"></option>`).join('')}</datalist>
      </div>
      <div class="bd-row"><span>题材 / 设定</span><input class="input" data-aib-theme placeholder="如：时间循环、旧书店、太空学院、海边小镇…" style="flex:1"></div>
      <div class="bd-row" style="align-items:flex-start"><span style="padding-top:.4rem">想法 / 大纲</span>
        <textarea class="input import-area" data-aib-outline style="min-height:96px" placeholder="可选：写下你想要的剧情走向、主角设定、想要的结尾或任何脑洞…"></textarea>
      </div>
      <div class="bd-row"><span>目标字数</span>
        <input class="input" type="number" data-aib-words min="600" max="80000" step="100" value="3000" style="width:110px">
        <span class="aib-chips">
          <button type="button" class="btn btn-sm" data-aib-chip="1500">1500</button>
          <button type="button" class="btn btn-sm" data-aib-chip="3000">3000</button>
          <button type="button" class="btn btn-sm" data-aib-chip="6000">6000</button>
          <button type="button" class="btn btn-sm" data-aib-chip="12000">12000</button>
        </span>
        <span class="settings-note" style="margin:0">英文词</span>
      </div>
      <div class="bd-row"><span>章节数</span>
        <select class="input select-sm" data-aib-chapters style="width:150px">
          <option value="0">自动（按字数）</option>
          <option value="3">3 章</option><option value="5">5 章</option><option value="8">8 章</option>
          <option value="10">10 章</option><option value="12">12 章</option><option value="16">16 章</option><option value="20">20 章</option>
        </select>
        <span class="settings-note" style="margin:0">自动时约每 700 词一章</span>
      </div>
      <div class="bd-row"><span>难度</span>
        <select class="input" data-aib-difficulty style="flex:1">
          <option value="auto" selected>自动匹配我的词库（i+1，推荐）</option>
          <option value="ideal">适中：i+1（95%–98% 可理解）</option>
          <option value="easy">偏易（≥98% 可理解）</option>
          <option value="challenge">略有挑战（90%–95% 可理解）</option>
        </select>
      </div>
      <div class="aib-progress" data-aib-progress hidden>
        <div class="aib-bar"><i data-aib-bar style="width:4%"></i></div>
        <div class="api-status" data-aib-stage>准备中…</div>
      </div>
      <div class="api-status" data-aib-status></div>
      <div class="modal-foot">
        <button class="btn btn-primary" data-aib-go ${curAi ? '' : 'disabled'}>开始生成</button>
        <button class="btn btn-ghost" data-aib-cancel>取消</button>
      </div>`, box => {
      let job = null;
      const statusEl = IR.$('[data-aib-status]', box);
      const setStatus = (cls, text) => {
        statusEl.className = 'api-status' + (cls ? ' ' + cls : '');
        statusEl.textContent = text || '';
      };
      IR.$$('[data-aib-chip]', box).forEach(chip => chip.addEventListener('click', () => {
        IR.$('[data-aib-words]', box).value = chip.dataset.aibChip;
      }));
      const cancelBtn = IR.$('[data-aib-cancel]', box);
      cancelBtn.addEventListener('click', () => {
        if (job) { job.cancelled = true; IR.modal.close(); IR.toast('已取消生成'); return; }
        IR.modal.close();
      });
      const goBtn = IR.$('[data-aib-go]', box);
      goBtn.addEventListener('click', async () => {
        if (!IR.ai || !IR.ai.active()) return IR.toast('请先在「设置 → 大模型」导入模型', 'err');
        if (job) return;
        const words = parseInt(IR.$('[data-aib-words]', box).value, 10) || 3000;
        if (words < 600 || words > 80000) return IR.toast('目标字数请填 600–80000 之间', 'err');
        const spec = {
          genre: IR.$('[data-aib-genre]', box).value.trim(),
          theme: IR.$('[data-aib-theme]', box).value.trim(),
          outline: IR.$('[data-aib-outline]', box).value.trim(),
          words,
          chapters: parseInt(IR.$('[data-aib-chapters]', box).value, 10) || 0,
          difficulty: IR.$('[data-aib-difficulty]', box).value || 'auto'
        };
        job = { cancelled: false };
        IR.$$('input,select,textarea,button', box).forEach(el => { if (el !== cancelBtn) el.disabled = true; });
        cancelBtn.textContent = '取消生成';
        IR.$('[data-aib-progress]', box).hidden = false;
        setStatus('', '');
        const bar = IR.$('[data-aib-bar]', box);
        const stage = IR.$('[data-aib-stage]', box);
        const onProgress = p => {
          if (!box.isConnected) return;
          let pct = 5;
          if (p.stage === 'writing') pct = 10 + (p.total ? (p.current / p.total) * 85 : 0);
          else if (p.stage === 'done') pct = 100;
          bar.style.width = Math.max(4, Math.min(100, Math.round(pct))) + '%';
          stage.textContent = (p.extra || '') + (p.stage === 'writing' && p.total ? `（${p.current}/${p.total}）` : '');
        };
        try {
          const book = await IR.ai.generateBook(spec, {
            isCancelled: () => job && job.cancelled,
            onProgress
          });
          if (!job || job.cancelled) return;
          job = null;
          if (box.isConnected) IR.modal.close();
          IR.toast(`《${book.title}》已生成并加入书架 · 约 ${book.wordCount.toLocaleString()} 词`, 'ok');
          await R.initShelf();
          R.openBook(book.id);
        } catch (err) {
          job = null;
          if (!box.isConnected) return;
          IR.$('[data-aib-progress]', box).hidden = true;
          IR.$$('input,select,textarea,button', box).forEach(el => { el.disabled = false; });
          cancelBtn.textContent = '取消';
          goBtn.disabled = !(IR.ai && IR.ai.active());
          setStatus('err', err.message || String(err));
        }
      });
    });
  },

  bindShelf() {
    const input = IR.$('#bookFileInput');
    this.bindVocabHud();
    IR.$('#btnImportBook').addEventListener('click', () => input.click());
    const aiBookBtn = IR.$('#btnAiBook');
    if (aiBookBtn) aiBookBtn.addEventListener('click', () => this.openAiBookDialog());
    input.addEventListener('change', () => { this.importBooks(input.files); input.value = ''; });
    IR.$('#btnDemo').addEventListener('click', () => this.importDemo());
    /* 拖拽导入：整个页面任意位置都能放（不再局限 dropzone 小区域） */
    const overlay = IR.$('#dropOverlay');
    const hasFiles = e => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0);
    let dragDepth = 0;
    window.addEventListener('dragenter', e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      if (overlay) overlay.hidden = false;
    });
    window.addEventListener('dragover', e => {
      if (!hasFiles(e)) return;
      e.preventDefault();                       /* 必须 preventDefault，drop 才会触发 */
    });
    window.addEventListener('dragleave', e => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth && overlay) overlay.hidden = true;
    });
    window.addEventListener('drop', e => {
      if (!hasFiles(e)) { e.preventDefault(); return; }
      e.preventDefault();
      dragDepth = 0;
      if (overlay) overlay.hidden = true;
      const files = Array.from(e.dataTransfer.files || []);
      if (files.length) this.importBooks(files);
    });
    IR.$('#btnBackShelf').addEventListener('click', () => { this.speech.stop(); this.showShelf(); });
    const findBtn = IR.$('#btnFindBook');
    if (findBtn) findBtn.addEventListener('click', () => this.openFindBook());
  },

  showShelf() {
    this._flushRead();          /* 回到书架：把阅读时长与进度落库 */
    this._stopReadTimer();
    this._stopPageRest();
    this.speech.stop();
    IR.$('#shelfView').hidden = false;
    IR.$('#readingView').hidden = true;
    this.tocOpen = false;
    this._pageJumpEditing = false;
    IR.$('#fontPanel').hidden = true;
    IR.$('#tocFab').hidden = true;
    IR.$('#tocSide').hidden = true;
    const rb0 = IR.$('#readingBody');
    if (rb0) { rb0.classList.remove('toc-open', 'page-mode'); rb0.classList.add('toc-closed'); }
    document.body.classList.remove('reader-toc-open', 'reader-paged');
    /* 修复：页码 / 划词翻译按钮 / 词组弹窗 / 剑桥抽屉都是全局 fixed 元素，
       不会随视图切换自动隐藏——「返回书架」也要一并收起，否则会浮在书架上 */
    IR.$('#pageIndicator').hidden = true;
    const selBar = IR.$('#selBar');
    if (selBar) selBar.hidden = true;
    const selBtn = IR.$('#selTransBtn');
    if (selBtn) selBtn.hidden = true;
    const wp = IR.$('#wordPopup');
    if (wp) this._closePopup(wp);
    this.dict.close();
    if (this.articleEl) this.articleEl.innerHTML = '';
    this.initShelf();
  },

  /* ---------- 打开书 + 着色渲染 ---------- */
  async openBook(id) {
    const book = await IR.bookStore.get(id);
    if (!book) return IR.toast('书本不存在', 'err');
    /* 从另一本书直接切过来时，先把上一本的阅读时长结算到上一本再停表 */
    if (this._readTimer) { this._flushRead(); this._stopReadTimer(); }
    this._stopPageRest();
    const vhPop = IR.$('#vocabHudPop');
    if (vhPop) { vhPop.hidden = true; const vhBtn = IR.$('#vocabHudBtn'); if (vhBtn) vhBtn.classList.remove('open'); }
    this.currentBook = book;
    /* 打开即视为「在读」；记录最后阅读时间并开始累计阅读时长 */
    book.lastOpenedAt = Date.now();
    if (!book.readState || book.readState === 'unread') book.readState = 'reading';
    IR.bookStore.put(book);
    this._startReadTimer(book);
    this.blocks = (book.blocks && book.blocks.length) ? book.blocks : (book.text || '').split(/\n{2,}/).filter(Boolean).map(t => ({ t: 'p', text: t }));
    this.rendered = 0;
    this.counts = { total: 0, unknown: 0, learning: 0, known: 0 };
    this._seenKeys = new Map();
    this._wsCache = new Map();
    /* 记忆上次的阅读模式：上次用翻页模式，这次进来还是翻页模式 */
    this.mode = book.mode === 'page' ? 'page' : 'scroll';
    this.articleEl = IR.$('#article');
    this.articleEl.innerHTML = '';
    this.pageEls = null;
    this.pages = [];
    this.tocOpen = false;
    this.tocTab = 'toc';
    this._pageJumpEditing = false;
    this._pageNumCache = null;
    IR.$('#shelfView').hidden = true;
    IR.$('#readingView').hidden = false;
    IR.$('#readingTitle').textContent = book.title;
    this._renderToc();
    /* 词组索引（数据驱动词组识别）：先就位再渲染，保证全文词组线一致；失败则退回启发式 */
    if (IR.phrases && IR.phrases.ensure) { try { await IR.phrases.ensure(); } catch (e) { /* 静默降级 */ } }
    this._applyMode();
    /* 翻页模式：先只渲染到当前阅读位置（通常 1 屏），立刻显示第一页；剩余章节由后台分片排版，不再卡点击 */
    if (this.mode === 'page') {
      const target = (typeof book.bi === 'number' && book.bi >= 0) ? Math.min(book.bi, Math.max(0, this.blocks.length - 1)) : 0;
      this._appendBlocks();
      while (this.rendered <= target && this.rendered < this.blocks.length) this._appendBlocks();
      this._toPageMode();
      this._gotoBi(book.bi);
    } else {
      this._appendBlocks();
      /* 记忆上次读到哪儿：优先按段落号精确定位，老数据退回百分比 */
      this._restoreScroll(book);
    }
    this._updateStats();
    this._updateProgress();
    this._refreshTocPageNumbers();
    this._updateTocActive();
    this._updateBookmarkBtn();
    if (!this._io) {
      this._io = new IntersectionObserver(entries => {
        if (this.mode !== 'scroll') return;          /* 翻页模式由 _extendPagesChunk 排版，不能往 article 里直接塞段落 */
        if (entries[0].isIntersecting && this.rendered < this.blocks.length) {
          this._appendBlocks();
          this._updateStats();
        }
      }, { rootMargin: '600px' });
      this._io.observe(IR.$('#articleSentinel'));
    }
  },

  _ensureRendered(idx) {
    while (this.rendered <= idx && this.rendered < this.blocks.length) this._appendBlocks();
  },

  /* ---------- 阅读进度记忆 ---------- */
  /* 滚动模式：回到上次读到的段落（用段落号精确定位；无段落号的老数据用百分比兜底） */
  _restoreScroll(book) {
    let bi = (typeof book.bi === 'number' && book.bi >= 0) ? book.bi : -1;
    const savedProgress = Math.max(0, Math.min(1, +book.progress || 0));
    /* 老数据没有段落号时，用百分比反推目标段落，避免只渲染前几十段时按高度定位偏到开头 */
    if (bi < 0 && savedProgress > 0 && this.blocks.length > 1) bi = Math.round((this.blocks.length - 1) * savedProgress);
    const place = () => {
      if (bi >= 0) {
        this._ensureRendered(bi);
        const el = this.articleEl.querySelector(`[data-bi="${bi}"]`);
        if (el) {
          window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + scrollY - 6));
          this._updateProgress();
          return true;
        }
      }
      if (savedProgress) {
        window.scrollTo(0, Math.max(0, (document.body.scrollHeight - innerHeight) * savedProgress));
        this._updateProgress();
        return true;
      }
      window.scrollTo(0, 0);
      this._updateProgress();
      return false;
    };
    /* 首帧定位后再校准一帧：字体 / 图片可能改变文档高度 */
    requestAnimationFrame(() => { if (!place()) requestAnimationFrame(place); });
  },
  /* 翻页模式：跳到包含某段的那一页 */
  _gotoBi(bi) {
    if (typeof bi !== 'number' || bi < 0 || !this.pages || !this.pages.length) return;
    const idx = this.pages.findIndex(page => page.some(el => +el.dataset.bi === bi));
    if (idx >= 0) { this.pageIndex = idx; this._showPage(); }
  },
  /* 当前视口顶部所在的段落号（滚动进度的精确定位锚点） */
  _topBi() {
    if (!this.articleEl) return -1;
    const els = this.articleEl.querySelectorAll('[data-bi]');
    if (!els.length) return -1;
    let lo = 0, hi = els.length - 1, ans = 0;
    while (lo <= hi) {                       /* 段落按文档序排列，可二分 */
      const mid = (lo + hi) >> 1;
      if (els[mid].getBoundingClientRect().bottom > 90) { ans = mid; hi = mid - 1; } else lo = mid + 1;
    }
    return +els[ans].dataset.bi;
  },

  /* 阅读进度统一按「全书内容块」计算，不再按当前已渲染页数 / 已加载文档高度计算：
     后台分片分页或懒加载会不断增大总页数 / 文档高度，按它们算会让进度从 40% 突然跌回 5%。 */
  _progressFromBi(bi) {
    const n = this.blocks ? this.blocks.length : 0;
    if (n <= 1) return 0;
    return Math.max(0, Math.min(1, (bi || 0) / (n - 1)));
  },
  _currentProgress() {
    const n = this.blocks ? this.blocks.length : 0;
    if (n <= 1) return 0;
    if (this.mode === 'page' && this.pageEls && this.pageEls.length) {
      if (this.pageEls.length <= 1) return 0;
      if (this.rendered >= n && this.pageIndex >= this.pageEls.length - 1) return 1;
      const cur = this.pageEls[this.pageIndex];
      const els = cur ? cur.querySelectorAll('[data-bi]') : [];
      if (!els.length) return 0;
      return this._progressFromBi(+els[els.length - 1].dataset.bi);
    }
    const bi = this._topBi();
    let p = this._progressFromBi(bi >= 0 ? bi : 0);
    const max = Math.max(0, document.body.scrollHeight - innerHeight);
    if (this.rendered >= n && (max <= 0 || scrollY >= max - 2)) p = 1;
    return p;
  },

  /* 把一段文字切成句子（保留所有空白，拼接后与原文完全一致；句子下标供朗读逐句高亮 / 划线记录使用） */
  _splitSentences(text) {
    const s = String(text || '');
    if (!s) return [];
    const out = [];
    let start = 0, m;
    const re = /[.!?…]+["'”’)\]]*/g;
    while ((m = re.exec(s))) {
      let end = m.index + m[0].length;
      const next = s.slice(end);
      if (end < s.length && !/^\s/.test(next)) continue;      /* 3.14 / 缩略词中间的小数点，不断句 */
      const before = s.slice(0, m.index);
      const wm = before.match(/([A-Za-z]+)$/);
      if (wm && m[0] === '.' && /^(mr|mrs|ms|dr|st|prof|sr|jr|vs|etc|eg|ie|no|fig|vol|ch)$/i.test(wm[1])) continue;
      if (end >= s.length) { out.push(s.slice(start)); start = s.length; break; }
      while (end < s.length && /\s/.test(s[end])) end++;
      out.push(s.slice(start, end));
      start = end;
      re.lastIndex = end;
    }
    if (start < s.length) out.push(s.slice(start));
    return out.filter(x => x.length);
  },
  _isHighlighted(bi, si) {
    const list = (this.currentBook && Array.isArray(this.currentBook.highlights)) ? this.currentBook.highlights : [];
    return list.some(h => +h.bi === +bi && +h.si === +si);
  },

  _appendBlocks(target) {
    const CH = 60;
    const frag = document.createDocumentFragment();
    const end = Math.min(this.rendered + CH, this.blocks.length);
    /* 真浏览器走 innerHTML 快速路径：一本长篇约 9 万个词，逐个 createElement 会卡 1–2 秒 */
    const fast = typeof getComputedStyle === 'function' && typeof document.createRange === 'function';
    for (let i = this.rendered; i < end; i++) {
      const b = this.blocks[i];
      if (b.t === 'img') {
        if (b.data) {
          const fig = IR.el('figure', { class: 'block-figure', 'data-bi': i });
          /* 图片本身不参与着色/翻译，只作为插图展示；dataURL 直接加载（不用 lazy，翻页模式才能量到真实高度） */
          const img = IR.el('img', { src: b.data, alt: b.alt || '', loading: 'eager', decoding: 'async' });
          img.addEventListener('load', () => {
            if (this.mode === 'page' && !IR.$('#readingView').hidden) {
              if (!this._imgRepaginate) this._imgRepaginate = IR.debounce(() => this._repaginate(), 150);
              this._imgRepaginate();
            }
          }, { once: true });
          fig.appendChild(img);
          if (b.alt) fig.appendChild(IR.el('figcaption', {}, IR.esc(b.alt)));
          frag.appendChild(fig);
        }
        continue;
      }
      const isP = b.t !== 'h';
      const sentHtml = (s, si) => {
        const cls = 'sent' + (this._isHighlighted(i, si) ? ' hl-marked' : '');
        return `<span class="${cls}" data-si="${si}">${s}</span>`;
      };
      if (fast) {
        const el = IR.el(isP ? 'p' : 'h3', { class: isP ? '' : 'block-heading', 'data-bi': i });
        const sents = this._splitSentences(b.text);
        let html = sents.map((s, si) => sentHtml(this._tokensHtml(s), si)).join('');
        /* 段落末尾挂翻译图标、AI（大模型翻译本段）与朗读图标（只读本段） */
        if (isP && b.text) {
          html += `<button class="para-tr" type="button" data-tb="${i}" title="用翻译平台翻译本段" aria-label="翻译本段">${READER_ICONS.translate}</button>` +
                  `<button class="para-tr para-ai" type="button" data-tb="${i}" data-mode="ai" title="用我的大模型翻译本段（AI 翻译）" aria-label="AI 翻译本段">AI</button>` +
                  `<button class="para-tr para-read" type="button" data-tb="${i}" data-read="${i}" title="只朗读本段" aria-label="朗读本段">${READER_ICONS.speaker}</button>`;
        }
        el.innerHTML = html;
        frag.appendChild(el);
        continue;
      }
      const el = IR.el(isP ? 'p' : 'h3', { class: isP ? '' : 'block-heading', 'data-bi': i });
      const sents = this._splitSentences(b.text);
      sents.forEach((s, si) => {
        const sp = IR.el('span', { class: 'sent' + (this._isHighlighted(i, si) ? ' hl-marked' : ''), 'data-si': si });
        this._renderTokens(sp, s);
        el.appendChild(sp);
      });
      /* 段落末尾挂翻译图标、AI 与朗读图标 */
      if (isP && b.text) {
        el.appendChild(IR.el('button', { class: 'para-tr', type: 'button', 'data-tb': i, title: '用翻译平台翻译本段', 'aria-label': '翻译本段' }, READER_ICONS.translate));
        el.appendChild(IR.el('button', { class: 'para-tr para-ai', type: 'button', 'data-tb': i, 'data-mode': 'ai', title: '用我的大模型翻译本段（AI 翻译）', 'aria-label': 'AI 翻译本段' }, 'AI'));
        el.appendChild(IR.el('button', { class: 'para-tr para-read', type: 'button', 'data-tb': i, 'data-read': i, title: '只朗读本段', 'aria-label': '朗读本段' }, READER_ICONS.speaker));
      }
      frag.appendChild(el);
    }
    this.rendered = end;
    (target || this.articleEl).appendChild(frag);
  },

  /* 与 _renderTokens 同样的统计与词组逻辑，但直接产出 HTML 字符串（批量写入 innerHTML 快很多） */
  _wordHtml(seg) {
    const { key, status } = this._wordStatus(seg);
    this.counts.total++;
    if (!this._seenKeys.has(key)) {
      this._seenKeys.set(key, status);
      if (this.counts[status] != null) this.counts[status]++;
    }
    const esc = IR.esc(seg), k = IR.esc(key);
    return { html: `<span class="w w-${status}" data-w="${esc}" data-k="${k}">${esc}</span>`, status, text: seg };
  },
  _tokensHtml(text) {
    const items = IR.tokenize(text).map(s => ({ t: IR.WORD_RE.test(s) ? 'w' : 'x', s }));
    const at = i => items[i];
    let out = '';
    for (let i = 0; i < items.length; i++) {
      if (at(i).t !== 'w') { out += IR.esc(at(i).s); continue; }
      const m = (typeof IR.phraseMatch === 'function')
        ? IR.phraseMatch(items, i)
        : (IR.phraseLen(items, i) >= 2 ? { n: IR.phraseLen(items, i), base: null, meaning: '' } : null);
      if (!m || m.n < 2) { out += this._wordHtml(at(i).s).html; continue; }
      const n = m.n;
      const words = [], gaps = [];
      for (let k = 0; k < n; k++) {
        words.push(this._wordHtml(at(i + k * 2).s));
        if (k) gaps.push(at(i + (k - 1) * 2 + 1).s);
      }
      i += n * 2 - 2;
      if (!words.some(w => w.status === 'unknown')) {
        for (let k = 0; k < words.length; k++) { if (k) out += IR.esc(gaps[k - 1]); out += words[k].html; }
        continue;
      }
      const surface = words.map(w => w.text).join(' ');
      const base = m.base || words.map(w => w.text.toLowerCase()).join(' ');
      out += `<span class="ph" data-ph="${IR.esc(surface)}" data-phk="${IR.esc(base)}">`;
      for (let k = 0; k < words.length; k++) { if (k) out += IR.esc(gaps[k - 1]); out += words[k].html; }
      out += '</span>';
    }
    return out;
  },

  /* 把一段文本渲染成词 span。
     词组识别：连续的小品词短语（如 tearing down / come up with）整组包一层 .ph，
     组内只画【一条不断的线】，组里每个词自身不再单独画线。
     若组内没有任何生词，则不加包层、按普通词渲染（不给已掌握的词白画线）。 */
  _renderTokens(el, text) {
    const items = IR.tokenize(text).map(s => ({ t: IR.WORD_RE.test(s) ? 'w' : 'x', s }));
    const at = i => items[i];
    for (let i = 0; i < items.length; i++) {
      if (at(i).t !== 'w') { el.appendChild(document.createTextNode(at(i).s)); continue; }
      /* 词组识别：词典常用词组索引优先（数据驱动），短语动词启发式兜底 */
      const m = (typeof IR.phraseMatch === 'function')
        ? IR.phraseMatch(items, i)
        : (IR.phraseLen(items, i) >= 2 ? { n: IR.phraseLen(items, i), base: null, meaning: '' } : null);
      if (!m || m.n < 2) { el.appendChild(this._wordSpan(at(i).s).node); continue; }
      const n = m.n;
      /* 取出词组内的 n 个词与它们之间的分隔符（生成词 span 时已完成去重计数） */
      const words = [], gaps = [];
      for (let k = 0; k < n; k++) {
        words.push(this._wordSpan(at(i + k * 2).s));
        if (k) gaps.push(at(i + (k - 1) * 2 + 1).s);
      }
      i += n * 2 - 2;                                  /* 消费掉这组词与分隔符（循环还会 i++） */
      if (!words.some(w => w.status === 'unknown')) {  /* 组里没生词：不画线 */
        words.forEach((w, k) => { if (k) el.appendChild(document.createTextNode(gaps[k - 1])); el.appendChild(w.node); });
        continue;
      }
      const surface = words.map(w => w.text).join(' ');
      const base = m.base || words.map(w => w.text.toLowerCase()).join(' ');
      /* data-ph 记原文（显示用），data-phk 记词典基形（查词组释义用） */
      const ph = IR.el('span', { class: 'ph', 'data-ph': surface, 'data-phk': base });
      words.forEach((w, k) => { if (k) ph.appendChild(document.createTextNode(gaps[k - 1])); ph.appendChild(w.node); });
      el.appendChild(ph);
    }
  },
  /* 生成一个词 span，并做统计：total 记为词次，生词/在学/已学 按不同单词去重 */
  _wordSpan(seg) {
    const { key, status } = this._wordStatus(seg);
    this.counts.total++;
    if (!this._seenKeys.has(key)) {
      this._seenKeys.set(key, status);
      if (this.counts[status] != null) this.counts[status]++;
    }
    const node = IR.el('span', { class: 'w w-' + status, 'data-w': seg, 'data-k': key }, IR.esc(seg));
    return { node, status, text: seg };
  },

  _updateStats() {
    const c = this.counts;
    const el = IR.$('#readingStats');
    el.innerHTML =
      `<span class="c-unknown">生词 ${c.unknown.toLocaleString()}</span> ·
       <span class="c-learning">在学 ${c.learning.toLocaleString()}</span> ·
       <span class="c-known">已学 ${c.known.toLocaleString()}</span> ·
       共 ${c.total.toLocaleString()} 词次`;
    el.title = '生词 / 在学 / 已学 = 不同单词数（同一个词出现 100 次也只算 1 个）；共 = 全文词次（出现次数）';
  },

  _wordStatus(word) {
    const ck = String(word).toLowerCase();
    const hit = this._wsCache && this._wsCache.get(ck);
    if (hit) return hit;
    const map = IR.vocab.statusMap;
    let res = null;
    for (const c of IR.lemmas(word)) {
      const st = map && map.get(c);
      /* 生词本（new）按「生词」样式着色，与未入库的 unknown 一致 */
      if (st) { res = { key: c, status: st === 'new' ? 'unknown' : st }; break; }
    }
    if (!res) res = { key: ck, status: 'unknown' };
    if (this._wsCache) this._wsCache.set(ck, res);
    return res;
  },

  _restyleWord(key, status) {
    if (this._wsCache) this._wsCache.delete(String(key).toLowerCase());
    IR.$$(`.article .w[data-k="${CSS.escape(key)}"]`).forEach(sp => {
      sp.classList.remove('w-unknown', 'w-learning', 'w-known');
      /* 'new'（生词本）用生词样式 */
      sp.classList.add('w-' + (status === 'new' ? 'unknown' : status));
    });
  },

  /* 重新着色后重算右侧统计：同样按【不同单词】去重 */
  _updateAfterMark() {
    const c = { total: this.counts.total, unknown: 0, learning: 0, known: 0 };
    const seen = new Map();
    IR.$$('.article .w').forEach(sp => {
      const k = sp.dataset.k || (sp.dataset.w || '').toLowerCase();
      if (seen.has(k)) return;
      const st = sp.className.match(/w-(unknown|learning|known)/);
      if (!st) return;
      seen.set(k, st[1]);
      c[st[1]]++;
    });
    this._seenKeys = seen;
    this.counts = c;
    this._updateStats();
  },

  /* ---------- 目录 / 书签 / 划线（左侧滑出的悬浮抽屉，不挤压正文） ---------- */
  _renderToc() {
    const toc = (this.currentBook && this.currentBook.toc) || [];
    const listEl = IR.$('#tocSideList');
    if (listEl) {
      listEl.innerHTML = toc.length
        ? toc.map(t => `<div class="toc-item" data-bi="${t.bi}" role="button" tabindex="0" title="${IR.esc(t.title || '')}">
            <span class="toc-title">${IR.esc(t.title || '未命名章节')}</span>
            <span class="toc-page">p.${this._pageForBi(t.bi)}</span>
          </div>`).join('')
        : '<div class="toc-empty">本书未识别到目录。<br>仍可使用「书签」记录想回看的位置。</div>';
      listEl.onclick = e => {
        const item = e.target.closest('.toc-item[data-bi]');
        if (!item || e.target.closest('.bm-del')) return;
        this._tocGo(+item.dataset.bi);
      };
      listEl.onkeydown = e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const item = e.target.closest('.toc-item[data-bi]');
        if (!item) return;
        e.preventDefault();
        this._tocGo(+item.dataset.bi);
      };
    }
    this._renderBookmarks();
    this._renderHighlights();
    this._applyTocTab();
    this._applyTocLayout();
    this._refreshTocPageNumbers();
    this._updateTocActive();
  },
  _tocGo(bi) {
    this.closeToc();
    this.jumpToBlock(bi);
  },
  _renderBookmarks() {
    const marks = (this.currentBook && Array.isArray(this.currentBook.bookmarks))
      ? this.currentBook.bookmarks.slice().sort((a, b) => a.bi - b.bi) : [];
    const countEl = IR.$('#tocMarksCount');
    if (countEl) countEl.textContent = String(marks.length);
    const box = IR.$('#bookmarkList');
    if (!box) return;
    if (!marks.length) {
      box.innerHTML = '<div class="toc-empty">还没有书签。<br>翻到想记住的地方，点上方「书签」即可添加；再点一次即可移除。</div>';
    } else {
      box.innerHTML = marks.map(m => {
        const title = m.title || '书签';
        const snip = m.snippet && m.snippet !== title ? `<span class="bm-snippet">${IR.esc(m.snippet)}</span>` : '';
        return `<div class="toc-item bm-item" data-bm-bi="${m.bi}" data-bm-idx="${marks.indexOf(m)}" role="button" tabindex="0" title="跳转到此位置">
          <span class="bm-main"><span class="toc-title">${IR.esc(title)}</span>${snip}</span>
          <span class="toc-page">p.${this._pageForBi(m.bi)}</span>
          <button class="bm-del" type="button" data-bm-del="${m.bi}" title="删除书签" aria-label="删除书签">✕</button>
        </div>`;
      }).join('');
    }
    box.onclick = e => {
      const del = e.target.closest('[data-bm-del]');
      if (del) {
        e.stopPropagation();
        this.removeBookmark(+del.dataset.bmDel);
        return;
      }
      const item = e.target.closest('.bm-item[data-bm-bi]');
      if (item) this._tocGo(+item.dataset.bmBi);
    };
    box.onkeydown = e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const item = e.target.closest('.bm-item[data-bm-bi]');
      if (!item || e.target.closest('.bm-del')) return;
      e.preventDefault();
      this._tocGo(+item.dataset.bmBi);
    };
  },
  /* 划线句子列表：集中查看、跳转、取消划线 */
  _renderHighlights() {
    const items = (this.currentBook && Array.isArray(this.currentBook.highlights))
      ? this.currentBook.highlights.slice().sort((a, b) => (+a.bi - +b.bi) || (+a.si - +b.si)) : [];
    const countEl = IR.$('#tocHighlightsCount');
    if (countEl) countEl.textContent = String(items.length);
    const box = IR.$('#highlightList');
    if (!box) return;
    if (!items.length) {
      box.innerHTML = '<div class="toc-empty">还没有划线。<br>选中想标记的句子，点浮动工具条里的「划线」即可；再点一次取消。</div>';
    } else {
      box.innerHTML = items.map(h => {
        const text = String(h.text || '').replace(/\s+/g, ' ').trim();
        const short = text.length > 68 ? text.slice(0, 68) + '…' : text;
        return `<div class="toc-item hl-item" data-hl-id="${IR.esc(h.id)}" data-hl-bi="${h.bi}" data-hl-si="${h.si}" role="button" tabindex="0" title="跳转到这句划线">
          <span class="bm-main"><span class="hl-text">${IR.esc(short || '划线句子')}</span>
            <span class="bm-snippet">${IR.esc(this._chapterAt(h.bi) || '')}</span></span>
          <span class="toc-page">p.${this._pageForBi(h.bi)}</span>
          <button class="bm-del hl-del" type="button" data-hl-del="${IR.esc(h.id)}" title="取消划线" aria-label="取消划线">✕</button>
        </div>`;
      }).join('');
    }
    box.onclick = e => {
      const del = e.target.closest('[data-hl-del]');
      if (del) {
        e.stopPropagation();
        this.removeHighlight(del.dataset.hlDel);
        return;
      }
      const item = e.target.closest('.hl-item');
      if (!item) return;
      this.closeToc();
      const bi = +item.dataset.hlBi, si = +item.dataset.hlSi;
      this.jumpToBlock(bi);
      setTimeout(() => {
        const sp = this.articleEl && this.articleEl.querySelector(`[data-bi="${bi}"] .sent[data-si="${si}"]`);
        if (sp) {
          sp.classList.add('hl-flash');
          setTimeout(() => sp.classList.remove('hl-flash'), 1200);
        }
      }, 60);
    };
    box.onkeydown = e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const item = e.target.closest('.hl-item');
      if (!item || e.target.closest('.hl-del')) return;
      e.preventDefault();
      item.click();
    };
  },
  _chapterAt(bi) {
    const toc = (this.currentBook && this.currentBook.toc) || [];
    let name = '', best = -Infinity;
    for (const t of toc) {
      if (t.bi <= bi && t.bi > best) { best = t.bi; name = t.title || ''; }
    }
    return name;
  },
  async removeHighlight(id) {
    const b = this.currentBook;
    if (!b || !Array.isArray(b.highlights)) return;
    const i = b.highlights.findIndex(h => h.id === id);
    if (i < 0) return;
    const removed = b.highlights.splice(i, 1)[0];
    await IR.bookStore.put(b);
    const sp = this.articleEl && this.articleEl.querySelector(`[data-bi="${removed.bi}"] .sent[data-si="${removed.si}"]`);
    if (sp) sp.classList.remove('hl-marked');
    this._renderHighlights();
    this._refreshTocPageNumbers();
    IR.toast('已取消划线', 'ok');
  },
  _applyTocTab() {
    const tab = (this.tocTab === 'marks' || this.tocTab === 'highlights') ? this.tocTab : 'toc';
    const tabs = { toc: IR.$('#tocTabToc'), marks: IR.$('#tocTabMarks'), highlights: IR.$('#tocTabHighlights') };
    for (const k of Object.keys(tabs)) {
      const t = tabs[k];
      if (!t) continue;
      t.classList.toggle('active', tab === k);
      t.setAttribute('aria-selected', tab === k ? 'true' : 'false');
    }
    const lists = { toc: IR.$('#tocSideList'), marks: IR.$('#bookmarkList'), highlights: IR.$('#highlightList') };
    for (const k of Object.keys(lists)) {
      if (lists[k]) lists[k].hidden = tab !== k;
    }
  },
  setTocTab(tab) {
    this.tocTab = tab === 'marks' ? 'marks' : tab === 'highlights' ? 'highlights' : 'toc';
    if (this.tocTab === 'marks') this._renderBookmarks();
    if (this.tocTab === 'highlights') this._renderHighlights();
    this._applyTocTab();
    this._refreshTocPageNumbers();
    this._updateTocActive();
  },
  _applyTocLayout() {
    const readerActive = !!(IR.$('#page-reader') && IR.$('#page-reader').classList.contains('active'));
    const reading = !IR.$('#readingView').hidden && readerActive;
    const hasBook = !!(reading && this.currentBook);
    const open = !!(hasBook && this.tocOpen);
    const side = IR.$('#tocSide'), fab = IR.$('#tocFab'), body = IR.$('#readingBody');
    if (side) { side.hidden = !hasBook; side.setAttribute('aria-hidden', open ? 'false' : 'true'); }
    if (fab) {
      fab.hidden = !hasBook;
      fab.setAttribute('aria-expanded', open ? 'true' : 'false');
      fab.title = open ? '收起目录 / 书签' : '目录 / 书签';
    }
    if (body) {
      body.classList.toggle('toc-open', open);
      body.classList.toggle('toc-closed', !open);
    }
    document.body.classList.toggle('reader-toc-open', open);
  },
  openToc(tab) {
    if (IR.$('#readingView').hidden || !this.currentBook) return;
    if (tab === 'toc' || tab === 'marks' || tab === 'highlights') this.tocTab = tab;
    const was = this.tocOpen;
    this.tocOpen = true;
    this._renderBookmarks();
    this._renderHighlights();
    this._applyTocTab();
    this._applyTocLayout();
    this._refreshTocPageNumbers();
    this._updateTocActive();
    if (!was) this._afterTocResize();
  },
  closeToc() {
    if (!this.tocOpen) { this._applyTocLayout(); return; }
    this.tocOpen = false;
    this._applyTocLayout();
    this._afterTocResize();
  },
  _afterTocResize() {
    /* 目录是悬浮抽屉，不改变正文宽度，因此开关目录不需要重新分页，也不会挤动内容或跳页 */
    if (this._tocResizeTimer) clearTimeout(this._tocResizeTimer);
    this._tocResizeTimer = setTimeout(() => {
      this._tocResizeTimer = null;
      const readerActive = !!(IR.$('#page-reader') && IR.$('#page-reader').classList.contains('active'));
      if (IR.$('#readingView').hidden || !readerActive || !this.currentBook) return;
      this._refreshTocPageNumbers();
      this._updateTocActive();
      this._updateBookmarkBtn();
    }, 270);
  },
  jumpToBlock(bi) {
    if (this.mode === 'page') {
      while (this.pageEls && this.rendered <= bi && this.rendered < this.blocks.length) this._extendPagesChunk();
      const idx = this.pages.findIndex(page => page.some(el => +el.dataset.bi === bi));
      if (idx >= 0) { this.pageIndex = idx; this._showPage(); }
      return;
    }
    this._ensureRendered(bi);
    const el = this.articleEl.querySelector(`[data-bi="${bi}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },

  /* ---------- 页码显示 / 跳页 / 目录页数 / 当前章节高亮 ---------- */
  _pageNumbersMap() {
    if (this.mode !== 'page' || !this.pageEls) return null;
    if (this._pageNumCache && this._pageNumCache.rendered === this.rendered && this._pageNumCache.n === this.pageEls.length) {
      return this._pageNumCache.map;
    }
    const map = new Map();
    (this.pages || []).forEach((els, i) => {
      els.forEach(el => {
        const bi = +el.dataset.bi;
        if (!Number.isNaN(bi) && !map.has(bi)) map.set(bi, i + 1);
      });
    });
    this._pageNumCache = { rendered: this.rendered, n: this.pageEls.length, map };
    return map;
  },
  _pageForBi(bi) {
    if (this.mode === 'page' && this.pageEls && this.pageEls.length) {
      const map = this._pageNumbersMap();
      const hit = map && map.get(bi);
      if (hit) return hit;
      const per = Math.max(1, this.rendered / Math.max(1, this.pageEls.length));
      return Math.max(1, Math.min(Math.ceil((this.blocks.length || 1) / per), Math.max(this.pageEls.length, Math.ceil((bi + 1) / per))));
    }
    if (this.mode === 'scroll') {
      const pageH = Math.max(260, (window.innerHeight || 800) - 190);
      const el = this.articleEl && this.articleEl.querySelector(`[data-bi="${bi}"]`);
      if (el) return Math.max(1, Math.floor((el.getBoundingClientRect().top + window.scrollY) / pageH) + 1);
      const renderedPages = Math.max(1, Math.ceil(((this.articleEl && this.articleEl.scrollHeight) || 0) / pageH));
      return Math.max(1, Math.ceil(((bi + 1) / Math.max(1, this.rendered)) * renderedPages));
    }
    return 1;
  },
  _refreshTocPageNumbers() {
    if (!this.currentBook) return;
    const list = IR.$('#tocSideList');
    if (list) IR.$$('.toc-item[data-bi]', list).forEach(el => {
      const pg = IR.$('.toc-page', el);
      if (pg) pg.textContent = 'p.' + this._pageForBi(+el.dataset.bi);
    });
    const box = IR.$('#bookmarkList');
    if (box) IR.$$('.bm-item[data-bm-bi]', box).forEach(el => {
      const pg = IR.$('.toc-page', el);
      if (pg) pg.textContent = 'p.' + this._pageForBi(+el.dataset.bmBi);
    });
    const hl = IR.$('#highlightList');
    if (hl) IR.$$('.hl-item[data-hl-bi]', hl).forEach(el => {
      const pg = IR.$('.toc-page', el);
      if (pg) pg.textContent = 'p.' + this._pageForBi(+el.dataset.hlBi);
    });
  },
  _currentPosBi() {
    if (this.mode === 'page' && this.pageEls && this.pageEls[this.pageIndex]) {
      const first = this.pageEls[this.pageIndex].querySelector('[data-bi]');
      if (first) return +first.dataset.bi;
    }
    return this._topBi();
  },
  _visibleBiRange() {
    if (this.mode === 'page' && this.pageEls && this.pageEls[this.pageIndex]) {
      const nodes = this.pageEls[this.pageIndex].querySelectorAll('[data-bi]');
      if (nodes.length) return [+nodes[0].dataset.bi, +nodes[nodes.length - 1].dataset.bi];
    }
    const els = this.articleEl ? this.articleEl.querySelectorAll('[data-bi]') : [];
    if (!els.length) return [-1, -1];
    let lo = 0, hi = els.length - 1, first = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (els[mid].getBoundingClientRect().bottom > 90) { first = mid; hi = mid - 1; } else lo = mid + 1;
    }
    if (first < 0) first = els.length - 1;
    lo = first; hi = els.length - 1;
    let last = first;
    const bottom = (window.innerHeight || 800) - 40;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (els[mid].getBoundingClientRect().top < bottom) { last = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return [+els[first].dataset.bi, +els[last].dataset.bi];
  },
  _updateTocActive() {
    if (!this.currentBook) return;
    const cur = this._currentPosBi();
    const toc = this.currentBook.toc || [];
    let active = -1;
    const range = this._visibleBiRange();
    /* 当前视口/当前页里出现的新章节标题优先高亮（该章从中间开始，或点击目录后标题停在视口中部） */
    if (range[0] >= 0) {
      for (let i = 0; i < toc.length; i++) {
        if (toc[i].bi >= range[0] && toc[i].bi <= range[1]) {
          if (active < 0 || toc[i].bi < toc[active].bi) active = i;
        }
      }
    }
    if (active < 0) {
      let bestBi = -Infinity;
      for (let i = 0; i < toc.length; i++) {
        if (toc[i].bi <= cur && toc[i].bi >= bestBi) { active = i; bestBi = toc[i].bi; }
      }
    }
    const list = IR.$('#tocSideList');
    if (list) {
      const items = IR.$$('.toc-item[data-bi]', list);
      items.forEach((el, i) => {
        const on = i === active;
        el.classList.toggle('active', on);
        if (on) el.setAttribute('aria-current', 'location'); else el.removeAttribute('aria-current');
      });
      if (active >= 0 && this.tocOpen && this.tocTab === 'toc' && items[active]) {
        const el = items[active];
        const er = el.getBoundingClientRect(), lr = list.getBoundingClientRect();
        if (er.top < lr.top) list.scrollTop -= (lr.top - er.top + 6);
        else if (er.bottom > lr.bottom) list.scrollTop += (er.bottom - lr.bottom + 6);
      }
    }
    const box = IR.$('#bookmarkList');
    if (box) {
      const r = this._visibleBiRange();
      IR.$$('.bm-item[data-bm-bi]', box).forEach(el => {
        const bi = +el.dataset.bmBi;
        el.classList.toggle('active', r[0] >= 0 && bi >= r[0] && bi <= r[1]);
      });
    }
  },

  /* ---------- 书签 ---------- */
  _bookmarkInfo(bi) {
    const toc = (this.currentBook && this.currentBook.toc) || [];
    let chapter = '', bestBi = -Infinity;
    for (const t of toc) {
      if (t.bi <= bi && t.bi > bestBi) { bestBi = t.bi; chapter = t.title || ''; }
    }
    let snippet = '';
    for (let i = bi; i < Math.min(this.blocks.length, bi + 3); i++) {
      const b = this.blocks[i];
      const s = b && (b.text || b.alt || '');
      if (s) {
        const clean = String(s).replace(/\s+/g, ' ').trim();
        snippet = clean.slice(0, 46) + (clean.length > 46 ? '…' : '');
        break;
      }
    }
    return { title: chapter || snippet || ('第 ' + (bi + 1) + ' 段'), snippet: chapter ? snippet : '' };
  },
  _currentBookmark() {
    const b = this.currentBook;
    if (!b || !Array.isArray(b.bookmarks) || !b.bookmarks.length) return null;
    const r = this._visibleBiRange();
    if (r[0] < 0) return null;
    return b.bookmarks.find(m => m.bi >= r[0] && m.bi <= r[1]) || null;
  },
  _updateBookmarkBtn() {
    const btn = IR.$('#btnBookmark');
    if (!btn) return;
    const has = !!this._currentBookmark();
    btn.classList.toggle('on', has);
    btn.textContent = has ? '已加书签' : '书签';
    btn.title = has ? '当前页已有书签，点击移除' : '给当前页添加书签';
    btn.setAttribute('aria-pressed', has ? 'true' : 'false');
  },
  async toggleBookmark() {
    const b = this.currentBook;
    if (!b) return;
    const bi = this._currentPosBi();
    if (bi < 0) return;
    const list = Array.isArray(b.bookmarks) ? b.bookmarks.slice() : [];
    const r = this._visibleBiRange();
    const idx = list.findIndex(m => r[0] >= 0 && m.bi >= r[0] && m.bi <= r[1]);
    let msg;
    if (idx >= 0) {
      list.splice(idx, 1);
      msg = '已移除书签';
    } else {
      const info = this._bookmarkInfo(bi);
      list.push({ bi, title: info.title, snippet: info.snippet, createdAt: Date.now() });
      list.sort((a, c) => a.bi - c.bi);
      msg = '已添加书签';
    }
    b.bookmarks = list;
    await IR.bookStore.put(b);
    this._renderBookmarks();
    this._refreshTocPageNumbers();
    this._updateTocActive();
    this._updateBookmarkBtn();
    IR.toast(msg, 'ok');
  },
  async removeBookmark(bi) {
    const b = this.currentBook;
    if (!b || !Array.isArray(b.bookmarks)) return;
    const i = b.bookmarks.findIndex(x => +x.bi === +bi);
    if (i < 0) return;
    b.bookmarks.splice(i, 1);
    await IR.bookStore.put(b);
    this._renderBookmarks();
    this._refreshTocPageNumbers();
    this._updateTocActive();
    this._updateBookmarkBtn();
    IR.toast('已移除书签', 'ok');
  },

  /* ---------- 阅读模式（滚动 / 翻页） ---------- */
  _applyMode() {
    IR.$('#btnMode').textContent = this.mode === 'scroll' ? '翻页模式' : '滚动模式';
    /* 阅读界面可能还停在书架上（readingView.hidden），或用户已切到词库 / 设置标签：
       只有「阅读标签激活 + 正在书内」才挂翻页锁滚类，否则会把整页锁死导致设置页无法滚动 */
    const reading = this._isReaderVisible();
    IR.$('#pageIndicator').hidden = !(reading && this.mode === 'page');
    const art = this.articleEl;
    art.classList.toggle('paged', this.mode === 'page');
    /* 翻页模式：锁住整页纵向滚动（只能由 _showPage 翻页）；目录抽屉为 fixed 悬浮层，不挤压正文 */
    document.body.classList.toggle('reader-paged', reading && this.mode === 'page');
    const rb = IR.$('#readingBody');
    if (rb) rb.classList.toggle('page-mode', reading && this.mode === 'page');
    /* 滚动模式恢复普通文档流 */
    if (this.pageEls && this.mode === 'scroll') {
      const frag = document.createDocumentFragment();
      this.pageEls.forEach(pg => Array.from(pg.children).forEach(el => frag.appendChild(el)));
      art.innerHTML = '';
      art.appendChild(frag);
      this.pageEls = null;
      this.pages = [];
    }
  },
  toggleMode() {
    if (this.mode === 'scroll') {
      const anchor = this._topBi();
      this.mode = 'page';
      /* 先挂上翻页布局类（让正文框切到视口内 flex 高度）再测量分页，避免用旧高度排完又变高/变矮 */
      this._applyMode();
      this._toPageMode(anchor);
    } else { this.mode = 'scroll'; this._toScrollMode(); }
    this._applyMode();
    /* 模式本身也要记住：下次打开这本书直接沿用这次选定的模式 */
    if (this.currentBook) {
      this.currentBook.mode = this.mode;
      if (this.mode === 'page') {
        const cur = this.pageEls && this.pageEls[this.pageIndex];
        const first = cur && cur.querySelector('[data-bi]');
        if (first) this.currentBook.bi = +first.dataset.bi;
      } else {
        setTimeout(() => { const bi = this._topBi(); if (bi >= 0) this.currentBook.bi = bi; this._saveProgressSoon(); }, 100);
      }
      this._saveProgressSoon();
    }
  },
  _pageHeight() {
    const art = this.articleEl;
    const cs = getComputedStyle(art);
    return art.clientHeight - parseFloat(cs.paddingTop || 0) - parseFloat(cs.paddingBottom || 0) - 4;
  },
  _toPageMode(anchorBi) {
    const art = this.articleEl;
    /* 摊平（若曾分页） */
    if (this.pageEls) {
      const frag = document.createDocumentFragment();
      this.pageEls.forEach(pg => Array.from(pg.children).forEach(el => frag.appendChild(el)));
      art.innerHTML = '';
      art.appendChild(frag);
    }
    art.classList.add('paged');
    art.style.position = 'relative';
    /* 测量切页（基于 offsetTop）；页高由窗口决定 → 窗口越大每页装得越多 */
    const pageH = this._pageHeight();
    const children = Array.from(art.children).filter(el => !(el.classList && el.classList.contains('page-measure')));
    const pages = [];
    if (pageH > 20) {
      let cur = [], baseTop = -1;
      for (const el of children) {
        if (!cur.length) { cur.push(el); baseTop = el.offsetTop; continue; }
        if (el.offsetTop - baseTop + el.offsetHeight > pageH) { pages.push(cur); cur = [el]; baseTop = el.offsetTop; }
        else cur.push(el);
      }
      if (cur.length) pages.push(cur);
    } else {
      /* 容器还没量到高度（视图隐藏 / 尺寸为 0）：先单页兜底，resize 时会重排 */
      pages.push(children);
    }
    this.pages = pages;
    /* 重排为 page 容器 */
    art.innerHTML = '';
    this.pageEls = pages.map((blocks, i) => {
      const pg = IR.el('div', { class: 'reader-page', 'data-page': i });
      if (i !== 0) pg.hidden = true;
      blocks.forEach(el => pg.appendChild(el));
      art.appendChild(pg);
      return pg;
    });
    this._pageNumCache = null;
    this.pageIndex = 0;
    if (typeof anchorBi === 'number' && anchorBi >= 0) {
      const idx = this.pages.findIndex(page => page.some(el => +el.dataset.bi === anchorBi));
      if (idx >= 0) this.pageIndex = idx;
    }
    /* 建页时只默认显示了第 1 页；设定 pageIndex（切字体/重排/恢复进度）后必须同步可见页，
       否则会出现「页码是原页、内容却停在第 1 页」 */
    this.pageEls.forEach((pg, i) => { pg.hidden = i !== this.pageIndex; });
    this._updatePageUI();
    this._updateTocActive();
    /* 剩余内容后台分片渲染、增量接页，避免打开长书时一次性卡 1–2 秒 */
    this._schedulePageRest();
  },
  _stopPageRest() {
    this._pageRestToken = (this._pageRestToken || 0) + 1;
    if (this._pageRestTimer) { clearTimeout(this._pageRestTimer); this._pageRestTimer = null; }
  },
  _schedulePageRest() {
    this._stopPageRest();
    const token = this._pageRestToken;
    if (this.mode !== 'page' || !this.pageEls || this.rendered >= this.blocks.length) { this._updatePageUI(); return; }
    const step = () => {
      if (token !== this._pageRestToken) return;
      if (this.mode !== 'page' || IR.$('#readingView').hidden || !this.pageEls) return;
      this._pageRestTimer = null;
      if (this._pageHeight() <= 20) return;          /* 视图暂时隐藏：等切回阅读标签再继续 */
      const t0 = performance.now();
      const before = this.rendered;
      while (this.rendered < this.blocks.length && performance.now() - t0 < 10) this._extendPagesChunk();
      if (this.rendered === before) return;          /* 无法测量时停住，避免空转 */
      this._updateStats();
      this._updatePageUI();
      if (this.rendered >= this.blocks.length) { this._updateProgress(); return; }
      this._pageRestTimer = setTimeout(step, 0);
    };
    this._pageRestTimer = setTimeout(step, 16);
  },
  /* 把下一批段落接在最后一页后面：逐块量高，放得下就留在最后一页，放不下就开新页（不改动已排好的页） */
  _extendPagesChunk() {
    const art = this.articleEl;
    if (!this.pageEls || !this.pageEls.length || this.rendered >= this.blocks.length) return;
    const pageH = this._pageHeight();
    if (pageH <= 20) return;
    const lastIdx = this.pageEls.length - 1;
    const lastPage = this.pageEls[lastIdx];
    let m = null;
    for (const ch of art.children) if (ch.classList && ch.classList.contains('page-measure')) { m = ch; break; }
    if (!m) { m = IR.el('div', { class: 'page-measure', 'aria-hidden': 'true' }); art.appendChild(m); }
    const oldNodes = Array.from(lastPage.children);
    oldNodes.forEach(n => m.appendChild(n));
    const before = this.rendered;
    this._appendBlocks(m);
    if (this.rendered === before) { oldNodes.forEach(n => lastPage.appendChild(n)); return; }
    const all = Array.from(m.children);
    if (!all.length) return;
    /* 先量完再搬：搬走节点会让后续 offsetTop 变化 */
    const metrics = all.map(el => ({ el, top: el.offsetTop, h: el.offsetHeight }));
    const prefix = oldNodes.length;
    let curPage = lastPage, curIdx = lastIdx, baseTop = metrics[0].top;
    for (let i = 0; i < prefix; i++) curPage.appendChild(metrics[i].el);
    for (let i = prefix; i < metrics.length; i++) {
      const x = metrics[i];
      if (!curPage.children.length) {
        baseTop = x.top;
      } else if (x.top - baseTop + x.h > pageH) {
        const pg = IR.el('div', { class: 'reader-page', 'data-page': this.pageEls.length });
        pg.hidden = true;
        art.insertBefore(pg, m);
        this.pageEls.push(pg);
        this.pages.push([]);
        curPage = pg;
        curIdx = this.pageEls.length - 1;
        baseTop = x.top;
      }
      curPage.appendChild(x.el);
      this.pages[curIdx].push(x.el);
    }
    this._pageNumCache = null;
  },
  /* 窗口尺寸 / 字体 / 侧栏宽度变化 → 按新页高重排，并停在当前页第一段所在的新页上 */
  _repaginate() {
    if (this.mode !== 'page' || !this.pageEls || !this.pageEls.length) return;
    /* 视图隐藏时（用户在词库 / 设置标签）正文量为 0，不能在后台重排成单页兜底；切回阅读标签会再调一次 */
    if (!this._isReaderVisible()) return;
    const cur = this.pageEls[this.pageIndex];
    const first = cur && cur.querySelector('[data-bi]');
    const anchor = first ? +first.dataset.bi : -1;
    this._toPageMode(anchor);
  },

  _toScrollMode() {
    const art = this.articleEl;
    this._stopPageRest();
    this._pageNumCache = null;
    const totalPages = this.pages ? this.pages.length : 1;
    const pageIdx = this.pageIndex;
    const curPage = this.pageEls && this.pageEls[this.pageIndex];
    const curFirst = curPage && curPage.querySelector('[data-bi]');
    const anchor = curFirst ? +curFirst.dataset.bi : -1;
    if (this.pageEls) {
      const frag = document.createDocumentFragment();
      this.pageEls.forEach(pg => Array.from(pg.children).forEach(el => frag.appendChild(el)));
      art.innerHTML = '';
      art.classList.remove('paged');
      art.appendChild(frag);
      this.pageEls = null;
      this.pages = [];
    }
    const ratio = totalPages > 1 ? pageIdx / (totalPages - 1) : 0;
    const place = () => {
      if (anchor >= 0) {
        const el = art.querySelector(`[data-bi="${anchor}"]`);
        if (el) { window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + scrollY - 6)); return true; }
      }
      const max = document.body.scrollHeight - innerHeight;
      window.scrollTo(0, max * Math.min(1, ratio));
      return false;
    };
    requestAnimationFrame(() => { if (!place()) requestAnimationFrame(place); });
  },
  _showPage() {
    if (!this.pageEls) return;
    this.pageEls.forEach((pg, i) => { pg.hidden = i !== this.pageIndex; });
    this._updatePageUI();
    this._updateProgress();
    this._updateTocActive();
    /* 存进度（按页 + 当前页首段）：内存即时更新，落库节流 3 秒 */
    if (this.currentBook) {
      this.currentBook.mode = 'page';
      const cur = this.pageEls[this.pageIndex];
      const first = cur && cur.querySelector('[data-bi]');
      if (first) this.currentBook.bi = +first.dataset.bi;
      this.currentBook.progress = this._currentProgress();
      this._saveProgressSoon();
    }
  },
  _updatePageUI() {
    const loading = this.mode === 'page' && this.pageEls && this.pageEls.length && this.rendered < this.blocks.length;
    if (!this._pageJumpEditing) {
      IR.$('#pageIndicator').textContent = `${this.pageIndex + 1} / ${this.pageEls ? this.pageEls.length : 1}${loading ? '+' : ''}`;
    }
    if (this.currentBook) {
      this._refreshTocPageNumbers();
      this._updateBookmarkBtn();
    }
  },
  _startPageJump() {
    if (this.mode !== 'page' || !this.pageEls || !this.pageEls.length) return;
    const el = IR.$('#pageIndicator');
    if (!el) return;
    this._pageJumpEditing = true;
    const total = this.pageEls.length;
    const loading = this.rendered < this.blocks.length;
    el.classList.add('editing');
    el.innerHTML = `<input id="pageJumpInput" class="page-jump-input" type="number" min="1" max="${total}" step="1" inputmode="numeric" value="${this.pageIndex + 1}" aria-label="输入页码，回车跳转"> <span>/ ${total}${loading ? '+' : ''}</span>`;
    const input = IR.$('#pageJumpInput');
    if (!input) { this._pageJumpEditing = false; el.classList.remove('editing'); this._updatePageUI(); return; }
    const close = () => {
      if (!this._pageJumpEditing) return;
      this._pageJumpEditing = false;
      el.classList.remove('editing');
      this._updatePageUI();
    };
    input.focus();
    input.select();
    input.addEventListener('click', e => e.stopPropagation());
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); this._updatePageUI(); }
      else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const ok = this.jumpToPage(input.value);
        if (ok) close();
        else { input.focus(); input.select(); }
      }
    });
    input.addEventListener('blur', () => { if (this._pageJumpEditing) close(); });
  },
  jumpToPage(page) {
    if (this.mode !== 'page' || !this.pageEls || !this.pageEls.length) return false;
    const n = parseInt(String(page == null ? '' : page).trim(), 10);
    if (!Number.isFinite(n) || n < 1) { IR.toast('请输入正确的页码', 'err'); return false; }
    /* 后台分页还没排到时，按需把页补到目标页，保证输入任意有效页码都能跳到 */
    while (this.pageEls.length < n && this.rendered < this.blocks.length) this._extendPagesChunk();
    const total = this.pageEls.length;
    if (n > total) { IR.toast(`页码超出范围：本书共 ${total} 页`, 'err'); return false; }
    this.pageIndex = n - 1;
    this._showPage();
    return true;
  },
  nextPage() { if (this.mode === 'page' && this.pageEls && this.pageIndex < this.pageEls.length - 1) { this.pageIndex++; this._showPage(); } },
  prevPage() { if (this.mode === 'page' && this.pageIndex > 0) { this.pageIndex--; this._showPage(); } },
  /* ---------- 段落翻译（每段末尾的「译」与「AI」） ---------- */
  _paraTrans: new Map(),                 /* 段落文本 → { engine, text }：本会话内不重复调接口 */
  _paraAiTrans: new Map(),               /* 段落文本 → { engine, text }：AI 翻译独立缓存 */
  async _translateParagraph(text) {
    const k = text.slice(0, 512);
    const hit = this._paraTrans.get(k);
    if (hit) return hit;
    const r = await IR.translate.run(text);
    if (this._paraTrans.size > 120) this._paraTrans.clear();
    this._paraTrans.set(k, r);
    return r;
  },
  async _translateParagraphAi(text) {
    const k = text.slice(0, 512);
    const hit = this._paraAiTrans.get(k);
    if (hit) return hit;
    if (!IR.ai || typeof IR.ai.translate !== 'function') throw new Error('AI 模块未加载');
    if (!IR.ai.active()) throw new Error('还没有导入大模型：请先到「设置 → 大模型」导入并选择模型');
    const r = await IR.ai.translate(text);
    if (this._paraAiTrans.size > 120) this._paraAiTrans.clear();
    this._paraAiTrans.set(k, r);
    return r;
  },
  /* 译文按句分行：译文里的换行都当作断句，一行一句读起来更清楚 */
  _sentHtml(t) {
    const lines = String(t == null ? '' : t).split(/\n+/).map(s => s.trim()).filter(Boolean);
    if (lines.length <= 1) return IR.escLines(t);
    return lines.map(s => `<span class="pt-line">${IR.esc(s)}</span>`).join('');
  },
  async toggleParaTrans(bi, btn) {
    const p = (btn.closest && btn.closest('[data-bi]')) || btn.parentElement;
    if (!p) return;
    const mode = btn.dataset.mode === 'ai' ? 'ai' : 'platform';
    let box = p.querySelector('.para-trans');
    if (box && box.dataset.mode === mode) {          /* 同一种翻译已展开：收起 / 展开 */
      box.hidden = !box.hidden;
      btn.classList.toggle('on', !box.hidden);
      if (this.mode === 'page') this._repaginate();
      return;
    }
    if (box) box.remove();                           /* 切换到另一种翻译：替换译文框 */
    p.querySelectorAll('.para-tr').forEach(b => b.classList.toggle('on', b === btn));
    box = IR.el('span', { class: 'para-trans', 'data-mode': mode }, `<span class="pt-note">${mode === 'ai' ? 'AI 翻译中…' : '翻译中…'}</span>`);
    p.appendChild(box);
    btn.classList.add('on');
    const text = ((this.blocks[bi] || {}).text || '').trim();
    if (!text) { box.innerHTML = '<span class="pt-note">本段没有可翻译的文本</span>'; return; }
    try {
      const r = mode === 'ai' ? await this._translateParagraphAi(text) : await this._translateParagraph(text);
      box.innerHTML = `<span class="pt-src">${IR.esc(r.engine)}</span>${this._sentHtml(r.text)}`;
    } catch (err) {
      box.innerHTML = `<span class="pt-note" style="color:var(--danger)">${IR.esc(err.message)}</span>`;
      btn.classList.remove('on');
    }
    if (this.mode === 'page') this._repaginate();     /* 段落变高 → 翻页模式重新分页，别撑破页面 */
  },
  bindPageNav() {
    this.articleEl = IR.$('#article');
    /* 段落「译」按钮：优先处理；页面内左右区域点击不再翻页，避免点词没点准误翻页 */
    this.articleEl.addEventListener('click', e => {
      const pt = e.target.closest('.para-tr');
      if (!pt) return;
      e.stopPropagation();
      if (pt.classList.contains('para-read')) { this.speech.playParagraph(+pt.dataset.tb); return; }
      this.toggleParaTrans(+pt.dataset.tb, pt);
    });
    /* 键盘翻页：按键可在「设置 → 快捷键」自定义（默认 ← / →，可改为 A / D 等） */
    document.addEventListener('keydown', e => {
      if (this.mode !== 'page' || IR.$('#readingView').hidden) return;
      if (IR.keys.isTyping(e)) return;
      const modalMask = IR.$('#modalMask');
      if (modalMask && !modalMask.hidden) return;          /* 弹窗开着不翻页 */
      const action = IR.keys.actionFor(e);
      if (!action) return;
      e.preventDefault();
      if (action === 'prevPage') this.prevPage();
      else if (action === 'nextPage') this.nextPage();
    });
    /* 触屏滑动（翻页模式下禁止纵向拖动页面，只允许横向换页） */
    let tx = 0, ty = 0;
    this.articleEl.addEventListener('touchstart', e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
    this.articleEl.addEventListener('touchmove', e => {
      if (this.mode !== 'page' || IR.$('#readingView').hidden) return;
      if (e.target.closest && e.target.closest('.para-trans, .word-popup')) return;
      const t = e.touches[0], dx = Math.abs(t.clientX - tx), dy = Math.abs(t.clientY - ty);
      if (dy > dx) e.preventDefault();
    }, { passive: false });
    this.articleEl.addEventListener('touchend', e => {
      if (this.mode !== 'page') return;
      const dx = e.changedTouches[0].clientX - tx;
      const dy = e.changedTouches[0].clientY - ty;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { dx < 0 ? this.nextPage() : this.prevPage(); }
    }, { passive: true });
    /* 翻页模式下，滚轮落在正文以外（页边距等）也不允许整页滚动 */
    window.addEventListener('wheel', e => {
      if (this.mode !== 'page' || IR.$('#readingView').hidden) return;
      if (e.ctrlKey || e.metaKey) return;
      const modalMask = IR.$('#modalMask');
      if (modalMask && !modalMask.hidden) return;
      if (e.target.closest && e.target.closest('.toc-side, #fontPanel, #dictPanel, .word-popup, .para-trans, #modalMask')) return;
      if (this.articleEl && this.articleEl.contains(e.target)) return;   /* 正文区域由下方滚轮翻页处理器接管 */
      e.preventDefault();
    }, { passive: false });
    /* 触控板 / 鼠标滚轮滑动翻页（PC / 网页版也支持滑动换页；一次手势只翻一页，Ctrl+滚轮不拦截） */
    let wheelAcc = 0, wheelLast = 0, wheelArmed = true;
    this.articleEl.addEventListener('wheel', e => {
      if (this.mode !== 'page' || IR.$('#readingView').hidden) return;
      if (e.ctrlKey || e.metaKey) return;
      const modalMask = IR.$('#modalMask');
      if (modalMask && !modalMask.hidden) return;
      if (e.target.closest && e.target.closest('.para-trans, #fontPanel, #dictPanel')) return;
      const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!raw) return;
      e.preventDefault();
      const now = Date.now();
      if (!wheelArmed) {
        if (now - wheelLast > 140) { wheelArmed = true; wheelAcc = 0; }
        else { wheelLast = now; return; }
      }
      if (now - wheelLast > 180) wheelAcc = 0;
      wheelLast = now;
      wheelAcc += raw;
      if (Math.abs(wheelAcc) < 24) return;
      if (wheelAcc > 0) this.nextPage(); else this.prevPage();
      wheelAcc = 0;
      wheelArmed = false;
    }, { passive: false });
    const ind = IR.$('#pageIndicator');
    if (ind) ind.addEventListener('click', () => { if (!this._pageJumpEditing) this._startPageJump(); });
  },

  /* ---------- 点词弹窗 ---------- */
  bindPopup() {
    const popup = IR.$('#wordPopup');
    document.addEventListener('mousemove', e => { this._lastMouse = { x: e.clientX, y: e.clientY }; }, { passive: true });
    /* 鼠标移开弹窗（或移开刚点的词）后 1.5 秒自动消失；移回弹窗内取消 */
    document.addEventListener('mousemove', e => {
      if (popup.hidden) return;
      if (popup.contains(e.target)) { this._clearPopupClose(); return; }
      const op = popup._openPoint;
      if (!op) return;
      if (Math.hypot(e.clientX - op.x, e.clientY - op.y) > 16) this._armPopupClose(popup, 1500);
    }, { passive: true });
    popup.addEventListener('mouseenter', () => this._clearPopupClose());
    popup.addEventListener('mouseleave', () => { if (!popup.hidden) this._armPopupClose(popup, 1500); });
    document.addEventListener('click', e => {
      const sel = window.getSelection();
      const selLen = sel ? sel.toString().trim().length : 0;
      /* inPopup 还要看事件原始传播路径（composedPath）：点击后若 popup.innerHTML 被整体替换，
         e.target 会脱离 DOM，此时 closest('.word-popup') 变 null，会误判成「点在弹窗外」而关窗 */
      const inPopup = !!(e.target.closest && e.target.closest('.word-popup')) ||
        (typeof e.composedPath === 'function' && e.composedPath().includes(popup));
      if (selLen <= 1 && !inPopup && !e.target.closest('#selBar') && !e.target.closest('#selTransBtn') && !IR.$('#readingView').hidden) {
        /* 词组优先：点词组里任一个词 → 直接给整组翻译（不是单词） */
        const ph = e.target.closest('.ph');
        if (ph) { this._openPhrasePopup(ph, popup); return; }
        const w = e.target.closest('.w');
        if (w) { this._openPopup(w, popup); return; }
      }
      if (!inPopup && !e.target.closest('#selBar') && !e.target.closest('#selTransBtn')) this._closePopup(popup);
    });
    popup.addEventListener('click', async e => {
      const op = e.target.closest('[data-op]');
      if (!op) return;
      const word = popup.dataset.w, key = popup.dataset.k, display = popup.dataset.d;
      const action = op.dataset.op;
      const isPhrase = popup.dataset.mode === 'ph';
      if (action === 'speak') return IR.tts.speak(display || word);
      if (action === 'cam') return this.dict.open(isPhrase ? String(key || '').replace(/\s+/g, '-') : word);
      if (action === 'cam2') return this.dict.open(String(word || '').split(/\s+/)[0]);
      if (action === 'close') return this._closePopup(popup);
      if (action === 'w') {                                  /* 词组弹窗里的「分开看」：转成单词弹窗 */
        /* 必须 stopPropagation：_openPopup 会整体替换 popup.innerHTML，被点的 chip 随即脱离 DOM；
           事件继续冒泡到 document 时 e.target.closest('.word-popup') 已是 null（父链断了），
           document 处理器会误判成「点在弹窗外」，把刚打开的单词弹窗立刻关掉。 */
        e.stopPropagation();
        let node = (this._phWords || [])[+op.dataset.idx];
        /* 旧引用可能已因翻页重排而脱离文档 → 按词面找一个当前活着的同名词节点做锚点 */
        if (!node || (node.isConnected === false)) {
          const w = (node && node.dataset && node.dataset.w) || (op.textContent || '').trim();
          if (w) {
            try { node = document.querySelector('.article .w[data-w="' + (window.CSS && CSS.escape ? CSS.escape(w) : w) + '"]') || null; }
            catch (err) { node = null; }
          }
        }
        if (node) this._openPopup(node, popup);
        else IR.toast('这个词已不在当前页面（可能已翻页重排），请重新点词组', 'err');
        return;
      }
      if (action === 'trans' || action === 'ai-word') {
        const isAi = action === 'ai-word';
        if (isPhrase && isAi) return;
        popup.dataset.manualTrans = '1';
        const box = IR.$('[data-trans]', popup);
        box.hidden = false;
        box.innerHTML = `<span class="wp-trans-note">${isAi ? 'AI 单词翻译中…' : '翻译中…'}</span>`;
        this._placePopup(popup, popup._anchor);
        try {
          let r;
          if (isAi) {
            if (!IR.ai || typeof IR.ai.translateWord !== 'function') throw new Error('AI 模块未加载');
            if (typeof IR.ai.active === 'function' && !IR.ai.active()) throw new Error('还没有导入大模型：请先到「设置 → 大模型」导入并选择模型');
            r = await IR.ai.translateWord(word);
          } else {
            /* 手动点「翻译」时强制重新请求翻译平台，不直接返回词表里已有的旧释义；单词会自动取完整词典义项 */
            r = await this._translateWord(isPhrase ? key : word, { fresh: true });
          }
          if (popup.hidden || popup.dataset.w !== word) return;   /* 弹窗已关或已换词 */
          this._renderTransResult(popup, r, isPhrase);
          /* 手动翻译结果不自动写入词库：等用户点单条释义并入，或点「覆盖」用全部释义替换 */
        } catch (err) {
          if (popup.hidden || popup.dataset.w !== word) return;
          box.innerHTML = `<span style="color:var(--danger)">${IR.esc(err.message)}</span>`;
          this._placePopup(popup, popup._anchor);
        }
        return;
      }
      if (action === 'overwrite-sense') {
        if (popup.dataset.mode !== 'word') return;
        const text = String(popup.dataset.transText || '').trim();
        if (!text) return;
        /* 用这次翻译/词典的全部释义完全替换词库原释义（清空原有内容，并锁定不再自动并入离线旧释义） */
        popup.dataset.m = text;
        popup.dataset.overwritten = '1';
        delete popup.dataset.userMerged;
        const meanEl = IR.$('[data-res]', popup);
        if (meanEl) meanEl.innerHTML = IR.escLines(text);
        const hint = IR.$('.wp-trans-hint', popup);
        if (hint) hint.textContent = '已用这次翻译覆盖词库释义（原有释义已清空）';
        IR.$$('.wp-trans-sense[data-sense]', popup).forEach(btn => {
          btn.disabled = true;
          btn.classList.add('added');
          btn.innerHTML = IR.esc(btn.dataset.sense || '') + '<i>✓ 已加入</i>';
          btn.title = '已在词库中';
        });
        this._placePopup(popup, popup._anchor);
        await IR.vocab.setMeaning(key, text, display, this._vocabOpts({ locked: true }, popup._bi));
        IR.toast('已覆盖词库释义', 'ok');
        return;
      }
      if (action === 'examples') {
        if (isPhrase) return;
        const box = IR.$('[data-examples]', popup);
        if (!box) return;
        if (!box.hidden) {                 /* 已展开：再点收起 */
          box.hidden = true;
          op.classList.remove('on');
          this._placePopup(popup, popup._anchor);
          return;
        }
        box.hidden = false;
        op.classList.add('on');
        if (box.dataset.loaded === '1') {  /* 已加载过：直接展开 */
          this._placePopup(popup, popup._anchor);
          return;
        }
        if (box.dataset.loading === '1') return;
        box.dataset.loading = '1';
        box.innerHTML = '<span class="wp-trans-note">例句加载中…</span>';
        this._placePopup(popup, popup._anchor);
        try {
          const r = IR.translate && typeof IR.translate.wordExamples === 'function'
            ? await IR.translate.wordExamples(word)
            : { engine: '词典', examples: [] };
          if (popup.hidden || popup.dataset.w !== word) return;
          const list = (r && r.examples) || [];
          if (!list.length) {
            box.innerHTML = '<span class="wp-trans-note">暂时没有找到这个单词的常见例句</span>';
          } else {
            box.innerHTML = `<div class="wp-ex-head">常见例句<span>${IR.esc((r && r.engine) || '词典')}</span></div>` +
              list.map((ex, i) => `<div class="wp-ex-item"><div class="wp-ex-en">${i + 1}. ${IR.esc(ex.en)}</div>` +
                (ex.zh ? `<div class="wp-ex-zh">${IR.esc(ex.zh)}</div>` : '') + '</div>').join('');
          }
          box.dataset.loaded = '1';
          this._placePopup(popup, popup._anchor);
        } catch (err) {
          if (popup.hidden || popup.dataset.w !== word) return;
          box.dataset.loading = '';
          box.innerHTML = `<span class="wp-trans-note" style="color:var(--danger)">${IR.esc(err.message || '例句加载失败')}</span>`;
          this._placePopup(popup, popup._anchor);
        }
        box.dataset.loading = '';
        return;
      }
      if (action === 'add-sense') {
        const sense = op.dataset.sense || '';
        if (!sense) return;
        /* 以弹窗当前展示的合并释义为基准（含离线词典释义），把新意思单独一行并入 */
        const base = popup.dataset.m || '';
        const merged = IR.vocab.mergeMeanings ? IR.vocab.mergeMeanings(base, sense) : (base ? base + '\n' + sense : sense);
        if (!merged) return;
        popup.dataset.m = merged;
        popup.dataset.userMerged = '1';
        const meanEl = IR.$('[data-res]', popup);
        if (meanEl) meanEl.innerHTML = IR.escLines(merged);
        const markAdded = cur => IR.$$('.wp-trans-sense[data-sense]', popup).forEach(btn => {
          if (!this._meaningIsNew(cur, btn.dataset.sense || '')) {
            btn.disabled = true;
            btn.classList.add('added');
            btn.innerHTML = IR.esc(btn.dataset.sense || '') + '<i>✓ 已加入</i>';
            btn.title = '已并入词库';
          }
        });
        markAdded(merged);
        this._placePopup(popup, popup._anchor);
        await IR.vocab.setMeaning(key, merged, display, this._vocabOpts({}, popup._bi));
        /* 等待写库期间离线词典可能刚返回并合并了更多释义 → 以最新展示为准再落一次库 */
        const latest = popup.dataset.m || merged;
        if (latest !== merged) {
          await IR.vocab.setMeaning(key, latest, display, this._vocabOpts({}, popup._bi));
          if (meanEl) meanEl.innerHTML = IR.escLines(latest);
          markAdded(latest);
          this._placePopup(popup, popup._anchor);
        }
        IR.toast('已并入词库：' + sense, 'ok');
        return;
      }
      if (action === 'new' || action === 'learning' || action === 'known') {
        await IR.vocab.mark(key, display, action, popup.dataset.m || undefined, this._vocabOpts({}, popup._bi));   /* 带上已查到的中文 */
        this._restyleWord(key, action);
        IR.toast(display + ' → ' + IR.vocab.statusText[action]);
        this._updateAfterMark();
        this._closePopup(popup);
      }
    });
  },

  /* 记录词条出处：内部 source 保持 reader 不变，另存书名/章节/段落，词库来源悬浮可见 */
  _vocabOpts(extra, bi) {
    const b = this.currentBook;
    const pos = (typeof bi === 'number' && bi >= 0) ? bi : this._currentPosBi();
    return Object.assign({
      source: 'reader',
      origin: { book: b ? b.title : '', chapter: this._chapterAt(pos), bi: pos >= 0 ? pos : null }
    }, extra || {});
  },

  _openPopup(span, popup) {
    const word = span.dataset.w;
    const key = span.dataset.k || word.toLowerCase();
    const entry = IR.vocab.cache.find(e => e.word === key);
    const bi = span.closest && span.closest('[data-bi]') ? +span.closest('[data-bi]').dataset.bi : -1;
    popup._bi = bi;
    /* 点词即入生词本：没入库的词一点就收进生词本（之后可改标在学/已学） */
    if (!entry) IR.vocab.mark(key, word, 'new', undefined, this._vocabOpts({}, bi));
    const status = entry ? entry.status : 'new';
    const statusLabel = IR.vocab.statusText[status] || '生词';
    popup.innerHTML = `
      <button class="wp-close" data-op="close">✕</button>
      <div class="wp-head">
        <span class="wp-word" style="color:${status === 'unknown' ? 'var(--w-unknown)' : status === 'learning' ? 'var(--w-learning)' : 'var(--text)'}">${IR.esc(word)}</span>
        <span class="wp-status">${statusLabel}${key !== word.toLowerCase() ? ' · ' + IR.esc(key) : ''}</span>
      </div>
      <div class="wp-phon">
        <button class="btn btn-sm wp-speak" data-op="speak" style="margin-right:.4rem">
          <svg class="speaker-icon" viewBox="0 0 13 11" xmlns="http://www.w3.org/2000/svg"><path d="M0 3.5h2L5 .8v9.4L2 7.5H0z" fill="currentColor"/><path d="M7 2.8a3 3 0 0 1 0 5.4M8.8 1.2a5 5 0 0 1 0 8.6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>
          发音
        </button>
        <span>本地 TTS</span><span class="wp-phonetic" data-phon></span>
      </div>
      <div class="wp-meaning" data-res>${entry && entry.meaning ? IR.escLines(entry.meaning) : '<span class="wp-dict-note">离线词典未收录，正在自动翻译…</span>'}</div>
      <div class="wp-trans" data-trans hidden></div>
      <div class="wp-examples" data-examples hidden></div>
      <div class="wp-actions">
        <button class="btn btn-sm st-learning" data-op="learning" style="${status === 'learning' ? 'background:var(--w-learning);color:#fff' : ''}">标为在学</button>
        <button class="btn btn-sm st-known" data-op="known">标为已学</button>
        <button class="btn btn-sm st-new" data-op="new">＋ 生词本</button>
        <button class="btn btn-sm btn-ghost" data-op="trans">翻译</button>
        <button class="btn btn-sm btn-ghost" data-op="cam">剑桥词典</button>
        <button class="btn btn-sm btn-ghost" data-op="ai-word">AI 单词翻译</button>
        <button class="btn btn-sm btn-ghost" data-op="examples" title="展开常见例句">例句</button>
      </div>`;
    popup.dataset.mode = 'word';
    popup.dataset.w = word;
    popup.dataset.k = key;
    popup.dataset.d = word;
    popup.dataset.m = entry && entry.meaning ? entry.meaning : '';   /* 当前已知的中文释义（标记时随词入库） */
    delete popup.dataset.userMerged;
    delete popup.dataset.overwritten;
    delete popup.dataset.manualTrans;
    delete popup.dataset.transText;
    popup.classList.remove('wp-wide');
    popup.hidden = false;
    const r = this._anchorRect(span);
    popup._anchor = r;
    this._clearPopupClose();
    popup._openPoint = this._lastMouse ? { x: this._lastMouse.x, y: this._lastMouse.y } : null;
    this._placePopup(popup, r);
    if (IR.settings.data.tts.autoSpeak !== false) IR.tts.speak(word);

    /* M3：异步查询离线词典，查到后填充音标与释义（弹窗可能已关闭，需判空）；
       词典释义同步回存词表，下次点词直接用，不消耗翻译接口 */
    const phonEl = IR.$('[data-phon]', popup);
    const meanEl = IR.$('[data-res]', popup);
    if (phonEl || meanEl) {
      IR.dict.lookup(word).then(res => {
        if (popup.hidden || popup.dataset.w !== word) return;   // 弹窗已关或已换词，放弃更新
        if (res) {
          if (phonEl && res.phonetic) phonEl.textContent = '/' + res.phonetic + '/';
          /* 用户点过「覆盖」的词释义已锁定：不再把离线词典旧释义重新并回来 */
          const locked = popup.dataset.overwritten === '1' || !!(entry && entry.meaningLocked);
          if (res.meaning && !locked) {
            /* 词表里已有翻译释义（如「愚蠢的」）时与离线词典释义合并展示/入库：词典在前、原有释义在后，不丢任何一边 */
            const prev = popup.dataset.m || '';
            const combined = IR.vocab.mergeMeanings ? IR.vocab.mergeMeanings(res.meaning, prev) : res.meaning;
            popup.dataset.m = combined;
            if (meanEl) {
              let html = '';
              if (res.pos) html += '<span class="pos">' + IR.esc(res.pos) + '</span>';
              html += IR.escLines(combined);
              meanEl.innerHTML = html;
              this._placePopup(popup, popup._anchor);
            }
            this._persistMeaning(popup, combined);
          }
        }
        /* 查不到：保留现有占位文案（自动翻译会接着填充译文） */
      }).catch(() => { /* 离线词典查询失败，静默降级 */ });
    }

    /* 自动翻译：点词即出译文（设置里可关）；词表里已有中文就不再消耗接口 */
    if (!(entry && entry.meaning)) this._autoTranslate(popup, word);
  },

  /* 词组弹窗：点词组 → 直接给整组中文（优先离线词组库，其次在线翻译词组本身）。
     组内单词不单独标记（词组作为一个整体翻译），但给「分开看」入口可切到单词弹窗。 */
  _openPhrasePopup(ph, popup) {
    const surface = ph.dataset.ph || '';
    const base = (ph.dataset.phk || surface).toLowerCase();
    if (!surface) return;
    const offMeaning = (IR.phrases && typeof IR.phrases.get === 'function') ? IR.phrases.get(base) : '';
    const kids = Array.from(ph.children).filter(c => c.classList && c.classList.contains('w'));
    this._phWords = kids;
    const chips = kids.map((k, idx) =>
      `<button class="wp-chip" data-op="w" data-idx="${idx}">${IR.esc(k.dataset.w || '')}</button>`).join('<span class="wp-chip-sep">·</span>');
    popup.innerHTML = `
      <button class="wp-close" data-op="close">✕</button>
      <div class="wp-head">
        <span class="wp-word wp-word-ph" style="color:var(--w-unknown)">${IR.esc(surface)}</span>
        <span class="wp-status">词组${base !== surface.toLowerCase() ? ' · ' + IR.esc(base) : ''}</span>
      </div>
      <div class="wp-phon">
        <button class="btn btn-sm wp-speak" data-op="speak" style="margin-right:.4rem">
          <svg class="speaker-icon" viewBox="0 0 13 11" xmlns="http://www.w3.org/2000/svg"><path d="M0 3.5h2L5 .8v9.4L2 7.5H0z" fill="currentColor"/><path d="M7 2.8a3 3 0 0 1 0 5.4M8.8 1.2a5 5 0 0 1 0 8.6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>
          整组发音
        </button>
        <span>本地 TTS</span>
      </div>
      <div class="wp-meaning" data-res>${offMeaning ? IR.escLines(offMeaning) : '<span class="wp-dict-note">正在翻译词组…</span>'}</div>
      <div class="wp-trans" data-trans hidden></div>
      <div class="wp-split">分开看：${chips || '<span class="wp-dict-note">—</span>'}</div>
      <div class="wp-actions">
        <button class="btn btn-sm btn-ghost" data-op="trans">翻译词组</button>
        <button class="btn btn-sm btn-ghost" data-op="cam">剑桥词典</button>
      </div>`;
    popup.dataset.mode = 'ph';
    popup.dataset.w = surface;
    popup.dataset.k = base;
    popup.dataset.d = surface;
    popup.dataset.m = offMeaning || '';
    popup._bi = ph.closest && ph.closest('[data-bi]') ? +ph.closest('[data-bi]').dataset.bi : -1;
    delete popup.dataset.userMerged;
    popup.classList.remove('wp-wide');
    popup.hidden = false;
    const r = ph.getBoundingClientRect();
    popup._anchor = r;
    this._clearPopupClose();
    popup._openPoint = this._lastMouse ? { x: this._lastMouse.x, y: this._lastMouse.y } : null;
    this._placePopup(popup, r);
    if (IR.settings.data.tts.autoSpeak !== false) IR.tts.speak(surface);
    /* 离线词组库没收录 → 在线翻译整组 */
    if (!offMeaning) this._autoTranslate(popup, surface, base);
  },

  /* 释义回填/合并：弹窗当前释义与传入释义按行合并（已有词典释义 + 新翻译都保留），并写入词表 */
  _persistMeaning(popup, text) {
    if (popup.dataset.overwritten === '1') return;   /* 已被用户「覆盖」钉住，不再自动合并 */
    const t = String(text || '').trim();
    if (!t) return;
    const cur = String(popup.dataset.m || '').trim();
    const merged = cur && cur !== t
      ? (IR.vocab.mergeMeanings ? IR.vocab.mergeMeanings(cur, t) : cur)
      : t;
    popup.dataset.m = merged;
    const key = popup.dataset.k;
    if (key && IR.vocab.setMeaning) IR.vocab.setMeaning(key, merged, popup.dataset.d || undefined, this._vocabOpts({}, popup._bi));
  },

  /* 判断新释义是否尚未收录（忽略空格与常见标点差异） */
  _meaningIsNew(existing, sense) {
    const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const a = norm(existing), b = norm(sense);
    if (!b) return false;
    if (!a) return true;
    return !a.includes(b);
  },

  /* 弹窗定位：靠左的词向右展开、靠右的词向左展开；下方放不下就翻到词上方，
     内容异步变长（词典/翻译/并入新释义后）可重复调用，始终不出视口 */
  _placePopup(popup, r) {
    if (!popup || popup.hidden) return;
    if (!r) r = popup._anchor || { left: (innerWidth || 1200) / 2, right: (innerWidth || 1200) / 2, top: 96, bottom: 112, width: 0 };
    const vw = innerWidth || 1200, vh = innerHeight || 800;
    const pw = popup.offsetWidth, ph = popup.offsetHeight;
    if (!pw || !ph) return;
    const margin = 10, gap = 8;
    let x;
    if (r.left < 96) x = r.left - 4;                    /* 靠最左：往右弹 */
    else if (vw - r.right < 96) x = r.right - pw + 4;   /* 靠最右：往左弹 */
    else x = r.left + r.width / 2 - pw / 2;
    x = Math.max(margin, Math.min(x, vw - pw - margin));
    let y;
    const below = r.bottom + gap;
    const above = r.top - gap - ph;
    if (below + ph <= vh - margin) y = below;           /* 下方放得下 */
    else if (above >= margin) y = above;                /* 靠下：翻到词上方 */
    else {
      y = r.top > vh - r.bottom ? above : below;        /* 上下都紧张：选空间大的一侧并夹在视口内 */
      y = Math.max(margin, Math.min(y, Math.max(margin, vh - ph - margin)));
    }
    popup.style.left = x + 'px';
    popup.style.top = y + 'px';
  },

  /* 鼠标离开单词弹窗后 1.5 秒自动收起（进入弹窗则取消） */
  _clearPopupClose() {
    if (this._popupCloseTimer) { clearTimeout(this._popupCloseTimer); this._popupCloseTimer = null; }
  },
  _armPopupClose(popup, delay) {
    if (this._popupCloseTimer) return;
    this._popupCloseTimer = setTimeout(() => {
      this._popupCloseTimer = null;
      if (!popup.hidden && !(popup.matches && popup.matches(':hover'))) this._closePopup(popup);
    }, delay == null ? 1500 : delay);
  },

  /* 渲染单词「翻译」结果：新释义可点击并入词库，已有释义显示为普通文本；
     右上角「覆盖」按钮可用这次翻译/词典的全部释义直接替换词库原释义 */
  _renderTransResult(popup, r, isPhrase) {
    const box = IR.$('[data-trans]', popup);
    if (!box) return;
    const text = String(r.text || '').trim();
    const lines = text.split(/\r?\n+/).map(s => s.trim()).filter(Boolean);
    const isWord = popup.dataset.mode === 'word' && !isPhrase;
    const key = popup.dataset.k;
    const entry = isWord && IR.vocab.cache ? IR.vocab.cache.find(e => e.word === key) : null;
    const cur = isWord ? (popup.dataset.m || (entry && entry.meaning) || '') : '';
    if (isWord) popup.dataset.transText = text;
    let hasNew = false;
    const body = (lines.length ? lines : [text]).map(line => {
      if (!isWord) return IR.esc(line);
      if (!this._meaningIsNew(cur, line)) return `<span class="wp-trans-has">${IR.esc(line)}</span>`;
      hasNew = true;
      return `<button type="button" class="wp-trans-sense" data-op="add-sense" data-sense="${IR.esc(line)}" title="点击把这个意思并入词库">${IR.esc(line)}<i>＋</i></button>`;
    }).join('<br>');
    const head = isWord
      ? `<div class="wp-trans-head"><b>${IR.esc(r.engine)}</b><button type="button" class="wp-trans-overwrite" data-op="overwrite-sense" title="用这次翻译的全部释义覆盖词库，原有释义会被清空">覆盖</button></div>`
      : `<b>${IR.esc(r.engine)}</b>：`;
    box.innerHTML = head + '<div class="wp-trans-body">' + body + '</div>' +
      (isWord ? `<div class="wp-trans-hint">${hasNew ? '点击单条释义可并入词库（保留原有释义）；点右上「覆盖」可用全部释义替换原释义' : '释义均已在词库中；点右上「覆盖」可用这次翻译替换原释义'}</div>` : '');
    this._placePopup(popup, popup._anchor);
  },

  /* 在线翻译（内存缓存 300 条，超限整体清空）；词表里已有中文的词直接用，不消耗接口。
     opts.fresh=true 用于手动点「翻译」：跳过节流词表与缓存，强制重新请求翻译平台 */
  _transCache: new Map(),
  async _translateWord(word, opts) {
    const k = (word || '').toLowerCase();
    const fresh = !!(opts && opts.fresh);
    /* 词组优先：多词短语（tear down / in spite of）直接用离线词组库，不消耗翻译接口 */
    const pm = (IR.phrases && typeof IR.phrases.get === 'function') ? IR.phrases.get(k) : '';
    if (pm) return { engine: '词组库', text: pm };
    /* 再查词表（含词形还原：running → run），已有释义就不再调翻译接口；词表优先于缓存，保证改词表后即时生效 */
    if (!fresh && IR.vocab.cache) {
      for (const c of IR.lemmas(k)) {
        const e = IR.vocab.cache.find(x => x.word === c);
        if (e && e.meaning && e.meaning.trim()) {
          const r = { engine: '词表', text: e.meaning.trim() };
          if (this._transCache.size > 300) this._transCache.clear();
          this._transCache.set(k, r);
          return r;
        }
      }
    }
    const hit = !fresh && this._transCache.get(k);
    if (hit) return hit;
    const r = await IR.translate.run(word);
    if (!fresh) {
      if (this._transCache.size > 300) this._transCache.clear();
      this._transCache.set(k, r);
    }
    return r;
  },
  async _autoTranslate(popup, word, query) {
    const cfg = IR.settings.data.reader || {};
    if (cfg.autoTranslate === false) return;
    const box = IR.$('[data-trans]', popup);
    if (!box) return;
    box.hidden = false;
    box.innerHTML = '<span class="wp-trans-note">翻译中…</span>';
    try {
      const r = await this._translateWord(query || word);   /* query：词组用基形查离线词组库 */
      if (popup.hidden || popup.dataset.w !== word || popup.dataset.manualTrans === '1') return;   /* 弹窗已关/已换词/用户已手动翻译 */
      box.innerHTML = `<b>${IR.esc(r.engine)}</b>：` + IR.escLines(r.text);
      this._persistMeaning(popup, r.text);          /* 译文回存词表 */
      this._placePopup(popup, popup._anchor);
    } catch (err) {
      if (popup.hidden || popup.dataset.w !== word || popup.dataset.manualTrans === '1') return;
      box.innerHTML = `<span class="wp-trans-note" style="color:var(--danger)">${IR.esc(err.message)}</span>`;
      this._placePopup(popup, popup._anchor);
    }
  },

  _closePopup(popup) { this._clearPopupClose(); popup.hidden = true; popup.classList.remove('wp-wide'); },

  /* 取锚点位置：节点若已脱离文档（翻页重排/整段重绘）宽高会是 0，
     此时回退到屏幕中上方，避免弹窗跑到左上角。 */
  _anchorRect(span) {
    let r = null;
    try { r = span && span.getBoundingClientRect ? span.getBoundingClientRect() : null; } catch (e) { r = null; }
    if (!r || (!r.width && !r.height)) {
      const cx = (typeof innerWidth === 'number' ? innerWidth : 800) / 2;
      return { left: cx, right: cx, width: 0, top: 96, bottom: 112 };
    }
    return r;
  },

  /* ---------- 剑桥词典小窗（界面内右侧抽屉，不跳浏览器） ----------
     直接 iframe 剑桥官网会被 X-Frame-Options 拒绝，因此统一走本地转发 /__proxy：
     转发只回传上游内容与 CORS 头（不带 X-Frame-Options），并把页面内的根相对链接
     改写成上游绝对地址（见 serve.py / LocalServer.cs），样式与脚本才能正常加载。
     无本地转发（file:// 直开网页版）时退回系统浏览器打开。 */
  dict: {
    url: '',
    async open(word) {
      const w = String(word || '').trim().toLowerCase();
      if (!w) return;
      const direct = 'https://dictionary.cambridge.org/dictionary/english/' + encodeURIComponent(w);
      this.url = direct;
      const panel = IR.$('#dictPanel'), frame = IR.$('#dictFrame');
      const proxied = IR.translate.localProxyAvailable ? await IR.translate.localProxyAvailable() : false;
      if (!panel || !frame || !proxied) {
        window.open(direct, '_blank');
        if (!proxied) IR.toast('界面内小窗需要本地转发；已改用系统浏览器打开', 'err');
        return;
      }
      const title = IR.$('#dictTitle', panel);
      if (title) title.textContent = w + ' · 剑桥词典';
      const src = '__proxy?url=' + encodeURIComponent(direct);
      frame.dataset.src = src;
      if (frame.getAttribute('src') !== src) frame.setAttribute('src', src);
      IR.$('#dictMask').hidden = false;
      panel.hidden = false;
    },
    close() {
      const panel = IR.$('#dictPanel'), mask = IR.$('#dictMask'), frame = IR.$('#dictFrame');
      if (panel) panel.hidden = true;
      if (mask) mask.hidden = true;
      /* 把 src 清空：停掉页面里的脚本 / 媒体，避免常驻后台 */
      if (frame) { frame.removeAttribute('src'); frame.dataset.src = ''; frame.setAttribute('src', 'about:blank'); }
    },
    reload() {
      const frame = IR.$('#dictFrame');
      if (!frame || !frame.dataset.src) return;
      const src = frame.dataset.src;
      frame.setAttribute('src', 'about:blank');
      setTimeout(() => { frame.setAttribute('src', src); }, 40);
    }
  },

  /* ---------- 全文 / 本段朗读（逐句高亮；全文从当前页第一句开始） ---------- */
  speech: {
    state: 'idle', _token: 0, _queue: [], _scope: 'all', _paraBi: null,
    toggle() {
      if (this.state === 'idle') this.play();
      else if (this.state === 'playing') this.pause();
      else this.resume();
    },
    _syncBtn() {
      const b = IR.$('#btnSpeak');
      if (b) {
        b.textContent = this.state === 'playing' ? '⏸ 暂停' : this.state === 'paused' ? '▶ 继续朗读' : '▶ 朗读全文';
        b.title = this.state === 'idle' ? '从当前页开始朗读全文' : '朗读中（从当前页开始）';
      }
      IR.$$('.para-read').forEach(el => el.classList.toggle('on', this.state !== 'idle' && this._scope === 'para' && +el.dataset.read === +this._paraBi));
    },
    _startBi() {
      const R = IR.reader;
      if (R.mode === 'page' && R.pageEls && R.pageEls[R.pageIndex]) {
        const cur = R.pageEls[R.pageIndex];
        const first = cur.querySelector('[data-bi]');
        if (first) return +first.dataset.bi;
      }
      const top = R._topBi();
      return top >= 0 ? top : 0;
    },
    _collect(fromBi, toBi) {
      const R = IR.reader, queue = [];
      const from = Math.max(0, fromBi | 0), to = Math.min(R.blocks.length - 1, toBi | 0);
      for (let bi = from; bi <= to; bi++) {
        const blk = R.blocks[bi];
        if (!blk || blk.t === 'img' || !blk.text) continue;
        R._splitSentences(blk.text).forEach((s, si) => {
          const text = s.trim();
          if (text && /[A-Za-z\u4e00-\u9fff]/.test(text)) queue.push({ text, bi, si });
        });
      }
      return queue;
    },
    play() {
      const R = IR.reader;
      if (!R.blocks || !R.blocks.length) return;
      if (!IR.tts.canSpeak()) return IR.toast('当前环境不支持语音合成', 'err');
      const queue = this._collect(this._startBi(), R.blocks.length - 1);
      this._start(queue, 'all', null);
    },
    /* 段落末尾的「读」：只读这一段；正在读同一段时再点一次停止 */
    playParagraph(bi) {
      if (this.state !== 'idle' && this._scope === 'para' && this._paraBi === bi) { this.stop(); return; }
      if (!IR.tts.canSpeak()) return IR.toast('当前环境不支持语音合成', 'err');
      const queue = this._collect(bi, bi);
      if (!queue.length) return IR.toast('这一段没有可朗读的文本');
      this._start(queue, 'para', bi);
    },
    _start(queue, scope, paraBi) {
      if (!queue.length) return IR.toast('当前页之后没有可朗读的文本');
      this.stop();
      this.state = 'playing';
      this._queue = queue;
      this._scope = scope;
      this._paraBi = paraBi;
      const token = ++this._token;
      this._syncBtn();
      this._playAt(0, token);
    },
    _playAt(i, token) {
      if (token !== this._token || this.state !== 'playing') return;
      if (i >= this._queue.length) { this.stop(); return; }
      const item = this._queue[i];
      const R = IR.reader;
      R._ensureSentenceVisible(item.bi, item.si);
      R._highlightSentence(item.bi, item.si);
      const cfg = IR.settings.data.tts || {};
      IR.tts._speakInternal(item.text, { rate: cfg.rate || 0.9, voiceURI: cfg.voiceURI || '' }).then(() => {
        if (token === this._token && this.state === 'playing') this._playAt(i + 1, token);
      });
    },
    pause() { this.state = 'paused'; IR.tts.pause(); this._syncBtn(); },
    resume() { this.state = 'playing'; IR.tts.resume(); this._syncBtn(); },
    stop() {
      this._token++; this.state = 'idle';
      this._queue = []; this._scope = 'all'; this._paraBi = null;
      IR.tts.cancel();
      try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
      IR.reader._clearHighlight();
      this._syncBtn();
    }
  },

  /* 翻页模式：确保目标段已排版到某页并自动翻到那一页；滚动模式：确保已渲染并滚到可见位置 */
  _ensureSentenceVisible(bi, si) {
    if (this.mode === 'page') {
      let guard = 0;
      while (this.pageEls && this.rendered <= bi && this.rendered < this.blocks.length && guard++ < 200) this._extendPagesChunk();
      if (!this.pageEls) return;
      const idx = this.pages.findIndex(page => page.some(el => +el.dataset.bi === bi));
      if (idx >= 0 && idx !== this.pageIndex) { this.pageIndex = idx; this._showPage(); }
    } else {
      this._ensureRendered(bi);
      const el = this.articleEl && this.articleEl.querySelector(`[data-bi="${bi}"]`);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.top < 64 || r.bottom > (window.innerHeight || 800) - 20) el.scrollIntoView({ block: 'center', behavior: 'auto' });
      }
    }
  },
  _highlightBlock(bi) {
    this._clearHighlight();
    const el = this.articleEl && this.articleEl.querySelector(`[data-bi="${bi}"]`);
    if (el) { el.classList.add('reading-active'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  },
  _highlightSentence(bi, si) {
    if (this.mode === 'scroll') {
      const el = this.articleEl && this.articleEl.querySelector(`[data-bi="${bi}"] .sent[data-si="${si}"]`);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.top < 70 || r.bottom > (window.innerHeight || 800) - 24) el.scrollIntoView({ block: 'center', behavior: 'auto' });
      }
    }
    IR.$$('.reading-active').forEach(p => p.classList.remove('reading-active'));
    IR.$$('.reading-sentence').forEach(p => p.classList.remove('reading-sentence'));
    const block = this.articleEl && this.articleEl.querySelector(`[data-bi="${bi}"]`);
    if (block) block.classList.add('reading-active');
    const sent = block && block.querySelector(`.sent[data-si="${si}"]`);
    if (sent) sent.classList.add('reading-sentence');
  },
  _clearHighlight() {
    IR.$$('.reading-active').forEach(p => p.classList.remove('reading-active'));
    IR.$$('.reading-sentence').forEach(p => p.classList.remove('reading-sentence'));
  },

  /* ---------- 划词工具条：翻译 / 问 AI（长难句修剪法）/ 划线 ---------- */
  _selectedSentences() {
    const out = [];
    try {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return out;
      const range = sel.getRangeAt(0);
      if (!this.articleEl || !this.articleEl.contains(range.commonAncestorContainer)) return out;
      const blockEl = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement).closest('[data-bi]');
      if (!blockEl) return out;
      const bi = +blockEl.dataset.bi;
      const sents = Array.from(blockEl.querySelectorAll('.sent'));
      for (const sp of sents) {
        try { if (range.intersectsNode(sp)) out.push({ bi, si: +sp.dataset.si, text: sp.textContent.replace(/\s+/g, ' ').trim() }); } catch (e) { /* 忽略 */ }
      }
      if (out.length) return out;
      const text = sel.toString().replace(/\s+/g, ' ').trim();
      if (text) {
        const hit = sents.find(sp => sp.textContent.replace(/\s+/g, ' ').includes(text));
        if (hit) out.push({ bi, si: +hit.dataset.si, text: hit.textContent.replace(/\s+/g, ' ').trim() });
      }
    } catch (e) { /* 忽略 */ }
    return out;
  },
  async toggleSelectionHighlight() {
    const picked = this._selectedSentences();
    if (!picked.length) return IR.toast('请在正文中选中一个完整的句子', 'err');
    const b = this.currentBook;
    if (!b) return;
    b.highlights = Array.isArray(b.highlights) ? b.highlights : [];
    const allOn = picked.every(p => b.highlights.some(h => +h.bi === p.bi && +h.si === p.si));
    if (allOn) {
      for (const p of picked) {
        b.highlights = b.highlights.filter(h => !(+h.bi === p.bi && +h.si === p.si));
        const sp = this.articleEl.querySelector(`[data-bi="${p.bi}"] .sent[data-si="${p.si}"]`);
        if (sp) sp.classList.remove('hl-marked');
      }
      IR.toast('已取消划线', 'ok');
    } else {
      for (const p of picked) {
        if (b.highlights.some(h => +h.bi === p.bi && +h.si === p.si)) continue;
        b.highlights.push({
          id: 'h_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          bi: p.bi, si: p.si, text: p.text, chapter: this._chapterAt(p.bi) || '', createdAt: Date.now()
        });
        const sp = this.articleEl.querySelector(`[data-bi="${p.bi}"] .sent[data-si="${p.si}"]`);
        if (sp) sp.classList.add('hl-marked');
      }
      IR.toast(`已划线 ${picked.length} 句，可在目录的「划线」里集中查看`, 'ok');
    }
    await IR.bookStore.put(b);
    this._renderHighlights();
    this._refreshTocPageNumbers();
  },
  /* 长难句拆解结果：结构化时本地按成分着色 + 整句翻译/主干/难点；旧版纯文本或非 JSON 时原样展示 */
  _renderSentenceAnalysis(r) {
    const st = r && r.structured;
    if (!st || !Array.isArray(st.segments) || !st.segments.length) return IR.esc((r && r.text) || '');
    const roles = (IR.ai && IR.ai.SENTENCE_ROLES) || [
      { id: 'main', label: '主干' }, { id: 'clause', label: '从句' }, { id: 'prep', label: '介词短语' },
      { id: 'nonfinite', label: '非谓语' }, { id: 'appositive', label: '同位语' }, { id: 'modifier', label: '其他修饰' }
    ];
    const labels = (IR.ai && IR.ai.SENTENCE_ROLE_LABELS) || {};
    const labelOf = id => labels[id] || (roles.find(x => x.id === id) || {}).label || '其他修饰';
    const used = roles.map(x => x.id).filter(id => st.segments.some(s => s.role === id));
    const legend = used.map(id => `<span class="sa-chip sa-chip-${id}"><i></i>${IR.esc(labelOf(id))}</span>`).join('');
    let sentenceHtml = '', prev = '';
    st.segments.forEach((seg, i) => {
      let txt = String(seg.text == null ? '' : seg.text);
      if (!txt) return;
      if (i > 0 && prev && !/\s$/.test(prev) && !/^\s/.test(txt) && !/^[.,;:!?%)\]}'’]/.test(txt) && !/[(\[{"'“‘]$/.test(prev)) txt = ' ' + txt;
      const role = labels[seg.role] || roles.some(x => x.id === seg.role) ? seg.role : 'modifier';
      sentenceHtml += `<span class="sa-seg sa-${role}" title="${IR.esc(labelOf(role))}">${IR.esc(txt)}</span>`;
      prev = txt;
    });
    const trans = st.translation
      ? `<div class="sa-card"><div class="sa-kicker">整句翻译</div><div class="sa-translation">${IR.esc(st.translation)}</div></div>`
      : `<div class="sa-card sa-card-missing"><div class="sa-kicker">整句翻译</div><div class="sa-missing">模型没有返回整句翻译，可重新点一次「问 AI」。</div></div>`;
    const skel = [];
    if (st.skeleton) skel.push(`<div class="sa-skeleton-en">${IR.esc(st.skeleton)}</div>`);
    if (st.skeletonTranslation) skel.push(`<div class="sa-skeleton-zh">${IR.esc(st.skeletonTranslation)}</div>`);
    const skeleton = skel.length ? `<div class="sa-card"><div class="sa-kicker">核心主干</div>${skel.join('')}</div>` : '';
    const tip = st.tip ? `<div class="sa-tip"><b>难点解析</b>${IR.esc(st.tip)}</div>` : '';
    return `<div class="sa-wrap"><div class="sa-legend">${legend}</div><div class="sa-sentence">${sentenceHtml}</div>${trans}${skeleton}${tip}</div>`;
  },
  bindSelection() {
    const bar = IR.$('#selBar');
    const transBtn = IR.$('#selTransBtn');
    const aiBtn = IR.$('#selAiBtn');
    const markBtn = IR.$('#selMarkBtn');
    let selText = '', lastRect = null;
    const hideBar = () => { if (bar) bar.hidden = true; if (transBtn) transBtn.hidden = true; };
    const placeBar = rect => {
      if (!bar) return;
      const w = bar.offsetWidth || 210;
      bar.style.left = Math.max(8, Math.min(innerWidth - w - 8, rect.left + rect.width / 2 - w / 2)) + 'px';
      bar.style.top = Math.max(8, rect.top - 46) + 'px';
    };
    const openPopupShell = (titleHtml, initialHtml) => {
      const popup = IR.$('#wordPopup');
      popup.innerHTML = `
        <button class="wp-close" data-op="close">✕</button>
        <div class="wp-head"><span class="wp-word" style="font-size:.98rem">${titleHtml}</span></div>
        <div class="wp-meaning" data-res>${initialHtml}</div>
        <div class="wp-actions">
          <button class="btn btn-sm btn-ghost" data-op="cam2">剑桥查首词 ↗</button>
          <button class="btn btn-sm btn-ghost" data-op="close">关闭</button>
        </div>`;
      popup.dataset.mode = 'sel';
      popup._openPoint = null;
      popup.classList.remove('wp-wide');
      this._clearPopupClose && this._clearPopupClose();
      popup.hidden = false;
      popup.style.left = Math.max(8, Math.min(innerWidth - 340, (lastRect ? lastRect.left : 120))) + 'px';
      popup.style.top = Math.max(8, Math.min((window.innerHeight || 700) - 220, (lastRect ? lastRect.bottom : 120) + 8)) + 'px';
      return popup;
    };
    document.addEventListener('mouseup', e => {
      const tgt = e.target && typeof e.target.closest === 'function' ? e.target : null;
      if (tgt && (tgt.closest('#selBar') || tgt.closest('.word-popup'))) return;
      setTimeout(() => {
        const sel = window.getSelection();
        const text = sel ? sel.toString().trim() : '';
        if (text.length > 1 && !IR.$('#readingView').hidden) {
          selText = text;
          try {
            lastRect = sel.getRangeAt(0).getBoundingClientRect();
            if (bar) { bar.hidden = false; placeBar(lastRect); }
            if (transBtn) transBtn.hidden = false;
          } catch (err) { hideBar(); }
        } else hideBar();
      }, 10);
    });
    if (transBtn) transBtn.addEventListener('click', async () => {
      hideBar();
      if (!selText) return;
      const popup = openPopupShell(`“${IR.esc(selText.slice(0, 60))}${selText.length > 60 ? '…' : ''}”`, '翻译中…');
      popup.dataset.w = selText.split(/\s+/)[0] || '';
      const box = IR.$('[data-res]', popup);
      try {
        const res = await IR.translate.run(selText);
        box.innerHTML = IR.escLines(res.text) + `<span class="wp-dict-note" style="display:block;margin-top:.4rem">via ${res.engine}</span>`;
      } catch (err) {
        box.innerHTML = `<span style="color:var(--danger)">${IR.esc(err.message)}</span>`;
      }
    });
    if (aiBtn) aiBtn.addEventListener('click', async () => {
      hideBar();
      const text = selText;
      if (!text) return;
      if (!IR.ai || typeof IR.ai.analyzeSentence !== 'function') return IR.toast('AI 模块未加载', 'err');
      if (!IR.ai.active()) return IR.toast('还没有导入大模型：请先到「设置 → 大模型」导入并选择模型', 'err');
      const popup = openPopupShell(`问 AI · 长难句拆解`, '<span class="pt-note">正在拆解成分并翻译…</span>');
      popup.dataset.w = text.split(/\s+/)[0] || '';
      popup.classList.add('wp-wide');
      popup._anchor = lastRect || { left: 120, right: 120, top: 96, bottom: 112, width: 0 };
      this._placePopup(popup, popup._anchor);
      const box = IR.$('[data-res]', popup);
      box.classList.add('wp-ai-result');
      try {
        const r = await IR.ai.analyzeSentence(text);
        box.innerHTML = `<div class="wp-ai-body">${this._renderSentenceAnalysis(r)}</div><span class="wp-dict-note" style="display:block;margin-top:.45rem">via ${IR.esc(r.engine)}</span>`;
      } catch (err) {
        box.innerHTML = `<span style="color:var(--danger)">${IR.esc(err.message)}</span>`;
      }
      this._placePopup(popup, popup._anchor);
    });
    if (markBtn) markBtn.addEventListener('click', async () => {
      hideBar();
      await this.toggleSelectionHighlight();
    });
  },

  /* ---------- 本篇高频词清单（未学 · 生词本 · 在学；已学不计） ---------- */
  openWordList() {
    const R = this;
    const counts = new Map();
    for (const b of R.blocks) {
      if (b.t === 'img' || !b.text) continue;
      for (const seg of IR.tokenize(b.text)) {
        if (!IR.WORD_RE.test(seg)) continue;
        const { key, status } = R.wordStatusOf(seg);   /* 保留「生词本(new)」与「在学」的区别 */
        if (status === 'known') continue;              /* 已学不统计 */
        const e = counts.get(key) || { display: seg, count: 0, status };
        e.count++;                                      /* 这里统计【出现次数】，按频次排序 */
        counts.set(key, e);
      }
    }
    const list = Array.from(counts.entries()).sort((a, b) => b[1].count - a[1].count);
    if (!list.length) return IR.toast('本文没有未学 / 在学的词了——全在你的词库里，太强了！', 'ok');
    const total = list.reduce((s, x) => s + x[1].count, 0);
    IR.modal.open(`
      <h3>本篇高频词 ${list.length} 个（共出现 ${total.toLocaleString()} 次）<button class="btn btn-sm btn-ghost modal-close" data-x>✕ 关闭</button></h3>
      <div class="modal-body">
        <div class="settings-row" style="gap:.5rem">
          <button class="btn btn-sm" data-all="learning">全部标为在学</button>
          <button class="btn btn-sm" data-all="known">全部标为已学</button>
          <span class="settings-note" style="margin:0">只含未学 · 生词本 · 在学 · 按出现频次排序 · 标记后立即重新着色</span>
        </div>
        <div class="wordlist">
          ${list.slice(0, 300).map(([w, e]) => `
            <div class="wl-row" data-k="${IR.esc(w)}">
              <span class="wl-word">${IR.esc(e.display)}</span>
              <span class="wl-count">×${e.count}</span>
              <span class="chip st-${e.status}">${IR.vocab.statusText[e.status] || '生词'}</span>
              <span class="v-ops">
                <button class="btn btn-sm st-learning" data-op="learning">在学</button>
                <button class="btn btn-sm st-known" data-op="known">已学</button>
              </span>
            </div>`).join('')}
        </div>
      </div>`, box => {
      box.addEventListener('click', async e => {
        if (e.target.closest('[data-x]')) { IR.modal.close(); return; }
        const all = e.target.closest('[data-all]');
        if (all) {
          const status = all.dataset.all;
          await IR.vocab.bulkMark(list.map(([w]) => w), status);
          for (const [w] of list) R._restyleWord(w, status);
          R._updateAfterMark();
          IR.modal.close();
          IR.toast(`已把 ${list.length} 个词标为「${IR.vocab.statusText[status]}」`, 'ok');
          return;
        }
        const op = e.target.closest('[data-op]');
        if (!op) return;
        const key = op.closest('[data-k]').dataset.k;
        await IR.vocab.mark(key, undefined, op.dataset.op, undefined, this._vocabOpts({}, this.currentBook && this.currentBook.bi));
        R._restyleWord(key, op.dataset.op);
        op.closest('.wl-row').style.opacity = '.35';
        op.disabled = true;
        R._updateAfterMark();
      });
    });
  },

  bindM2() {
    IR.$('#btnSpeak').addEventListener('click', () => this.speech.toggle());
    IR.$('#btnWordList').addEventListener('click', () => this.openWordList());
    IR.$('#btnMode').addEventListener('click', () => this.toggleMode());
    IR.$('#tocFab').addEventListener('click', () => { if (this.tocOpen) this.closeToc(); else this.openToc(); });
    IR.$('#btnTocClose').addEventListener('click', () => this.closeToc());
    IR.$('#tocTabToc').addEventListener('click', () => this.setTocTab('toc'));
    IR.$('#tocTabMarks').addEventListener('click', () => this.setTocTab('marks'));
    IR.$('#tocTabHighlights').addEventListener('click', () => this.setTocTab('highlights'));
    IR.$('#btnBookmark').addEventListener('click', () => this.toggleBookmark());
    /* 剑桥词典小窗：关闭 / 刷新 / 转系统浏览器 / Esc */
    const dictPanel = IR.$('#dictPanel');
    if (dictPanel) {
      IR.$('#btnDictClose', dictPanel).addEventListener('click', () => this.dict.close());
      IR.$('#btnDictReload', dictPanel).addEventListener('click', () => this.dict.reload());
      IR.$('#btnDictOpen', dictPanel).addEventListener('click', () => { if (this.dict.url) window.open(this.dict.url, '_blank'); });
      IR.$('#dictMask').addEventListener('click', () => this.dict.close());
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !dictPanel.hidden) { e.stopPropagation(); this.dict.close(); }
      });
    }
    this.bindSelection();
    this.bindPageNav();
    this.bindFont();
    this._applyFont();
    /* 滚动进度：内存即时更新 + 进度条刷新，落库节流（避免每次滚动写整本书） */
    window.addEventListener('scroll', IR.debounce(() => {
      if (!this.currentBook || IR.$('#readingView').hidden) return;
      if (this.mode === 'scroll') {
        this.currentBook.mode = 'scroll';
        const bi = this._topBi();                 /* 记住视口顶部的段落，下次回到这里 */
        if (bi >= 0) this.currentBook.bi = bi;
        this.currentBook.progress = this._currentProgress();
        this._saveProgressSoon();
        this._updateTocActive();
        this._refreshTocPageNumbers();
        this._updateBookmarkBtn();
      }
      this._updateProgress();
    }, 120), { passive: true });
    /* 关闭 / 切后台时把阅读时长与进度落库 */
    window.addEventListener('pagehide', () => { this._flushRead(); this._stopReadTimer(); });
    /* 翻页模式：窗口尺寸变化 → 按新页高重新分页（窗口大每页内容多，始终填满整页） */
    window.addEventListener('resize', IR.debounce(() => { this._applyTocLayout(); this._repaginate(); }, 180));
    window.addEventListener('orientationchange', () => setTimeout(() => { this._applyTocLayout(); this._repaginate(); }, 260));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { this._flushRead(); this._stopReadTimer(); }
      else if (this._isReadingActive() && !this._readTimer) { this._startReadTimer(this.currentBook); }
    });
    IR.$$('.nav-btn').forEach(b => b.addEventListener('click', () => {
      const isReader = b.dataset.page === 'reader';
      if (!isReader) this.speech.stop();
      /* 目录按钮 / 页码都是全局 fixed 元素，不会随页面切换自动隐藏，要手动收 */
      if (!isReader) {
        this._flushRead();          /* 离开阅读标签：先结算并停表，避免在词库/设置页继续累计阅读时长 */
        this._stopReadTimer();
        this._stopPageRest();      /* 离开阅读标签时暂停后台分页，回来再继续，避免在其他页面抢主线程 */
        this.tocOpen = false;
        if (this._tocResizeTimer) { clearTimeout(this._tocResizeTimer); this._tocResizeTimer = null; }
        this._pageJumpEditing = false;
        const pi = IR.$('#pageIndicator');
        if (pi) pi.classList.remove('editing');
        const rb = IR.$('#readingBody');
        if (rb) { rb.classList.remove('toc-open', 'page-mode'); rb.classList.add('toc-closed'); }
        /* 关键：翻页模式切到词库 / 设置时解除整页滚动锁，否则 body/html 仍 overflow:hidden，设置页滚不动 */
        document.body.classList.remove('reader-toc-open', 'reader-paged');
        IR.$('#tocFab').hidden = true;
        IR.$('#tocSide').hidden = true;
        IR.$('#pageIndicator').hidden = true;
      } else {
        setTimeout(() => {
          this._applyTocLayout(); this._applyMode();
          /* 回到阅读标签且仍停留在书内：恢复计时；仍在书架则不计 */
          if (this._isReadingActive() && !this._readTimer) this._startReadTimer(this.currentBook);
          /* 切回阅读标签：按当前侧栏宽度重新分页（侧栏可能在离开时已收起），并继续后台分片 */
          if (this.mode === 'page' && this.pageEls) {
            if (this.currentBook) this._repaginate();
            else if (this.rendered < this.blocks.length) this._schedulePageRest();
          }
        }, 0);
      }
    }));
  },

  /* ---------- 字体与排版 ---------- */
  _applyFont() {
    const r = IR.settings.data.reader || { fontSize: 18, lineHeight: 2.0, fontFamily: 'serif' };
    const root = document.documentElement;
    root.style.setProperty('--article-font-size', r.fontSize + 'px');
    root.style.setProperty('--article-line-height', r.lineHeight);
    const fam = this.READING_FONTS[r.fontFamily] || this.READING_FONTS.serif;
    root.style.setProperty('--article-font', fam);
  },
  /* 字号 / 行距 / 字体变化后保持阅读位置：翻页模式停在当前页首段所在页，滚动模式停在同一段 */
  _afterTypographyChange(scrollAnchorBi) {
    if (!this.currentBook || !this._isReaderVisible()) return;
    if (this.mode === 'page') { this._repaginate(); return; }
    if (!this.articleEl) return;
    const bi = (typeof scrollAnchorBi === 'number' && scrollAnchorBi >= 0) ? scrollAnchorBi : this._topBi();
    if (bi < 0) return;
    const el = this.articleEl.querySelector(`[data-bi="${bi}"]`);
    if (el) requestAnimationFrame(() => window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + scrollY - 6)));
  },
  /* 把当前字体 / 字号 / 行距同步到页面上所有排版控件（阅读页 Aa 面板 + 设置 → 主题） */
  syncTypographyUI(root) {
    const scope = root || document;
    const r = IR.settings.data.reader || { fontSize: 18, lineHeight: 2.0, fontFamily: 'serif' };
    const fam = this.READING_FONTS[r.fontFamily] ? r.fontFamily : 'serif';
    IR.$$('[data-ff]', scope).forEach(ff => { ff.value = fam; });
    IR.$$('[data-fs-val]', scope).forEach(el => { el.textContent = r.fontSize; });
    IR.$$('[data-lh]', scope).forEach(lh => { lh.value = r.lineHeight; });
    IR.$$('[data-lh-val]', scope).forEach(el => { el.textContent = (+r.lineHeight).toFixed(1); });
  },
  /* 给任意一组排版控件挂事件（root 内找 data-ff / data-fs / data-lh），改完双向同步 */
  bindTypographyControls(root) {
    const scope = root || document;
    if (!scope) return;
    const r = IR.settings.data.reader || (IR.settings.data.reader = { fontSize: 18, lineHeight: 2.0, fontFamily: 'serif' });
    const anchorForChange = () => (this._isReaderVisible() && this.mode === 'scroll') ? this._topBi() : -1;
    const commit = anchor => {
      IR.settings.save();
      this._applyFont();
      this.syncTypographyUI();
      this._afterTypographyChange(anchor);
    };
    IR.$$('[data-fs]', scope).forEach(b => b.addEventListener('click', () => {
      const anchor = anchorForChange();
      r.fontSize = Math.max(12, Math.min(30, (+r.fontSize || 18) + (+b.dataset.fs)));
      commit(anchor);
    }));
    IR.$$('[data-lh]', scope).forEach(lh => lh.addEventListener('input', () => {
      const anchor = anchorForChange();
      r.lineHeight = +lh.value;
      commit(anchor);
    }));
    IR.$$('[data-ff]', scope).forEach(ff => ff.addEventListener('change', () => {
      const anchor = anchorForChange();
      if (!this.READING_FONTS[ff.value]) ff.value = 'serif';
      r.fontFamily = ff.value;
      commit(anchor);
    }));
    this.syncTypographyUI(scope);
  },
  bindFont() {
    const panel = IR.$('#fontPanel');
    IR.$('#btnFont').addEventListener('click', e => { e.stopPropagation(); panel.hidden = !panel.hidden; });
    document.addEventListener('click', e => {
      if (!panel.hidden && !e.target.closest('#fontPanel') && !e.target.closest('#btnFont')) panel.hidden = true;
    });
    this.bindTypographyControls(panel);
    this.syncTypographyUI();
  },

  /* ---------- 阅读进度 ---------- */
  _updateProgress() {
    const pct = this._currentProgress();
    IR.$('#readingProgressBar').style.width = Math.round(pct * 100) + '%';
    IR.$('#readingProgressText').textContent = Math.round(pct * 100) + '%';
  }
};

/* ---------- TTS：本地系统语音 + 外部 TTS API ---------- */
IR.tts = {
  voices: [],            /* 英语音色（或系统可用音色兜底） */
  _allVoices: [],
  _loadTries: 0,
  _audio: null,
  _pendingResolve: null,
  _synthSeq: 0,

  PROVIDERS: {
    local: { name: '本地系统语音', voice: 'Microsoft David / Zira 等（Windows 自带）', model: '' },
    mimo: { name: '小米 MiMo', baseUrl: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.5-tts', voice: 'default_en', placeholder: '英文女声：default_en；也可填其它音色 ID' },
    doubao: { name: '豆包 · 火山语音合成', baseUrl: 'https://openspeech.bytedance.com/api/v3/tts/unidirectional', model: 'seed-tts-2.0', voice: 'zh_female_vv_uranus_bigtts', placeholder: '音色 ID（如 zh_female_vv_uranus_bigtts）' },
    aliyun: { name: '阿里云百炼 Qwen-TTS', baseUrl: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation', model: 'qwen3-tts-flash', voice: 'Cherry', placeholder: 'Cherry / Ethan / Serena 等' },
    openai: { name: 'OpenAI 兼容 / 自定义（含讯飞等中转）', baseUrl: 'https://api.openai.com/v1', model: 'tts-1', voice: 'alloy', placeholder: 'alloy / nova / shimmer 或服务商音色 ID' }
  },

  /* 加载系统音色：部分浏览器/WebView 的 getVoices() 第一次返回空、onvoiceschanged 也不触发，
     因此加多次重试；若枚举不到带 en 标记的音色，就退回全部系统音色，再不行显示「系统默认英语语音」 */
  load() {
    this._loadTries = 0;
    const gather = () => {
      let all = [];
      try { if ('speechSynthesis' in window) all = speechSynthesis.getVoices() || []; } catch (e) { /* 忽略 */ }
      try {
        if (IR.shell && typeof IR.shell.ttsVoices === 'function') {
          const nv = IR.shell.ttsVoices() || [];
          if (nv.length) {
            const seen = new Set(nv.map(v => v.voiceURI));
            all = nv.concat(all.filter(v => !seen.has(v.voiceURI)));
          }
        }
      } catch (e) { /* 忽略 */ }
      if (all.length) this._allVoices = all;
      const norm = v => {
        const name = String(v.name || '未命名音色');
        const lang = String(v.lang || '');
        const natural = /natural|neural|online|enhanced|premium|aria|jenny|guy|samantha|ava|andrew|emma|brian/i.test(name);
        return { voiceURI: String(v.voiceURI || ''), name, lang, natural };
      };
      const en = this._allVoices.filter(v => /^en([-_]|$)/i.test(String(v.lang || '')) || /english|英语/i.test(String(v.name || '')));
      this.voices = (en.length ? en : this._allVoices).map(norm);
      /* 自然音色排在前面，但保留全部 Windows 原有音色 */
      this.voices.sort((a, b) => (b.natural ? 1 : 0) - (a.natural ? 1 : 0) || a.name.localeCompare(b.name));
      document.dispatchEvent(new CustomEvent('ir:voices'));
    };
    gather();
    try {
      if ('speechSynthesis' in window) {
        speechSynthesis.onvoiceschanged = gather;
        if (!this._onVoicesBound) {
          this._onVoicesBound = true;
          speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', gather);
        }
      }
    } catch (e) { /* 忽略 */ }
    [120, 350, 800, 1600, 2600].forEach(ms => setTimeout(gather, ms));
  },
  voiceLabel(v) {
    return v.name + (v.lang ? '（' + v.lang + '）' : '') + (v.natural ? ' · 自然' : '');
  },
  hasNatural() { return this.voices.some(v => v.natural); },

  /* 外部 TTS 配置（保存在 settings.tts.api） */
  apiCfg() {
    const t = (IR.settings.data && IR.settings.data.tts) || {};
    const a = t.api || {};
    return {
      engine: t.engine === 'api' ? 'api' : 'local',
      provider: a.provider || 'mimo',
      apiKey: String(a.apiKey || '').trim(),
      baseUrl: String(a.baseUrl || '').trim(),
      model: String(a.model || '').trim(),
      voice: String(a.voice || '').trim(),
      resourceId: String(a.resourceId || '').trim()
    };
  },
  apiReady(cfg) {
    cfg = cfg || this.apiCfg();
    if (cfg.engine !== 'api') return false;
    if (cfg.provider === 'openai') return !!(cfg.apiKey && (cfg.baseUrl || 'https://api.openai.com/v1'));
    return !!cfg.apiKey;
  },
  canSpeak() { return this.apiReady() || ('speechSynthesis' in window); },
  _apiFetch(url, opts) {
    if (IR.translate && typeof IR.translate.apiFetch === 'function') return IR.translate.apiFetch(url, opts);
    return fetch(url, opts);
  },
  _errText(txt, r) {
    let msg = String(txt || '').slice(0, 220);
    try { const j = JSON.parse(txt); msg = (j.error && (j.error.message || j.error.code || j.error)) || j.message || j.error_msg || msg; } catch (e) { /* 非 JSON */ }
    if (typeof msg === 'object') msg = JSON.stringify(msg);
    return msg || ('HTTP ' + (r ? r.status : '?'));
  },
  _dataUrl(mime, b64) { return `data:${mime};base64,${b64}`; },

  async _synthesize(text, cfg) {
    const provider = cfg.provider || 'mimo';
    const key = cfg.apiKey;
    if (!key) throw new Error('未填写 API Key');
    const cleanBase = (u) => String(u || '').trim().replace(/\/+$/, '');
    const base = cleanBase(cfg.baseUrl || (this.PROVIDERS[provider] || {}).baseUrl || '');
    const model = cfg.model || (this.PROVIDERS[provider] || {}).model || '';
    const voice = cfg.voice || (this.PROVIDERS[provider] || {}).voice || '';
    const jsonPost = async (url, headers, body) => {
      const r = await this._apiFetch(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body) });
      if (!r || r.ok === false) throw new Error(this._errText(await r.text().catch(() => ''), r));
      return r;
    };

    if (provider === 'mimo') {
      const url = (base || 'https://api.xiaomimimo.com/v1').replace(/\/chat\/completions$/i, '') + '/chat/completions';
      const r = await jsonPost(url, { 'api-key': key, 'Authorization': 'Bearer ' + key }, {
        model, messages: [
          { role: 'user', content: '你是英语朗读器。请用自然、清晰的英语朗读用户给出的文本，直接输出语音，不要添加任何前后缀。' },
          { role: 'assistant', content: text }
        ],
        audio: { format: 'mp3', voice }
      });
      const j = await r.json().catch(() => ({}));
      const aud = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.audio;
      const data = aud && (aud.data || aud.audio || aud.b64);
      if (!data) throw new Error(this._errText(JSON.stringify(j), r));
      return { url: this._dataUrl('audio/mpeg', data), revoke: false };
    }

    if (provider === 'doubao') {
      const url = base || this.PROVIDERS.doubao.baseUrl;
      const r = await this._apiFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': key, 'X-Api-Resource-Id': cfg.resourceId || 'seed-tts-2.0' },
        body: JSON.stringify({ user: { uid: 'inkladder' }, req_params: { text, speaker: voice, audio_params: { format: 'mp3', sample_rate: 24000 } } })
      });
      if (!r || r.ok === false) throw new Error(this._errText(await r.text().catch(() => ''), r));
      const ct = (r.headers && r.headers.get && r.headers.get('content-type')) || '';
      if (/audio\/|octet-stream/i.test(ct)) {
        const buf = await r.arrayBuffer();
        return { url: URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' })), revoke: true };
      }
      const txt = await r.text();
      /* v3 单向流返回多段 JSON / SSE：data 字段是 base64 音频分片，拼起来即可 */
      let b64 = '';
      const re = /"data"\s*:\s*"([^"]+)"/g;
      let m;
      while ((m = re.exec(txt))) { if (m[1] && m[1] !== '[DONE]') b64 += m[1]; }
      if (!b64) {
        try {
          const j = JSON.parse(txt);
          if (j && j.data) b64 = j.data;
          if (!b64 && j && j.audio) b64 = j.audio;
        } catch (e) { /* 忽略 */ }
      }
      if (!b64) throw new Error(this._errText(txt, r));
      return { url: this._dataUrl('audio/mpeg', b64), revoke: false };
    }

    if (provider === 'aliyun') {
      const url = base || this.PROVIDERS.aliyun.baseUrl;
      const r = await jsonPost(url, { 'Authorization': 'Bearer ' + key }, {
        model, input: { text, language_type: 'English', voice }
      });
      const j = await r.json().catch(() => ({}));
      if (j && j.code) throw new Error(j.message || j.code);
      const aud = j && j.output && j.output.audio;
      if (aud && aud.data) return { url: this._dataUrl('audio/mpeg', aud.data), revoke: false };
      if (aud && aud.url) {
        const r2 = await this._apiFetch(aud.url, { method: 'GET' });
        if (!r2 || r2.ok === false) throw new Error('下载合成音频失败（HTTP ' + (r2 ? r2.status : '?') + '）');
        const buf = await r2.arrayBuffer();
        return { url: URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' })), revoke: true };
      }
      throw new Error(this._errText(JSON.stringify(j), r));
    }

    /* OpenAI 兼容 / 自定义（可接讯飞星辰、OneAPI、NewAPI 等兼容 /audio/speech 的服务） */
    const url = (base || 'https://api.openai.com/v1').replace(/\/audio\/speech$/i, '') + '/audio/speech';
    const r = await this._apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({ model, input: text, voice, response_format: 'mp3' })
    });
    if (!r || r.ok === false) throw new Error(this._errText(await r.text().catch(() => ''), r));
    const buf = await r.arrayBuffer();
    return { url: URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' })), revoke: true };
  },

  _speakLocal(text, rate, voiceURI) {
    if (!('speechSynthesis' in window)) return Promise.resolve(false);
    const u = new SpeechSynthesisUtterance(text);
    const v = this._allVoices.find(x => x.voiceURI === voiceURI) || this.voices.find(x => x.voiceURI === voiceURI);
    if (v) u.voice = v;
    u.rate = rate || 0.9;
    u.lang = (v && v.lang) || 'en-US';
    return new Promise(resolve => {
      let done = false;
      const fin = ok => {
        if (done) return; done = true;
        if (this._pendingResolve === fin) this._pendingResolve = null;
        resolve(ok);
      };
      this._pendingResolve = fin;
      u.onend = () => fin(true);
      u.onerror = () => fin(false);
      try { speechSynthesis.speak(u); } catch (e) { fin(false); }
    });
  },

  _playMedia(url) {
    return new Promise(resolve => {
      let done = false;
      const a = new Audio(url);
      this._audio = a;
      const fin = ok => {
        if (done) return; done = true;
        if (this._pendingResolve === fin) this._pendingResolve = null;
        if (this._audio === a) this._audio = null;
        resolve(ok);
      };
      this._pendingResolve = fin;
      a.onended = () => fin(true);
      a.onerror = () => fin(false);
      const p = a.play();
      if (p && p.catch) p.catch(() => fin(false));
    });
  },

  async _speakInternal(text, opts) {
    text = String(text == null ? '' : text).trim();
    if (!text) return false;
    opts = opts || {};
    const cfg = this.apiCfg();
    const rate = opts.rate != null ? opts.rate : ((IR.settings.data.tts && IR.settings.data.tts.rate) || 0.9);
    const voiceURI = opts.voiceURI != null ? opts.voiceURI : ((IR.settings.data.tts && IR.settings.data.tts.voiceURI) || '');
    if (cfg.engine === 'api' && cfg.apiKey) {
      const seq = ++this._synthSeq;
      try {
        const media = await this._synthesize(text, cfg);
        if (seq !== this._synthSeq) { if (media.revoke) URL.revokeObjectURL(media.url); return false; }
        const ok = await this._playMedia(media.url);
        if (media.revoke) URL.revokeObjectURL(media.url);
        return ok;
      } catch (e) {
        if (seq !== this._synthSeq) return false;
        IR.toast('外部发音失败：' + ((e && e.message) || e) + '；已改用系统语音', 'err');
        /* 失败回退本地语音 */
      }
    }
    return this._speakLocal(text, rate, voiceURI);
  },

  /* 点词 / 词库 / 试听：单次发音（会先停掉上一次） */
  speak(text) {
    const t = String(text == null ? '' : text).trim();
    if (!t) return;
    if (!this.canSpeak()) return IR.toast('当前环境不支持语音合成', 'err');
    this.cancel();
    this._speakInternal(t);
  },
  pause() {
    if (this._audio) { try { this._audio.pause(); } catch (e) { /* 忽略 */ } return; }
    try { if ('speechSynthesis' in window) speechSynthesis.pause(); } catch (e) { /* 忽略 */ }
  },
  resume() {
    if (this._audio) { try { const p = this._audio.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* 忽略 */ } return; }
    try { if ('speechSynthesis' in window) speechSynthesis.resume(); } catch (e) { /* 忽略 */ }
  },
  cancel() {
    this._synthSeq = (this._synthSeq || 0) + 1;
    const fin = this._pendingResolve;
    this._pendingResolve = null;
    if (this._audio) {
      try { this._audio.pause(); this._audio.src = ''; } catch (e) { /* 忽略 */ }
      this._audio = null;
    }
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
    if (fin) fin(false);
  }
};
