/* InkLadder Video — 后台 Service Worker（MV3）
 *
 * 职责：① 视频：识别站点 → 取播放器元数据 → 抓字幕 → 与墨阶词库比对 → 产出「词汇画像」→ 缓存 + 角标。
 *       ② 文章：接收内容脚本抽好的正文 → 用同一套内核分析 → 回传报告 + 阅读模式需要的逐词状态。
 *       ③ 查词：扩展**内置**离线词典（data/dict/<字母>.json，随包分发），点词即查、不依赖墨阶本地服务。
 * 所有跨域请求都放在这里做：扩展 Service Worker 带 host_permissions，可绕开页面 CORS。
 */
import { api, url, fetchWithTimeout, onMessage } from '../shared/api.js';
import * as store from '../shared/store.js';
import { analyze, vocabSummary, ratingOf } from '../shared/analyze.js';
import { parseFreq } from '../shared/freq.js';
import { analyzeArticlePage, articleKey, articleStatuses } from '../shared/article.js';
import { mergeWordMarks, setWordMark, clearWordMark, addHighlight, delHighlight, listHighlights, marksSummary, normalizeMarks, marksMeanings } from '../shared/marks.js';
import * as vs from '../shared/vocab-source.js';
import * as vc from '../shared/vocab-sync.js';
import * as fsx from '../shared/fssync.js';
import * as tr from '../shared/translate.js';
import { createPhrases, scanPhrases } from '../shared/phrases.js';
import {
  detectSite, pickYoutubeTrack, ytJson3Url, ytCaptionUrls, stripPot, pickBilibiliTrack, blAbsUrl, parseSubtitle, textSample
} from '../shared/subs.js';

const VOCAB_TTL_MS = 30 * 60 * 1000;      /* 词表缓存 30 分钟，避免每次分析都打本地服务 */
const ARTICLE_TTL_MS = 5 * 60 * 1000;     /* 文章报告只在内存里留 5 分钟，不落 storage（状态表太大） */

/* ================= 词组库（2.4 万条离线词组） =================
   数据：data/phrases.json（web_accessible_resource，同时也是扩展自身可 fetch 的内部资源）。
   只在 SW 里解析一次、建索引一次，给所有页面共用；内容脚本通过 phraseScan 拿「字符区间」，
   自己不做匹配 —— 单实现，不会与网页版/插件版漂移。 */
let _phr = null, _phrP = null, _phrErr = '';
function ensurePhrases() {
  if (_phr && _phr.isLoaded()) return Promise.resolve(_phr);
  if (_phrP) return _phrP;
  if (!_phr) _phr = createPhrases();
  _phrP = (async () => {
    try {
      const r = await fetch(url('data/phrases.json'), { cache: 'force-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      _phr.load(await r.json());
      _phrErr = '';
    } catch (e) {
      _phrErr = String((e && e.message) || e);
      _phrP = null;                    /* 失败允许下次重试 */
      throw e;
    }
    return _phr;
  })();
  return _phrP;
}

/* ================= 词频表 ================= */
let _freq = null;
async function loadFreq() {
  if (_freq) return _freq;
  try {
    const r = await fetch(url('data/freq-bands.json'));
    _freq = parseFreq(await r.text());
  } catch (e) {
    _freq = { rank: null, count: null, top: 0, meta: null, error: String(e && e.message || e) };
  }
  return _freq;
}

/* ================= 词库联动 ================= */
let _vocab = { map: null, rec: null, link: null, at: 0 };
let _serverBase = '';                     /* 最近一次探测到的本地服务地址（查词复用） */
let _dirName = '';                        /* 已绑定存档目录的名字（展示用） */

/* ---- 直连存档目录（免启动桌面版 / 本地服务） ----
   与桌面版、网页版读的是同一个文件：<存档目录>/vocab.json。
   句柄由设置页选择并持久化在 IndexedDB，后台经离屏文档读写（见 shared/fssync.js）。 */
async function readVocabFromDir() {
  const res = await fsx.dirRead('vocab.json');
  if (!res || !res.ok) return null;
  const arr = vc.parseVocabText(res.text);
  const entries = vs.toEntryPairs(arr);
  const meanings = vc.meaningsFromEntries(arr);
  const root = _dirName || (await dirNameOf()) || '存档目录';
  return { entries, raw: arr, meanings, count: entries.length, root, label: `存档目录 · ${root}` };
}

async function dirNameOf() {
  const st = await fsx.dirStatus();
  if (st && st.ok && st.name) { _dirName = st.name; return st.name; }
  return '';
}

/** 写回成功后，把扩展缓存的词表也同步成刚写入的内容（不必再读一次文件） */
async function refreshCachedVocabFromEntries(source, entries) {
  try {
    const pairs = vs.toEntryPairs(entries);
    const meanings = vc.meaningsFromEntries(entries);
    const rec = await store.getVocab();
    await store.setVocab(source || (rec && rec.source) || 'dir', (rec && rec.label) || '共享词库 vocab.json', pairs, meanings);
  } catch (e) { /* 缓存更新失败不影响已写入的词库 */ }
  _vocab = { map: null, rec: null, link: null, at: 0 };
  _articles.clear();
}

/** 取一个词已保存的释义（优先级：本机兜底覆盖 > 共享词库缓存 > 本地标记里带的释义） */
async function getSenseInfo(word) {
  const w = String(word || '').trim().toLowerCase();
  if (!w) return null;
  try {
    const ov = await store.getSenses();
    if (ov && ov[w] && ov[w].meaning) {
      return { meaning: ov[w].meaning, meaningLocked: !!ov[w].meaningLocked, display: ov[w].display || '', from: 'local', at: ov[w].at || 0 };
    }
  } catch (e) { /* 忽略 */ }
  const v = await ensureVocab(false);
  const mr = v && v.rec && v.rec.meanings && v.rec.meanings[w];
  if (mr && mr.meaning) return { meaning: mr.meaning, meaningLocked: !!mr.meaningLocked, display: '', from: 'vocab' };
  try {
    const m = await ensureMarks(false);
    const wm = m && m.words && m.words[w];
    if (wm && wm.meaning) return { meaning: wm.meaning, meaningLocked: !!wm.meaningLocked, display: '', from: 'mark' };
  } catch (e) { /* 忽略 */ }
  return null;
}

/** 把词库已存释义并进查词结果：未锁定 → 词典释义在前、已存释义按行去重接在后面；
 *  已锁定（用户点过「覆盖」）→ 只用锁定释义，不再把离线词典旧义并回来。 */
async function attachSenseToEntry(entry, word) {
  if (!entry || !entry.ok) return entry;
  let si = await getSenseInfo(word || entry.word);
  if (!si && entry.word && String(entry.word).toLowerCase() !== String(word || '').toLowerCase()) {
    si = await getSenseInfo(entry.word);
  }
  entry.meaningLocked = !!(si && si.meaningLocked);
  entry.vocabMeaning = si ? si.meaning : '';
  entry.vocabMeaningLocked = !!(si && si.meaningLocked);
  if (si && si.meaning) {
    if (si.meaningLocked) {
      entry.meaning = si.meaning;
      entry.lockedFrom = 'vocab';
    } else {
      entry.meaning = vc.mergeMeanings(entry.meaning || '', si.meaning);
    }
  }
  return entry;
}

async function updateMarkMeaning(word, meaning, locked) {
  try {
    const m = await ensureMarks(false);
    const w = String(word || '').trim().toLowerCase();
    const old = w && m && m.words && m.words[w];
    if (!old) return;
    const next = setWordMark(m, w, old.status, old.at, old.prev, meaning, locked);
    await saveMarks(next);
  } catch (e) { /* 标记更新失败不影响释义 */ }
}

/** 把一条完整释义写进存档目录里的 vocab.json（覆盖 / 并入 / 锁定共用） */
async function writeMeaningToDir(word, meaning, display, locked) {
  const cur = await fsx.dirRead('vocab.json');
  if (!cur || !cur.ok) {
    return { ok: false, error: cur && cur.error === 'no-dir' ? '未绑定存档目录' : ((cur && cur.error) || '读取失败') };
  }
  let arr = [];
  try { arr = vc.parseVocabText(cur.text); } catch (e) { arr = []; }
  const r = vc.setEntryMeaning(arr, word, meaning, { display, locked, at: Date.now() });
  if (!r.changed) return { ok: true, changed: 0, via: 'dir' };
  const w = await fsx.dirWrite('vocab.json', vc.stringifyVocab(r.entries));
  if (!w || !w.ok) return { ok: false, error: (w && w.error) || '写入失败' };
  _vocab = { map: null, rec: null, link: null, at: 0 };
  await refreshCachedVocabFromEntries('dir', r.entries);
  return { ok: true, changed: 1, via: 'dir' };
}

/** 把一条完整释义写进共享 vocab.json —— 走墨阶本地服务（未绑定目录时） */
async function writeMeaningToServer(word, meaning, display, locked) {
  const pc = await pcServer(false);
  if (!pc.base) return { ok: false, skipped: 'no-server', error: '未连接墨阶（未绑定存档目录，本地服务也未运行）' };
  let root = '';
  try {
    const ps = await readPcSettings(pc.base, 3000);
    root = (ps && ps.storageDir) || '';
  } catch (e) { /* 用服务默认目录 */ }
  const rq = root ? '&root=' + encodeURIComponent(root) : '';
  let arr = [];
  try {
    const cur = await fetchWithTimeout(`${pc.base}/__store/read?path=vocab.json${rq}`, { cache: 'no-store' }, 3000);
    if (!cur.ok) return { ok: false, error: '读取 vocab.json 失败：HTTP ' + cur.status };
    arr = vc.parseVocabText(await cur.text());
  } catch (e) {
    return { ok: false, error: '读取 vocab.json 失败：' + String((e && e.message) || e) };
  }
  const r = vc.setEntryMeaning(arr, word, meaning, { display, locked, at: Date.now() });
  if (!r.changed) return { ok: true, changed: 0, via: 'server' };
  try {
    const w = await fetchWithTimeout(`${pc.base}/__store/write?path=vocab.json${rq}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: vc.stringifyVocab(r.entries), cache: 'no-store'
    }, 5000);
    if (!w.ok) return { ok: false, error: '写入 vocab.json 失败：HTTP ' + w.status };
  } catch (e) {
    return { ok: false, error: '写入 vocab.json 失败：' + String((e && e.message) || e) };
  }
  _vocab = { map: null, rec: null, link: null, at: 0 };
  await refreshCachedVocabFromEntries('local', r.entries);
  return { ok: true, changed: 1, via: 'server' };
}

async function pushMeaningToShared(word, meaning, display, locked) {
  const s = await store.getSettings();
  if (s.link.writeBack === false) return { ok: false, skipped: 'writeback-off', error: '已关闭词库写回' };
  const d = await writeMeaningToDir(word, meaning, display, locked);
  if (d && d.ok) return d;
  if (d && d.skipped === 'writeback-off') return d;
  const srv = await writeMeaningToServer(word, meaning, display, locked);
  if (srv && srv.ok) return srv;
  const bound = await fsx.dirStatus().then(st => !!(st && st.ok)).catch(() => false);
  return bound ? (d || srv) : (srv || d);
}

/** 卡片「覆盖 / 单条＋并入」落盘：写共享词库；连不上桌面端/目录时先存本机兜底，卡片重开仍能读到。
 *  locked=true（覆盖）→ 词库写 meaningLocked:true，之后不再被离线词典旧义盖回。 */
async function applyWordMeaning(word, meaning, display, lockedIn) {
  const w = String(word || '').trim().toLowerCase();
  const m = String(meaning == null ? '' : meaning).trim().slice(0, 4000);
  if (!w || !m) return { ok: false, error: 'empty', message: '没有可保存的释义' };
  const old = await getSenseInfo(w);
  const locked = lockedIn == null ? !!(old && old.meaningLocked) : !!lockedIn;
  const shared = await pushMeaningToShared(w, m, display || w, locked);
  await updateMarkMeaning(w, m, locked);
  if (shared && shared.ok) {
    try { await store.clearSense(w); } catch (e) { /* 忽略 */ }
  } else {
    try { await store.putSense(w, m, locked, display || w); } catch (e) { /* 忽略 */ }
    _vocab = { map: null, rec: null, link: null, at: 0 };
  }
  _articles.clear();
  return {
    ok: true, word: w, locked, shared: !!(shared && shared.ok),
    via: (shared && shared.ok) ? (shared.via || 'shared') : 'local',
    message: (shared && shared.ok) ? '' : ((shared && (shared.error || shared.skipped)) || '未连接词库，已先存到本机')
  };
}

/** 把一批 {word: status}（以及 {word: meaning}）写回共享 vocab.json（读 → 合并 → 写）。走「已绑定的存档目录」。
 *  removes：要删除的词（取消标记恢复「词库原本没有」）；可省略。
 *  meanings：卡片里查到的释义，新词写入 meaning、已有词释义为空时补全（下次不再耗 API 翻译）。 */
async function pushMarksToDir(changes, removes, meanings) {
  const list = Object.keys(changes || {});
  const rms = Array.isArray(removes) ? removes : [];
  if (!list.length && !rms.length) return { ok: false, skipped: 'empty' };
  const s = await store.getSettings();
  if (s.link.writeBack === false) return { ok: false, skipped: 'writeback-off' };

  const cur = await fsx.dirRead('vocab.json');
  if (!cur || !cur.ok) {
    return { ok: false, error: cur && cur.error === 'no-dir' ? '未绑定存档目录' : ((cur && cur.error) || '读取失败') };
  }
  let arr = [];
  try { arr = vc.parseVocabText(cur.text); } catch (e) { arr = []; }
  let tombs = [];
  try {
    const rt = await fsx.dirRead('vocab-tombstones.json');
    if (rt && rt.ok && rt.text) { const a = JSON.parse(rt.text); if (Array.isArray(a)) tombs = a; }
  } catch (e) { tombs = []; }

  const now = Date.now();
  const r = vc.upsertEntries(arr, changes || {}, now, meanings);
  const rm = rms.length ? vc.removeEntries(r.entries, rms) : { entries: r.entries, removed: 0 };
  let tombs2 = vc.clearTombstones(tombs, Object.keys(changes || {}));
  if (rms.length) tombs2 = vc.addTombstones(tombs2, rms, now);
  const tombChanged = JSON.stringify(tombs2) !== JSON.stringify(tombs);
  const changed = r.changed + rm.removed;
  if (!changed && !tombChanged) return { ok: true, changed: 0, added: 0, updated: 0, removed: 0, via: 'dir' };

  if (changed) {
    const w = await fsx.dirWrite('vocab.json', vc.stringifyVocab(rm.entries));
    if (!w || !w.ok) return { ok: false, error: (w && w.error) || '写入失败' };
  }
  if (tombChanged) {
    try { await fsx.dirWrite('vocab-tombstones.json', JSON.stringify(tombs2, null, 1)); } catch (e) { /* 墓碑写失败不阻塞词库写回 */ }
  }

  /* 文件变了 → 下次分析重读，保证插件自己看到的状态立刻一致 */
  _vocab = { map: null, rec: null, link: null, at: 0 };
  if (changed) await refreshCachedVocabFromEntries('dir', rm.entries);
  return { ok: true, changed, added: r.added, updated: r.updated, removed: rm.removed, via: 'dir' };
}

/** 把一批 {word: status} 写回共享 vocab.json —— 走「墨阶本地服务」（桌面版 17890 / 网页版 8642）。
 *  解决「没绑定目录、但开着墨阶」时，插件里标的词到客户端看不到的问题：
 *  本地服务自带 /__store/read|write，和桌面版 / 网页版读写的是同一份 vocab.json。 */
async function pushMarksToServer(changes, removes, meanings) {
  const list = Object.keys(changes || {});
  const rms = Array.isArray(removes) ? removes : [];
  if (!list.length && !rms.length) return { ok: false, skipped: 'empty' };
  const s = await store.getSettings();
  if (s.link.writeBack === false) return { ok: false, skipped: 'writeback-off' };

  const pc = await pcServer(false);
  if (!pc.base) return { ok: false, skipped: 'no-server', error: '未连接墨阶（未绑定存档目录，本地服务也未运行）' };

  /* 与读词库时同一套定位：先读 settings.json 拿用户的自定义存档目录 storageDir */
  let root = '';
  try {
    const ps = await readPcSettings(pc.base, 3000);
    root = (ps && ps.storageDir) || '';
  } catch (e) { /* 用服务默认目录 */ }
  const rq = root ? '&root=' + encodeURIComponent(root) : '';

  let arr = [];
  try {
    const cur = await fetchWithTimeout(`${pc.base}/__store/read?path=vocab.json${rq}`, { cache: 'no-store' }, 3000);
    if (!cur.ok) return { ok: false, error: '读取 vocab.json 失败：HTTP ' + cur.status };
    arr = vc.parseVocabText(await cur.text());
  } catch (e) {
    return { ok: false, error: '读取 vocab.json 失败：' + String((e && e.message) || e) };
  }
  let tombs = [];
  try {
    const rt = await fetchWithTimeout(`${pc.base}/__store/read?path=vocab-tombstones.json${rq}`, { cache: 'no-store' }, 3000);
    if (rt.ok) { const a = JSON.parse(await rt.text()); if (Array.isArray(a)) tombs = a; }
  } catch (e) { tombs = []; }

  const now = Date.now();
  const up = vc.upsertEntries(arr, changes || {}, now, meanings);
  const rm = rms.length ? vc.removeEntries(up.entries, rms) : { entries: up.entries, removed: 0 };
  let tombs2 = vc.clearTombstones(tombs, Object.keys(changes || {}));
  if (rms.length) tombs2 = vc.addTombstones(tombs2, rms, now);
  const tombChanged = JSON.stringify(tombs2) !== JSON.stringify(tombs);
  const changed = up.changed + rm.removed;
  if (!changed && !tombChanged) return { ok: true, changed: 0, added: 0, updated: 0, removed: 0, via: 'server' };

  if (changed) {
    try {
      const w = await fetchWithTimeout(`${pc.base}/__store/write?path=vocab.json${rq}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: vc.stringifyVocab(rm.entries),
        cache: 'no-store'
      }, 5000);
      if (!w.ok) return { ok: false, error: '写入 vocab.json 失败：HTTP ' + w.status };
    } catch (e) {
      return { ok: false, error: '写入 vocab.json 失败：' + String((e && e.message) || e) };
    }
  }
  if (tombChanged) {
    try {
      await fetchWithTimeout(`${pc.base}/__store/write?path=vocab-tombstones.json${rq}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tombs2, null, 1),
        cache: 'no-store'
      }, 5000);
    } catch (e) { /* 墓碑写失败不阻塞词库写回 */ }
  }

  if (changed) await refreshCachedVocabFromEntries('local', rm.entries);
  return { ok: true, changed, added: up.added, updated: up.updated, removed: rm.removed, via: 'server' };
}

/** 写回共享词库的统一入口：优先存档目录（可离线），没绑定目录时走墨阶本地服务。 */
async function pushMarksToShared(changes, removes, meanings) {
  const dirR = await pushMarksToDir(changes, removes, meanings);
  if (dirR && dirR.ok) return dirR;
  if (dirR && dirR.skipped === 'writeback-off') return dirR;
  const srvR = await pushMarksToServer(changes, removes, meanings);
  if (srvR && srvR.ok) return srvR;
  if (srvR && srvR.skipped === 'writeback-off') return srvR;
  /* 两边都不行：给一个明确的原因（优先报目录侧，若目录已绑定却没读到再报服务侧） */
  const bound = await fsx.dirStatus().then(st => !!(st && st.ok)).catch(() => false);
  return bound ? (dirR || srvR) : (srvR || dirR);
}

/** 同步词库后与本地标记对账（多端同步的关键）：
 *   · 共享 vocab.json 里已有且状态相同 → 保留本地标记（列表可见）
 *   · 共享里状态不同：词库 updatedAt 更新（在桌面/网页端改过）→ 以词库为准，删本地标记
 *   · 本地标记更新 / 词库没这个词 → 把本地标记补写回共享词库
 *  @param {Array} rawEntries  vocab.json 原始词条数组（含 updatedAt） */
async function reconcileMarksWithVocab(rawEntries) {
  const s = await store.getSettings();
  if (!s.link || s.link.writeBack === false) return null;
  const m = await ensureMarks(false);
  const words = (m && m.words) || {};
  const keys = Object.keys(words);
  if (!keys.length) return { checked: 0, pushed: 0, dropped: 0 };

  const byWord = new Map();
  for (const e of rawEntries || []) {
    const w = vc.entryWord(e);
    if (w && !byWord.has(w)) byWord.set(w, e);
  }
  const toPush = {};
  const toDrop = [];
  for (const w of keys) {
    const mk = words[w];
    const st = mk && mk.status;
    if (!st) continue;
    const ent = byWord.get(w);
    if (!ent) { toPush[w] = st; continue; }
    const est = vs.normalizeStatus(ent.status, 'new');
    if (est === st) continue;                               /* 两端一致 */
    const eat = Number(ent.updatedAt) || 0;
    const mat = Number(mk.at) || 0;
    if (eat > mat) toDrop.push(w);                          /* 桌面/网页端改得更晚 → 听词库的 */
    else toPush[w] = st;                                    /* 插件标得更晚 → 补写回词库 */
  }

  let pushed = 0, changed = 0, pushOk = false;
  if (Object.keys(toPush).length) {
    const pr = await pushMarksToShared(toPush, null, marksMeanings(m));
    if (pr && pr.ok) { pushOk = true; pushed = Object.keys(toPush).length; changed = pr.changed || 0; }
  }
  if (toDrop.length) {
    let next = m;
    for (const w of toDrop) next = clearWordMark(next, w);
    await saveMarks(next);
  }
  if (pushed || toDrop.length) _articles.clear();
  return { checked: keys.length, pushed, changed, dropped: toDrop.length, pushOk, pushFailed: Object.keys(toPush).length && !pushOk };
}

let _vocabRefreshAt = 0;
/** 静默拉取最新词库（存档目录优先，其次墨阶本地服务），与插件本地标记对账。
 *  PC / 网页版里标记、改状态的词，插件这边不用等 30 分钟缓存过期就能看到；
 *  由定时器（alarms）/ 打开弹窗 / 分析文章时触发，读不到来源就安静返回 null。 */
let _cfgRefreshAt = 0;
async function refreshVocabQuiet(force) {
  if (!force && Date.now() - _vocabRefreshAt < 5000) return null;
  _vocabRefreshAt = Date.now();
  const s = await store.getSettings();
  if (!s.link || s.link.mode === 'off') return null;
  let got = null, source = '';
  if (fsx.dirSupported()) {
    try { const g = await readVocabFromDir(); if (g) { got = g; source = 'dir'; } } catch (e) { /* 未绑定目录 / 读失败 */ }
  }
  if (!got) {
    const pc = await pcServer(false);
    if (pc.base) {
      try {
        const g = await vs.readVocabFromServer(pc.base, 3000);
        if (g) { got = g; source = 'local'; }
      } catch (e) { /* 服务不可用 */ }
    }
  }
  if (!got) return null;

  const oldRec = await store.getVocab();
  const sig = arr => (arr || []).map(p => p[0] + '\u0000' + p[1]).join('|');
  const oldSig = oldRec && Array.isArray(oldRec.entries)
    ? sig(oldRec.entries) + '|' + JSON.stringify(oldRec.meanings || {}) : '';
  const newSig = sig(got.entries) + '|' + JSON.stringify(got.meanings || vc.meaningsFromEntries(got.raw || []));
  const rec = await store.setVocab(source, got.label, got.entries, got.meanings || vc.meaningsFromEntries(got.raw || []));
  /* 静默检查 PC 配置是否更新（最多 20 秒一次）：桌面端补的 Key / 大模型自动进插件 */
  if (Date.now() - _cfgRefreshAt > 20000) {
    _cfgRefreshAt = Date.now();
    try {
      if (source === 'dir') await importConfigFromDir();
      else if (source === 'local') {
        const pc = await pcServer(false);
        if (pc && pc.base) await pcImportApiFromBase(pc.base);
      }
    } catch (e) { /* 配置读取失败不影响词库同步 */ }
  }
  let reconcile = null;
  try { reconcile = await reconcileMarksWithVocab(got.raw || []); } catch (e) { reconcile = null; }
  const changed = oldSig !== newSig || (oldRec && oldRec.source !== source);
  if (changed) {
    _vocab = { map: null, rec: null, link: null, at: 0 };
    _articles.clear();
  } else if (_vocab && _vocab.rec) {
    _vocab.rec = rec;
    _vocab.at = Date.now();
  }
  return { count: rec.count, source, changed, reconcile };
}

async function ensureVocab(force) {
  const s = await store.getSettings();
  if (_vocab.map && !force && Date.now() - _vocab.at < VOCAB_TTL_MS) return _vocab;

  const mode = s.link.mode;
  let rec = await store.getVocab();
  const link = { source: 'none', label: vs.LINK_SOURCE.none, count: 0, at: 0, ok: false, mode, base: '' };

  if (mode !== 'off') {
    const fresh = rec && (Date.now() - rec.at < VOCAB_TTL_MS);
    if (!fresh || force) {
      /* ① 首选：直连存档目录 —— 不需要启动桌面版，也不占用端口 */
      let done = false;
      if (fsx.dirSupported()) {
        try {
          const got = await readVocabFromDir();
          if (got) {
            rec = await store.setVocab('dir', got.label, got.entries, got.meanings);
            link.source = 'dir';
            link.ok = true;
            done = true;
            /* 每次连上目录都检查一遍 settings.json（配置没变会自动跳过；PC 补了 Key / 大模型就自动导入） */
            try { await importConfigFromDir(); } catch (e) { /* 没有 settings.json 也不影响词库 */ }
          }
        } catch (e) {
          link.dirError = '存档目录读取失败：' + (e && e.message || e);
        }
      }

      /* ② 其次：本地服务（桌面版 17890 / 网页版 serve.py 8642） */
      if (!done) {
        const hit = await vs.detectServer({ custom: s.link.serverUrl, ports: s.link.ports, timeoutMs: 1500 });
        if (hit) {
          _serverBase = hit.base;
          link.base = hit.base;
          try {
            const got = await vs.readVocabFromServer(hit.base, 3000);
            rec = await store.setVocab('local', got.label, got.entries, vc.meaningsFromEntries(got.raw || []));
            link.ok = true;
            /* 每次连上本地服务都检查一遍 settings.json（默认目录 + 自定义 storageDir 都能读全） */
            try { await pcImportApiFromBase(hit.base); } catch (e) { /* 忽略：没配 Key 也正常 */ }
          } catch (e) {
            link.error = '读取词表失败：' + (e && e.message || e);
          }
        } else {
          link.error = link.dirError
            || '未检测到墨阶本地服务，也未绑定存档目录（桌面版或 start-server 未运行）';
        }
      }
    } else {
      link.ok = true;
    }
  }

  rec = rec || await store.getVocab();
  if (rec) {
    const cachedOnly = !link.ok;
    link.source = rec.source;
    link.label = rec.label;
    link.count = rec.count;
    link.at = rec.at;
    /* 有缓存词表（哪怕当时来自本地服务）就能继续用：桌面版没开时不必把整页分析也停掉 */
    link.ok = link.ok || rec.source === 'file' || rec.source === 'dir' || rec.count > 0;
    if (cachedOnly && rec.count > 0) link.cached = true;
    if (rec.source !== 'local' && rec.source !== 'dir') { link.error = link.error || '使用已导入的词表'; }
  }
  _vocab = { map: rec ? vocabToMapCached(rec) : new Map(), rec, link, at: Date.now() };
  return _vocab;
}

const _mapCache = new WeakMap();
function vocabToMapCached(rec) {
  let m = _mapCache.get(rec);
  if (!m) { m = store.vocabToMap(rec); _mapCache.set(rec, m); }
  return m;
}

/* ================= 标记（词级标记 + 文本划线） =================
   词级标记全局生效、优先于墨阶词库——用户亲手标的说了算。
   任何标记变化都会清掉文章缓存，下次分析立刻按新标记重算。 */
let _marks = null;

async function ensureMarks(force) {
  if (_marks && !force) return _marks;
  _marks = await store.getMarks();
  return _marks;
}

async function saveMarks(next) {
  _marks = await store.setMarks(next);
  _articles.clear();                    /* 标记改了 → 文章报告作废，重新分析 */
  return _marks;
}

/* ================= 页面元数据（MAIN world） =================
   必须是「自包含函数」——会被序列化后在页面主世界执行，不能引用外部变量。 */
function probeMainWorld(site) {
  const out = { site, ok: false, title: document.title || '' };
  /* 从内联 <script> 里抠 JSON（花括号配对 + 字符串状态机，不能用正则） */
  const scan = marker => {
    try {
      const scripts = document.querySelectorAll('script:not([src])');
      for (const sc of scripts) {
        const t = sc.textContent || '';
        if (!t || t.length < 40) continue;
        const m = marker.exec(t);
        if (!m) continue;
        const start = t.indexOf('{', m.index + m[0].length - 1);
        if (start < 0) continue;
        let depth = 0, inStr = false, q = '', esc = false;
        for (let i = start; i < t.length; i++) {
          const c = t[i];
          if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === q) inStr = false; continue; }
          if (c === '"' || c === "'") { inStr = true; q = c; continue; }
          if (c === '{' || c === '[') depth++;
          else if (c === '}' || c === ']') { depth--; if (depth === 0) { try { return JSON.parse(t.slice(start, i + 1)); } catch (e) { break; } } }
        }
      }
    } catch (e) { /* 忽略 */ }
    return null;
  };
  try {
    if (site === 'youtube') {
      /* 优先从「活动播放器实例」取：getAudioTrack()/getPlayerResponse() 里的 captionTracks
         是**当前播放会话已签名**的 URL（多数带有效 pot），比页面初始 HTML 里的可靠得多
         —— 初始 URL 常带 exp=xpe/potc 标记，直接请求会 HTTP 200 + 空 body。 */
      let signed = null, livePr = null;
      try {
        const mp = document.getElementById('movie_player');
        if (mp) {
          if (typeof mp.getAudioTrack === 'function') {
            const at = mp.getAudioTrack();
            if (at && at.captionTracks && at.captionTracks.length) signed = at.captionTracks;
          }
          if (typeof mp.getPlayerResponse === 'function') livePr = mp.getPlayerResponse();
        }
      } catch (e) { /* 播放器还没就绪 */ }
      /* 退到 window 全局 / ytplayer.config / 扫内联 <script> */
      let pr = livePr || window.ytInitialPlayerResponse || null;
      if (!pr && window.ytplayer && window.ytplayer.config && window.ytplayer.config.args && window.ytplayer.config.args.player_response) {
        try { pr = JSON.parse(window.ytplayer.config.args.player_response); } catch (e) { pr = null; }
      }
      if (!pr) pr = scan(/ytInitialPlayerResponse\s*=\s*/);
      const vd = (pr && pr.videoDetails) || {};
      const tl = (pr && pr.captions && pr.captions.playerCaptionsTracklistRenderer) || {};
      out.title = vd.title || out.title;
      out.videoId = vd.videoId || '';
      out.desc = vd.shortDescription || '';
      const rawTracks = signed || tl.captionTracks || [];
      out.captions = rawTracks.map(t => ({
        baseUrl: t.url || t.baseUrl,
        languageCode: t.languageCode || t.langCode || '',
        vssId: t.vssId || '',
        kind: t.kind || '',
        name: (t.name && (t.name.simpleText || (t.name.runs && t.name.runs[0] && t.name.runs[0].text))) || t.displayName || ''
      }));
      out.captionSource = signed ? 'player-track' : (tl.captionTracks ? 'player-response' : '');
      /* 只有真拿到数据才算 ok —— 否则让上层继续走内容脚本的 DOM 兜底 */
      out.ok = !!pr || !!signed;
    } else if (site === 'bilibili') {
      const st = window.__INITIAL_STATE__ || null;
      if (st) {
        const vd = st.videoData || {};
        const ep = st.epInfo || {};
        out.title = vd.title || ep.title || out.title;
        out.aid = vd.aid || ep.aid || null;
        out.bvid = vd.bvid || null;
        out.cid = vd.cid || ep.cid || null;
        out.epId = ep.ep_id || null;
        out.desc = vd.desc || '';
        /* 页面内嵌字幕列表（部分视频免登录即可拿到） */
        const sub = vd.subtitle || {};
        out.subtitleTracks = (sub.subtitles || sub.list || []).map(x => ({
          lan: x.lan || '', lan_doc: x.lan_doc || '', subtitle_url: x.subtitle_url || x.subtitleUrl || ''
        }));
        out.ok = true;
      }
    }
  } catch (e) {
    out.error = String((e && e.message) || e);
  }
  return out;
}

async function getMediaInfo(site, tabId) {
  if (tabId != null && api.scripting && api.scripting.executeScript) {
    try {
      const res = await api.scripting.executeScript({
        target: { tabId, allFrames: false },
        world: 'MAIN',
        func: probeMainWorld,
        args: [site]
      });
      const r = Array.isArray(res) ? res.find(x => x && x.result) : null;
      if (r && r.result && r.result.ok) return r.result;
    } catch (e) { /* Firefox<128 等不支持 world:MAIN → 走 DOM 兜底 */ }
  }
  /* 兜底：让内容脚本扫 <script> 标签（DOM 共享，跨浏览器可用） */
  if (tabId != null) {
    try {
      const r = await api.tabs.sendMessage(tabId, { type: 'domProbe', site });
      if (r && r.ok) return r;
    } catch (e) { /* 内容脚本未就绪 */ }
  }
  return { site, ok: false, error: '未能读取页面播放器数据' };
}

/* ================= InnerTube 兜底（MAIN world） =================
   页面里的字幕轨为空、或全部被 PoToken 拦住时，用 InnerTube player API 以
   ANDROID 客户端再要一份 —— 这份轨道对多数视频不要求 PoToken。
   必须「自包含」：会被序列化后在页面主世界执行，不能引用外部变量。 */
function innertubeCaptions(videoId) {
  return (async () => {
    try {
      if (!videoId) return [];
      /* API key 从页面 ytcfg 或内联脚本里取（拿不到也能请求，key 只是加速） */
      let key = '';
      try {
        if (window.ytcfg) {
          if (typeof window.ytcfg.get === 'function') key = window.ytcfg.get('INNERTUBE_API_KEY') || '';
          if (!key && window.ytcfg.data_) key = window.ytcfg.data_.INNERTUBE_API_KEY || '';
        }
      } catch (e) { /* 忽略 */ }
      if (!key) {
        const scripts = document.querySelectorAll('script');
        for (const s of scripts) {
          const m = (s.textContent || '').match(/"INNERTUBE_API_KEY":"([^"]+)"/);
          if (m) { key = m[1]; break; }
        }
      }
      const ver = '20.10.38';
      const body = {
        context: { client: { clientName: 'ANDROID', clientVersion: ver, androidSdkVersion: 30, hl: 'en', gl: 'US' } },
        videoId
      };
      const url = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false' + (key ? '&key=' + encodeURIComponent(key) : '');
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-YouTube-Client-Name': '3', 'X-YouTube-Client-Version': ver },
        body: JSON.stringify(body),
        credentials: 'omit'
      });
      if (!r.ok) return [];
      const j = await r.json();
      const ct = (j && j.captions && j.captions.playerCaptionsTracklistRenderer && j.captions.playerCaptionsTracklistRenderer.captionTracks) || [];
      return ct.map(t => ({
        baseUrl: t.baseUrl, languageCode: t.languageCode || '', vssId: t.vssId || '', kind: t.kind || '',
        name: (t.name && (t.name.simpleText || (t.name.runs && t.name.runs[0] && t.name.runs[0].text))) || ''
      }));
    } catch (e) { return []; }
  })();
}

async function innertubeFallback(videoId, tabId) {
  if (tabId == null || !videoId || !api.scripting || !api.scripting.executeScript) return [];
  try {
    const res = await api.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: 'MAIN',
      func: innertubeCaptions,
      args: [videoId]
    });
    const r = Array.isArray(res) ? res.find(x => x && x.result) : null;
    return (r && Array.isArray(r.result)) ? r.result : [];
  } catch (e) { return []; }
}

/* ================= 抓字幕 ================= */
async function fetchText(u, timeoutMs) {
  const r = await fetchWithTimeout(u, { cache: 'no-store' }, timeoutMs || 12000);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.text();
}

/**
 * 抓字幕文本（两条通道 + 诊断）。
 * - `page`：让**内容脚本在页面上下文**里抓 —— 请求带页面自己的 Origin / Referer / Cookie，
 *   与播放器取字幕时一致；YouTube 优先走这条（PoToken 与 Cookie 都靠它）。
 * - `sw`：Service Worker 直连（带 host_permissions）。B 站字幕文件（hdslb）走这条最省事。
 * @returns {Promise<{text:string, via:string}>} 非空文本时 via 标出通道，否则 via 为空串
 */
async function fetchCaptionText(url, tabId, timeoutMs, preferPage) {
  if (!url) return { text: '', via: '' };
  const viaSw = async () => {
    try { const t = await fetchText(url, timeoutMs); if (t && t.trim()) return t; } catch (e) { /* 换通道 */ }
    return '';
  };
  const viaPage = async () => {
    if (tabId == null) return '';
    try {
      /* 内容脚本可能因页面状态不回复 —— 用竞速超时兜底，绝不让分析被一条消息挂死 */
      const wait = timeoutMs || 12000;
      const r = await Promise.race([
        api.tabs.sendMessage(tabId, { type: 'fetchCaption', url }),
        new Promise(res => setTimeout(() => res(null), wait))
      ]);
      if (r && r.ok && r.text && r.text.trim()) return r.text;
    } catch (e) { /* 内容脚本未就绪 */ }
    return '';
  };
  const order = preferPage ? [['page', viaPage], ['sw', viaSw]] : [['sw', viaSw], ['page', viaPage]];
  for (const [name, fn] of order) {
    const t = await fn();
    if (t) return { text: t, via: name };
  }
  return { text: '', via: '' };
}

async function getSubtitle(site, info, settings, tabId) {
  const preferEn = settings.subs.preferEn !== false;

  if (site === 'youtube') {
    let captions = info.captions || [];
    let track = pickYoutubeTrack(captions, preferEn);
    let source = (track && info.captionSource) || '';

    /* 页面里没有可用字幕轨 → InnerTube（ANDROID）兜底再要一份 */
    if (!track && info.videoId) {
      const extra = await innertubeFallback(info.videoId, tabId);
      if (extra.length) { captions = extra; track = pickYoutubeTrack(captions, preferEn); source = 'innertube'; }
    }
    if (!track) {
      return { text: '', track: null, reason: '该视频没有字幕/CC：页面播放器数据与 InnerTube 兜底都没有字幕轨（纯音乐 / 未上传字幕的视频属正常）' };
    }

    const label = { lang: track.languageCode, label: track.name, asr: track.kind === 'asr' };
    const tried = [];
    /* 逐个候选 URL × 「页面上下文优先，再 SW 直连」：任一拿到非空内容即成功 */
    for (const u of ytCaptionUrls(track.baseUrl)) {
      const got = await fetchCaptionText(u, tabId, 12000, true);
      tried.push(got.via ? got.via + '✓' : '空');
      const text = parseSubtitle('youtube', got.text);
      if (text) return { text, track: label, reason: '', via: got.via, source };
    }

    /* 页面轨道全被 PoToken 拦 → 用 InnerTube 重取一份轨道，再试一轮 */
    if (info.videoId && source !== 'innertube') {
      const extra = await innertubeFallback(info.videoId, tabId);
      const t2 = pickYoutubeTrack(extra, preferEn);
      if (t2) {
        for (const u of ytCaptionUrls(t2.baseUrl)) {
          const got = await fetchCaptionText(u, tabId, 12000, true);
          const text = parseSubtitle('youtube', got.text);
          if (text) return { text, track: label, reason: '', via: got.via, source: 'innertube' };
        }
        tried.push('InnerTube 轨道也空');
      } else {
        tried.push('InnerTube 无轨道');
      }
    }
    return {
      text: '', track: label, source,
      reason: '字幕轨拿到了但内容为空：YouTube 现在要求 PoToken（来源证明令牌），缺失时返回 200 + 空 body。已试 json3 / 原始 / 去 pot 三种 URL × 页面与后台两条通道，仍为空。',
      debug: '尝试记录：' + (tried.join(' · ') || '—')
    };
  }

  if (site === 'bilibili') {
    let list = (info.subtitleTracks && info.subtitleTracks.length) ? info.subtitleTracks : null;
    if (!list) {
      const q = new URLSearchParams();
      if (info.aid) q.set('aid', info.aid);
      if (info.bvid) q.set('bvid', info.bvid);
      if (info.cid) q.set('cid', info.cid);
      if (q.get('cid') && (q.get('aid') || q.get('bvid'))) {
        try {
          const body = await fetchText('https://api.bilibili.com/x/player/v2?' + q.toString(), 12000);
          const j = JSON.parse(body);
          list = ((j && j.data && j.data.subtitle && j.data.subtitle.subtitles) || []).map(x => ({
            lan: x.lan, lan_doc: x.lan_doc, subtitle_url: x.subtitle_url
          }));
        } catch (e) { list = []; }
      } else {
        list = [];
      }
    }
    if (!list || !list.length) {
      return { text: '', track: null, reason: '该视频没有可用字幕（AI 字幕通常需要登录 B 站）' };
    }
    const pick = pickBilibiliTrack(list, preferEn);
    if (!pick || !(pick.subtitle_url)) return { text: '', track: null, reason: '字幕轨为空' };
    if (pick._noEnglish) {
      return { text: '', track: null, reason: '该视频只有中文字幕，无法评估英文生词量', tracks: list.map(t => t.lan_doc || t.lan) };
    }
    const got = await fetchCaptionText(blAbsUrl(pick.subtitle_url), tabId, 15000, false);
    const text = parseSubtitle('bilibili', got.text);
    return { text, track: { lang: pick.lan, label: pick.lan_doc, asr: /^ai-/.test(pick.lan || '') }, reason: '', via: got.via };
  }

  return { text: '', track: null, reason: '未支持的站点' };
}

/* ================= 视频主流程 ================= */
async function analyzeHref(href, tabId, opts) {
  const site = detectSite(href);
  if (!site) return { error: 'unsupported', message: '当前页面不是受支持的视频站点（哔哩哔哩 / YouTube）' };

  const settings = await store.getSettings();
  const key = site.key + (settings.subs.preferEn === false ? ':any' : ':en');

  if (!(opts && opts.force)) {
    const cached = await store.getReport(key);
    if (cached && store.isFresh(cached, settings)) {
      if (tabId != null) setBadge(tabId, cached, settings);
      return { ...cached, cached: true };
    }
  }

  const info = await getMediaInfo(site.site, tabId);
  const [freq, vocab] = await Promise.all([loadFreq(), ensureVocab(false)]);

  let sub;
  try {
    sub = await getSubtitle(site.site, info, settings, tabId);
  } catch (e) {
    sub = { text: '', track: null, reason: '字幕抓取失败：' + (e && e.message || e) };
  }

  /* 无字幕：若有标题/简介，退化为「小样本估算」，并明确标注 */
  let text = sub.text || '';
  let fallback = false;
  if (!text) {
    const t = [info.title, info.desc].filter(Boolean).join('\n');
    if (t) { text = t; fallback = true; }
  }

  const minTokens = settings.subs.minTokens || 80;
  const tokCount = (text.match(/[A-Za-z][A-Za-z'’\-]*/g) || []).length;

  const report = analyze(text, vocab.map, freq, { maxTop: 24 });
  const out = {
    ...report,
    kind: 'video',
    key,
    site: site.site,
    siteLabel: site.label,
    videoId: site.id,
    href,
    title: info.title || '',
    subtitle: {
      ok: !!sub.text,
      label: sub.track ? [sub.track.label, sub.track.lang].filter(Boolean).join(' · ') : '',
      asr: !!(sub.track && sub.track.asr),
      reason: sub.reason || '',
      debug: sub.debug || '',
      via: sub.via || '',
      source: sub.source || '',
      fallback,
      tracks: sub.tracks || undefined
    },
    sample: textSample(text),
    lowSample: !fallback && tokCount > 0 && tokCount < minTokens,
    vocab: vocabInfo(vocab)
  };

  await store.putReport(key, out, settings);
  if (tabId != null) setBadge(tabId, out, settings);
  return out;
}

function vocabInfo(vocab) {
  return {
    source: vocab.link.source, label: vocab.link.label, count: vocab.link.count,
    at: vocab.link.at, ok: vocab.link.ok, error: vocab.link.error || '', mode: vocab.link.mode
  };
}

/* ================= 文章 ================= */
const _articles = new Map();      /* key → { at, payload } */

async function analyzeArticle(msg) {
  const settings = await store.getSettings();
  if (settings.article && settings.article.enabled === false) {
    return { ok: false, error: 'disabled', reason: '文章阅读已在设置里关闭' };
  }

  const href = msg.href || '';
  const key = articleKey(href);
  const text = Array.isArray(msg.paras) ? msg.paras.join('\n\n') : String(msg.text || '');

  /* 网页版/桌面版刚标过的词，进文章时优先拿最新一份（有 5 秒节流，不会每次重复读盘） */
  try { await refreshVocabQuiet(false); } catch (e) { /* 读不到来源用现有缓存 */ }

  if (!msg.force) {
    const hit = _articles.get(key);
    if (hit && Date.now() - hit.at < ARTICLE_TTL_MS && hit.payload.ok) {
      return { ...hit.payload, cached: true };
    }
  }

  const [freq, vocab, marks] = await Promise.all([loadFreq(), ensureVocab(false), ensureMarks(false)]);
  const map = mergeWordMarks(vocab.map, marks);
  const res = analyzeArticlePage({
    text, title: msg.title || '', href, statusMap: map, freq, opts: { maxTop: 40 }
  });

  if (!res.ok) return { ok: false, error: 'not-article', reason: res.reason, quality: res.quality, title: res.title };

  const report = {
    ...res.report,
    kind: 'article',
    key: res.key,
    site: 'article',
    siteLabel: hostLabel(href),
    href,
    title: res.title,
    quality: res.quality,
    subtitle: { ok: true, label: '网页正文', reason: '' },
    vocab: vocabInfo(vocab)
  };

  const pageHighlights = listHighlights(marks, msg.urlKey || '');
  const payload = {
    ok: true, report, statuses: res.statuses, text: res.text,
    marks: { words: marks.words, summary: marksSummary(marks, msg.urlKey || '') },
    highlights: pageHighlights
  };
  _articles.set(key, { at: Date.now(), payload });
  /* 简单上限，避免长会话里无限增长 */
  if (_articles.size > 20) {
    const oldest = Array.from(_articles.entries()).sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) _articles.delete(oldest[0]);
  }
  return payload;
}

function hostLabel(href) {
  try { return new URL(href).hostname.replace(/^www\./, ''); } catch (e) { return '网页'; }
}

/* ================= 离线词典（阅读模式 / 划词点词查释义） =================
 * 词典分片随扩展一起分发：data/dict/<字母>.json（ECDICT 分片，由 tools/sync-dict.mjs 从 web/dict 同步，
 * build.mjs 打包时自动带上）。点词查词完全在扩展内部完成，不需要墨阶桌面版 / 本地服务。
 * 兜底：万一扩展包里没有词典文件（开发期没同步 / 不完整的包），再退回旧的本地服务 /dict/<letter>.json。 */
const _bundleShards = new Map();  /* letter → Promise<obj|null>（扩展内置分片） */
const _shards = new Map();        /* `${base}|${letter}` → Promise<obj|null>（本地服务兜底） */

function shardName(w) {
  const c = String(w || '')[0] ? String(w)[0].toLowerCase() : '';
  return (c >= 'a' && c <= 'z') ? c : 'other';
}

async function getServerBase(settings) {
  if (_serverBase) return _serverBase;
  const s = settings || await store.getSettings();
  const hit = await vs.detectServer({ custom: s.link.serverUrl, ports: s.link.ports, timeoutMs: 1200 });
  if (hit) _serverBase = hit.base;
  return _serverBase;
}

function loadBundledShard(letter) {
  if (_bundleShards.has(letter)) return _bundleShards.get(letter);
  const p = (async () => {
    try {
      const r = await fetch(url('data/dict/' + letter + '.json'), { cache: 'force-cache' });
      if (!r.ok) return null;
      const j = await r.json();
      return (j && typeof j === 'object') ? j : null;
    } catch (e) { return null; }
  })();
  _bundleShards.set(letter, p);
  return p;
}

async function loadShard(base, letter) {
  const k = base + '|' + letter;
  if (_shards.has(k)) return _shards.get(k);
  const p = (async () => {
    try {
      const r = await fetchWithTimeout(base + '/dict/' + letter + '.json', { cache: 'no-store' }, 8000);
      if (!r.ok) return null;
      const j = await r.json();
      return (j && typeof j === 'object') ? j : null;
    } catch (e) { return null; }
  })();
  _shards.set(k, p);
  return p;
}

/** 词形还原候选（与 text.js lemmas 同思路的精简版，后台不 import 以免带进分词器） */
function lemmaCands(w) {
  const base = String(w || '').toLowerCase();
  const out = [base];
  if (base.length > 3) {
    const push = s => { if (s.length >= 2 && out.indexOf(s) < 0) out.push(s); };
    if (base.endsWith('ies')) push(base.slice(0, -3) + 'y');
    if (base.endsWith('es')) push(base.slice(0, -2));
    if (base.endsWith('s') && !base.endsWith('ss')) push(base.slice(0, -1));
    if (base.endsWith('ed')) { push(base.slice(0, -2)); push(base.slice(0, -1)); }
    if (base.endsWith('ing')) { push(base.slice(0, -3)); push(base.slice(0, -3) + 'e'); }
  }
  return out;
}

/** 离线词典没收录（或未就绪）时的兜底：调用在线翻译 API 把英文词翻成中文。
 *  返回 null 表示在线翻译总开关关着（调用方给「未收录」提示）。 */
async function dictApiFallback(word) {
  const settings = await store.getSettings();
  if (!settings.translate || settings.translate.enabled === false) return null;
  try {
    /* 单词默认取完整词典义项（translate.js 内按有道完整词条补全），并带常见例句缓存 */
    const r = await runTranslate(word, '');
    if (r && r.text) {
      let entry = {
        ok: true, fromApi: true, word, phonetic: '', meaning: r.text,
        engine: r.engine || '', base: 'api', full: !!r.full, examples: Array.isArray(r.examples) ? r.examples : []
      };
      entry = await attachSenseToEntry(entry, word);
      return entry;
    }
    return { ok: false, error: 'api-empty', word, message: '离线词典里没有这个词，在线翻译也没有返回结果' };
  } catch (e) {
    return { ok: false, error: 'api-failed', word, message: '离线词典里没有这个词，在线翻译失败：' + String((e && e.message) || e) };
  }
}

async function dictLookup(msg) {
  const word = String((msg && msg.word) || '').trim().toLowerCase();
  if (!word) return { ok: false, error: 'empty' };

  const cands = lemmaCands(word);
  const letters = Array.from(new Set(cands.map(shardName)));

  /* ① 扩展内置词典（随包分发，完全离线、不依赖墨阶本地服务） */
  let shards = await Promise.all(letters.map(l => loadBundledShard(l)));
  let base = 'bundled';
  if (shards.every(s => !s)) {
    /* ② 兜底：扩展包里没带词典文件时，再试本地服务 /dict/<letter>.json */
    const settings = await store.getSettings();
    const srv = await getServerBase(settings);
    if (srv) {
      base = srv;
      shards = await Promise.all(letters.map(l => loadShard(srv, l)));
    } else {
      base = '';
    }
  }

  for (const c of cands) {
    const sh = shards[letters.indexOf(shardName(c))];
    const e = sh && sh[c];
    if (e) {
      const entry = { ok: true, word: c, phonetic: e.p || '', meaning: e.t || '', pos: e.pos || '', base };
      return await attachSenseToEntry(entry, word);
    }
  }
  /* ②.5 离线词典未收录，但墨阶词库里已经有这个词的释义（PC/网页端标过 / 之前翻译写回过）：
     直接用词库释义，不再消耗在线翻译 API */
  const saved = await getSenseInfo(word);
  if (saved && saved.meaning) {
    const entry = {
      ok: true, fromVocab: true, word, phonetic: '', meaning: saved.meaning,
      engine: '词库', base: 'vocab', full: true
    };
    return await attachSenseToEntry(entry, word);
  }
  /* ③ 离线词典未收录 → 自动调用在线翻译 API（若已开启在线翻译） */
  const fb = await dictApiFallback(word);
  if (fb) return fb;
  if (!shards.some(Boolean)) {
    return {
      ok: false,
      error: 'no-dict',
      message: '离线词典未就绪：扩展包里缺少 data/dict 词典文件（请运行 node plugin/tools/sync-dict.mjs 后重新打包 / 重新加载扩展）'
    };
  }
  return { ok: false, error: 'not-found', word, message: '离线词典里没有这个词（开启「在线翻译」后会自动调用 API 翻译）' };
}

/* ================= 角标 ================= */
function setBadge(tabId, report, settings) {
  try {
    const r = ratingOf(report, (settings && settings.rating && settings.rating.system) || 'step');
    const text = (report && report.tokens) ? String((r && r.code) || '') : '';
    api.action.setBadgeText({ tabId, text: text.slice(0, 4) });
    const color = { ok: '#2e9e6b', good: '#3b82f6', warn: '#d98a19', bad: '#d64545' }[(r && r.tone) || ''] || '#6b7280';
    if (api.action.setBadgeBackgroundColor) api.action.setBadgeBackgroundColor({ tabId, color });
    api.action.setTitle({
      tabId,
      title: 'InkLadder — ' + (report && report.tokens
        ? `${(r && r.headline) || ''} · 可理解度 ${Math.round(report.coverage * 100)}%`
        : '未分析')
    });
  } catch (e) { /* 忽略：标签页可能已关闭 */ }
}

/* ================= 在线翻译（扩展后台直连，不依赖桌面版） =================
 * 设计：翻译引擎逻辑在 shared/translate.js（移植自网页版 web/js/translate.js）；
 *   配置形状与墨阶 settings.json 里的 settings.api 完全一致 → 绑定存档目录时自动从
 *   该目录的 settings.json 读一次（设置页也可手动导入），Key 只存扩展自己的 storage。
 *   请求由后台直连各翻译接口：manifest 的 host_permissions 已覆盖全部内置引擎域名，
 *   扩展 SW 带主机权限不受 CORS 限制 —— 不需要桌面版 / 本地服务在运行。
 */
let _pc = { at: 0, base: '', root: '' };

/** 探测墨阶本地服务（带 5 分钟缓存；force=true 强制重探）—— 仅用于「目录/词库联动」的兼容路径与设置页展示 */
async function pcServer(force) {
  if (!force && _pc.base && Date.now() - _pc.at < 5 * 60 * 1000) return _pc;
  if (!force && _pc.at && Date.now() - _pc.at < 60 * 1000) return _pc;   /* 刚探过但没探到：1 分钟内不重试 */
  const s = await store.getSettings();
  let hit = null;
  try { hit = await vs.detectServer({ custom: s.link.serverUrl, ports: s.link.ports, timeoutMs: 1200 }); } catch (e) { hit = null; }
  _pc = hit ? { at: Date.now(), base: hit.base, root: hit.root || '' } : { at: Date.now(), base: '', root: '' };
  if (hit && hit.root && hit.root !== s.link.pcRoot) store.saveSettings({ link: { pcRoot: hit.root } }).catch(() => {});
  return _pc;
}

/** 读墨阶 PC 端的 settings.json（含 storageDir 与 api / ai 两份关键配置）。
 *  墨阶设置页可以把存档目录改成自定义路径：此时 settings.json 在自定义目录里，
 *  只读默认目录会拿到旧配置（常见现象：只看到很早填的有道 Key、大模型配置为空）。
 *  所以先读默认目录拿到 storageDir，再用同一个 root 重新读真正在用的 settings.json。 */
async function fetchPcSettingsFile(base, root, timeoutMs) {
  const q = 'path=settings.json' + (root ? '&root=' + encodeURIComponent(root) : '');
  const r = await fetchWithTimeout(`${base}/__store/read?${q}`, { cache: 'no-store' }, timeoutMs || 3000);
  if (!r.ok) throw new Error('读取 settings.json 失败：HTTP ' + r.status);
  const data = JSON.parse(await r.text());
  return (data && data.settings) || {};
}
async function readPcSettings(base, timeoutMs) {
  let ps = null;
  try { ps = await fetchPcSettingsFile(base, '', timeoutMs); } catch (e) { ps = null; }
  const customRoot = String((ps && ps.storageDir) || '').trim();
  if (customRoot) {
    try {
      const custom = await fetchPcSettingsFile(base, customRoot, timeoutMs);
      if (custom && typeof custom === 'object') ps = custom;
    } catch (e) { /* 自定义目录不可读时退回默认目录那份 */ }
  }
  if (!ps) throw new Error('读取 settings.json 失败');
  return ps;
}

/** 去掉界面用的临时字段（_collapsed / _testOk）后的 API 配置副本 */
function sanitizeApiCfg(src) {
  const out = {};
  for (const k of Object.keys(src || {})) {
    if (k[0] === '_') continue;
    const v = src[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const o = {};
      for (const fk of Object.keys(v)) { if (fk[0] !== '_') o[fk] = v[fk]; }
      out[k] = o;
    } else out[k] = v;
  }
  return out;
}

/** PC settings 的配置签名：用于自动发现「桌面端后来补了 Key / 大模型」。
 *  单独存在 chrome.storage.local 的 iv.pcCfgSig，不跟着用户手动改插件设置一起丢。 */
function _cfgSigOf(ps) {
  const clean = x => {
    if (!x || typeof x !== 'object') return x;
    if (Array.isArray(x)) return x.map(clean);
    const o = {};
    for (const k of Object.keys(x).sort()) { if (k[0] !== '_') o[k] = clean(x[k]); }
    return o;
  };
  const raw = JSON.stringify({ api: clean(ps && ps.api), ai: clean(ps && ps.ai) });
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) { h ^= raw.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16) + ':' + raw.length;
}
async function getPcCfgSig() {
  try { const r = await api.storage.local.get('iv.pcCfgSig'); return (r && r['iv.pcCfgSig']) || ''; } catch (e) { return ''; }
}
async function setPcCfgSig(sig) {
  try { await api.storage.local.set({ 'iv.pcCfgSig': sig }); } catch (e) { /* 忽略 */ }
}
const FREE_ENGINES = ['google', 'bing', 'mymemory'];
function currentConfigStatus(s) {
  const apiConf = (s && s.api) || {};
  const conf = tr.engineConfigured(apiConf);
  const models = (s && s.ai && Array.isArray(s.ai.models)) ? s.ai.models : [];
  const active = models.find(m => m.id === s.ai.activeId) || models[0] || null;
  return {
    api: apiConf, configured: tr.engineConfigured(apiConf),
    /* 只列真正配了 Key 的引擎；Google / 必应 / MyMemory 免费引擎恒可用，不当作「已存 Key」 */
    engines: tr.ENGINES.filter(id => conf[id] && FREE_ENGINES.indexOf(id) < 0),
    engine: apiConf.engine || 'auto', importedAt: apiConf.importedAt || 0,
    ai: {
      ok: true, count: models.length, activeId: (s && s.ai && s.ai.activeId) || '',
      model: active ? (active.name || active.model || 'AI') : '',
      importedAt: (s && s.ai && s.ai.importedAt) || 0
    }
  };
}

/** 把一份 settings.api / settings.ai 合并进扩展设置（保留未出现的默认字段）。
 *  force=false 时如果和上次读到的 PC 配置签名一致就跳过，避免覆盖用户在插件里手动改的设置；
 *  PC 端补了 Key / 大模型（签名变了）或点「立即同步」（force=true）会完整重新导入。 */
async function importPcSettings(ps, opts) {
  const force = !!(opts && opts.force);
  const src = (ps && ps.api && typeof ps.api === 'object') ? ps.api : null;
  const aiSrc = (ps && ps.ai && typeof ps.ai === 'object') ? ps.ai : null;
  if (!src && !aiSrc) {
    return { ok: false, error: 'no-api', message: '墨阶的设置里还没有翻译接口 / 大模型配置（先在墨阶设置页填好 Key 或导入模型）' };
  }
  const sig = _cfgSigOf(ps);
  if (!force) {
    const oldSig = await getPcCfgSig();
    if (oldSig && oldSig === sig) {
      const cur = await store.getSettings();
      const st = currentConfigStatus(cur);
      return {
        ok: true, unchanged: true, api: st.api, configured: st.configured, engines: st.engines,
        engine: st.engine, importedAt: st.importedAt, ai: st.ai
      };
    }
  }
  let out;
  if (src) {
    const next = await store.saveSettings({ api: { ...sanitizeApiCfg(src), importedAt: Date.now() } });
    const st = currentConfigStatus(next);
    out = { ok: true, api: st.api, configured: st.configured, engines: st.engines, engine: st.engine, importedAt: st.importedAt };
  } else {
    out = currentConfigStatus(await store.getSettings());
  }
  if (aiSrc) {
    try { out.ai = await saveImportedAi(aiSrc); } catch (e) { out.ai = { ok: false, message: String(e && e.message || e) }; }
  }
  await setPcCfgSig(sig);
  out.changed = true;
  return out;
}

/** 把最新设置广播给所有已打开的页面（内容脚本收到后会立即换评级 / 样式 / 上色） */
async function broadcastSettingsToTabs() {
  const s = await store.getSettings();
  const msg = {
    type: 'settings',
    settings: { ui: s.ui, subs: s.subs, rating: s.rating, article: s.article, translate: s.translate, phrases: s.phrases, blockedSites: s.blockedSites || [] }
  };
  let tabs = [];
  try { tabs = await api.tabs.query({}); } catch (e) { tabs = []; }
  for (const t of tabs) {
    if (!t || t.id == null) continue;
    try { await api.tabs.sendMessage(t.id, msg); } catch (e) { /* 无内容脚本 */ }
  }
}

/** 把一份 settings.ai（大模型配置）规整后存进扩展设置 —— 只留翻译需要的字段 */
function normalizeAiCfg(src) {
  const models = [];
  if (src && Array.isArray(src.models)) {
    for (const m of src.models) {
      if (!m || typeof m !== 'object') continue;
      const baseUrl = String(m.baseUrl || '').trim();
      const model = String(m.model || '').trim();
      if (!baseUrl && !model) continue;
      const protocol = m.protocol === 'anthropic' || m.protocol === 'gemini' ? m.protocol : 'openai';
      models.push({
        id: String(m.id || ('ai_' + models.length)),
        name: String(m.name || model || 'AI 模型'),
        provider: String(m.provider || 'custom'),
        protocol,
        baseUrl,
        apiKey: String(m.apiKey || '').trim(),
        model,
        contextWindow: Math.max(1024, Number(m.contextWindow) || 128000)
      });
    }
  }
  let activeId = String((src && src.activeId) || '');
  if (!models.some(m => m.id === activeId)) activeId = models[0] ? models[0].id : '';
  return { models, activeId, importedAt: Date.now() };
}
async function saveImportedAi(src) {
  const ai = normalizeAiCfg(src);
  const next = await store.saveSettings({ ai });
  const active = ai.models.find(m => m.id === ai.activeId) || ai.models[0] || null;
  return { ok: true, count: ai.models.length, activeId: ai.activeId, model: active ? (active.name || active.model) : '', importedAt: ai.importedAt };
}

/** 从本地服务的 settings.json 导入翻译接口 + 大模型配置 */
async function pcImportApiFromBase(base, opts) {
  try {
    const ps = await readPcSettings(base);
    const out = await importPcSettings(ps, opts);
    if (out && out.changed) await broadcastSettingsToTabs();
    return out;
  } catch (e) {
    return { ok: false, error: 'import-failed', message: String(e && e.message || e) };
  }
}

/** 从已绑定的存档目录里读 settings.json，把桌面端/网页版配好的翻译接口（含大模型）拷进扩展。
 *  绑定目录 / 本地服务读取词库时会自动检查一次；桌面版此后不必再打开。 */
async function importConfigFromDir(opts) {
  const res = await fsx.dirRead('settings.json');
  if (!res || !res.ok) {
    return {
      ok: false,
      error: (res && res.error) || 'no-settings',
      message: res && res.error === 'no-dir' ? '未绑定存档目录' : '存档目录里没有 settings.json（先在墨阶里保存一次设置即可生成）'
    };
  }
  let data = null;
  try { data = JSON.parse(res.text); } catch (e) { return { ok: false, error: 'bad-json', message: 'settings.json 不是合法 JSON' }; }
  const ps = (data && data.settings) || {};
  const out = await importPcSettings(ps, opts);
  if (out && out.changed) await broadcastSettingsToTabs();
  return out;
}

/** 真正执行一次翻译：后台直连翻译接口（host_permissions 覆盖全部内置引擎），无需桌面版/本地服务 */
async function runTranslate(q, engine, opts) {
  const text = String(q == null ? '' : q).trim();
  if (!text) throw new Error('没有要翻译的内容');
  const s = await store.getSettings();
  if (!s.translate.enabled) throw new Error('在线翻译未开启（设置 → 翻译接口）');
  const o = opts || {};
  return await tr.run(text, {
    api: s.api,
    engine: engine || s.api.engine,
    proxyBase: '',
    root: s.link.pcRoot || '',
    fresh: !!o.fresh,
    full: o.full === false ? false : undefined,
    dictBase: (s.api && s.api.dictBase) || '',
    fetchImpl: (u, opt) => fetch(u, opt)
  });
}

const AI_WORD_PROMPT = '你是专业英汉词典。用户给出一个英文单词，请给出它的完整词典释义：按词性分组（如 n. / v. / adj. / adv. 等），每行一个词性，列出该词性的所有常见中文义项，用中文分号“；”分隔。只输出释义行本身，不要英文解释、例句、编号、Markdown、引号或任何多余前后缀。';

/** AI 段落翻译：用从墨阶 settings.json 导入的大模型（OpenAI 兼容 / Anthropic / Gemini）翻译整段。
 *  直接由扩展后台带 host_permissions 请求，不依赖桌面版开着。 */
async function runAiTranslate(q, opts) {
  const text = String(q == null ? '' : q).trim();
  if (!text) throw new Error('没有要翻译的内容');
  const s = await store.getSettings();
  const ai = (s && s.ai) || {};
  const models = Array.isArray(ai.models) ? ai.models : [];
  const cfg = models.find(m => m.id === ai.activeId) || models[0];
  if (!cfg) throw new Error('还没有导入大模型：请先在墨阶 PC 端「设置 → 大模型」导入并选择模型，再到插件设置页点「立即同步」');
  if (!cfg.baseUrl) throw new Error('大模型配置缺少 Base URL（在墨阶设置里补全后再同步一次）');
  if (!cfg.model) throw new Error('大模型配置缺少模型名（在墨阶设置里补全后再同步一次）');
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cfg.baseUrl);
  if (!cfg.apiKey && !isLocal && cfg.protocol !== 'gemini') throw new Error('大模型配置缺少 API Key');
  const protocol = cfg.protocol === 'anthropic' || cfg.protocol === 'gemini' ? cfg.protocol : 'openai';
  let base = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
  let url = '';
  if (protocol === 'anthropic') url = base.replace(/\/messages$/i, '') + '/messages';
  else if (protocol === 'gemini') url = base.replace(/\/models(?:\/.*)?$/i, '') + '/models/' + encodeURIComponent(cfg.model) + ':generateContent';
  else url = base.replace(/\/chat\/completions$/i, '') + '/chat/completions';

  const wordMode = !!(opts && opts.word);
  const sys = wordMode
    ? AI_WORD_PROMPT
    : '你是专业英汉翻译。把用户给出的英文翻译成准确、自然、流畅的简体中文；保持原意、语气与段落节奏。只输出译文本身，不要解释、不要加引号、不要任何前后缀。';
  const maxTokens = wordMode ? 1600 : Math.min(4096, Math.max(512, Math.ceil(text.length * 1.3)));
  const headers = { 'Content-Type': 'application/json' };
  let body;
  if (protocol === 'anthropic') {
    headers['x-api-key'] = cfg.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
    body = { model: cfg.model, max_tokens: maxTokens, temperature: 0.2, system: sys, messages: [{ role: 'user', content: text }] };
  } else if (protocol === 'gemini') {
    if (cfg.apiKey) { headers['x-goog-api-key'] = cfg.apiKey; }
    body = {
      contents: [{ role: 'user', parts: [{ text }] }],
      systemInstruction: { parts: [{ text: sys }] },
      generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens }
    };
  } else {
    if (cfg.apiKey) headers['Authorization'] = 'Bearer ' + cfg.apiKey;
    body = { model: cfg.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: text }], temperature: 0.2, max_tokens: maxTokens };
  }

  let r, txt, j;
  try {
    r = await fetchWithTimeout(url, { method: 'POST', headers, body: JSON.stringify(body), cache: 'no-store' }, (opts && opts.timeoutMs) || 120000);
  } catch (e) {
    throw new Error('AI 请求失败（网络不通、地址填错或超时）：' + String((e && e.message) || e));
  }
  txt = await r.text();
  try { j = txt ? JSON.parse(txt) : {}; } catch (e) { j = null; }
  const label = 'AI（' + (cfg.name || cfg.model) + '）';
  if (!r.ok || (j && j.error)) {
    let msg = '';
    if (j && j.error) msg = typeof j.error === 'string' ? j.error : (j.error.message || j.error.code || JSON.stringify(j.error));
    else if (j && j.message) msg = String(j.message);
    else msg = String(txt || '').slice(0, 200) || ('HTTP ' + r.status);
    const hint = r.status === 401 ? '（API Key 无效或没有权限）' : r.status === 404 ? '（模型名或 Base URL 填错了）'
      : r.status === 429 ? '（请求过于频繁或额度不足）' : r.status >= 500 ? '（服务商暂时异常）' : '';
    throw new Error(label + '：' + msg + hint);
  }
  let out = '';
  if (j && Array.isArray(j.choices) && j.choices[0]) {
    const c = j.choices[0].message && j.choices[0].message.content;
    if (typeof c === 'string') out = c;
    else if (Array.isArray(c)) out = c.map(p => (p && (p.text || p.content)) || '').join('');
  } else if (j && Array.isArray(j.content)) {
    out = j.content.map(p => (p && p.text) || '').join('');
  } else if (j && Array.isArray(j.candidates) && j.candidates[0]) {
    const parts = (j.candidates[0].content && j.candidates[0].content.parts) || [];
    out = parts.map(p => (p && p.text) || '').join('');
  }
  out = String(out || '').trim().replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
  if (wordMode) {
    out = out.split(/\r?\n/)
      .map(l => l.trim()
        .replace(/^[-*•·]\s*/, '')
        .replace(/^\d+[.)、]\s*/, '')
        .replace(/\*\*/g, '')
        .replace(/^[“”"']|[“”"']$/g, '')
        .trim())
      .filter(Boolean)
      .join('\n');
  } else {
    out = out.replace(/^["“]|["”]$/g, '');
  }
  if (!out) throw new Error(label + '：没有返回' + (wordMode ? '释义' : '译文'));
  return { text: out, engine: 'AI · ' + (cfg.name || cfg.model), model: cfg.model, full: wordMode };
}

/* ================= 消息路由 ================= */
onMessage(async (msg, sender, reply) => {
  const tabId = (msg && msg.tabId != null) ? msg.tabId : (sender && sender.tab && sender.tab.id);

  switch (msg && msg.type) {
    case 'ping':
      return { ok: true, v: 2 };

    case 'pcInfo': {
      /* 设置页用：拿墨阶 PC 端的服务地址、存档根目录、以及它有没有配翻译接口 */
      const pc = await pcServer(true);
      if (!pc.base) return { ok: false, error: 'no-service', message: '没探测到「墨阶」本地服务：请先打开墨阶桌面版，或网页版跑 tools/serve.py' };
      let ps = null, err = '';
      try { ps = await readPcSettings(pc.base); } catch (e) { err = String(e && e.message || e); }
      const st = ps ? currentConfigStatus({ api: ps.api || {}, ai: ps.ai || {} }) : null;
      return {
        ok: true, base: pc.base, root: pc.root,
        storageDir: (ps && ps.storageDir) || '',
        hasApi: !!(ps && ps.api),
        engine: (ps && ps.api && ps.api.engine) || '',
        engines: st ? st.engines : [],
        aiCount: st ? st.ai.count : 0,
        aiModel: st ? st.ai.model : '',
        err
      };
    }

    case 'pcImportApi': {
      /* 一键把墨阶 PC 端配好的翻译接口搬过来（Key 不落磁盘，只进扩展自己的 storage） */
      const pc = await pcServer(true);
      if (!pc.base) return { ok: false, error: 'no-service', message: '没探测到「墨阶」本地服务' };
      try { return await pcImportApiFromBase(pc.base, { force: true }); }
      catch (e) { return { ok: false, error: 'import-failed', message: String(e && e.message || e) }; }
    }

    case 'syncAll': {
      /* 设置页顶部「立即同步」：一次把 词库 vocab.json + 翻译接口配置 settings.json 都对齐。
         ① 已绑定存档目录 → 直接读该目录（可离线，之后不打开桌面版也能用）；
         ② 否则若墨阶本地服务在线 → 从服务读 vocab.json 与 settings.json（读到的词库会缓存进扩展，
            配置存进扩展 storage，关掉桌面版后继续有效）；
         ③ 都不行 → 返回明确失败原因 + 现有缓存。 */
      try {
        let st = null;
        try { st = await fsx.dirStatus(); } catch (e) { st = null; }
        const dirBound = !!(st && st.ok);
        const out = {
          ok: false, via: '', count: 0, name: '',
          dir: { supported: fsx.dirSupported(), bound: dirBound, name: (st && st.name) || '' },
          config: null, pc: null
        };
        let got = null;

        if (dirBound) {
          try { got = await readVocabFromDir(); } catch (e) { got = null; }
          if (got) {
            const rec = await store.setVocab('dir', got.label, got.entries, got.meanings);
            out.ok = true; out.via = 'dir'; out.count = rec.count; out.name = got.root;
            try {
              const c = await importConfigFromDir({ force: true });
              out.config = c && c.ok
                ? { ok: true, configured: !!c.configured, engines: c.engines || [], engine: c.engine || '', importedAt: c.importedAt || 0, via: 'dir', ai: c.ai || null }
                : { ok: false, message: (c && (c.message || c.error)) || '' };
            } catch (e) { out.config = { ok: false, message: String(e && e.message || e) }; }
            /* 存档目录里没有 settings.json / 读不到配置时，若墨阶本地服务在线再从服务读一次配置 */
            if (!out.config || !out.config.ok) {
              const pcTry = await pcServer(false);
              if (pcTry.base) {
                try {
                  const c2 = await pcImportApiFromBase(pcTry.base, { force: true });
                  if (c2 && c2.ok) {
                    out.config = { ok: true, configured: !!c2.configured, engines: c2.engines || [], engine: c2.engine || '', importedAt: c2.importedAt || 0, via: 'local', ai: c2.ai || null };
                  }
                } catch (e) { /* 保留目录读取的错误信息 */ }
              }
            }
          }
        }

        if (!out.ok) {
          const pc = await pcServer(true);
          out.pc = { online: !!pc.base, base: pc.base || '', root: pc.root || '' };
          if (pc.base) {
            try {
              const g = await vs.readVocabFromServer(pc.base, 4000);
              const rec = await store.setVocab('local', g.label, g.entries, vc.meaningsFromEntries(g.raw || []));
              got = g;
              out.ok = true; out.via = 'local'; out.count = rec.count; out.name = g.root || pc.root || '';
            } catch (e) { out.vocabError = String(e && e.message || e); }
            try {
              const c = await pcImportApiFromBase(pc.base, { force: true });
              out.config = c && c.ok
                ? { ok: true, configured: !!c.configured, engines: c.engines || [], engine: c.engine || '', importedAt: c.importedAt || 0, via: 'local', ai: c.ai || null }
                : { ok: false, message: (c && (c.message || c.error)) || '' };
            } catch (e) { out.config = { ok: false, message: String(e && e.message || e) }; }
          }
        }

        /* 多端同步：拿刚读到的共享词库和插件本地标记对账 ——
           桌面/网页端改得更晚 → 听词库的；插件本地还没写回的 → 顺手补写回 vocab.json。 */
        if (out.ok) {
          try {
            const raw = (got && got.raw) || null;
            if (raw) out.reconcile = await reconcileMarksWithVocab(raw);
          } catch (e) { out.reconcile = { error: String((e && e.message) || e) }; }
        }

        /* 让下一次 ensureVocab 重新按刚写入的词库构建 map / link */
        _vocab = { map: null, rec: null, link: null, at: 0 };
        _articles.clear();
        const v = await ensureVocab(false);
        out.vocab = v.link;
        if (!out.ok) {
          out.error = out.vocabError || '没检测到墨阶本地服务，也未绑定存档目录';
          out.cached = v.rec ? { count: v.rec.count, label: v.rec.label } : null;
        }
        return out;
      } catch (e) {
        return { ok: false, error: String(e && e.message || e) };
      }
    }

    case 'translateStatus': {
      const s = await store.getSettings();
      const aiModels = (s.ai && Array.isArray(s.ai.models)) ? s.ai.models : [];
      const aiActive = aiModels.find(m => m.id === s.ai.activeId) || aiModels[0] || null;
      return {
        ok: true,
        enabled: !!s.translate.enabled,
        direct: true,                     /* 后台直连翻译接口，不再依赖本地服务转发 */
        viaLocal: false,
        engine: s.api.engine,
        configured: tr.engineConfigured(s.api),
        labels: tr.ENGINE_LABELS,
        autoEngines: tr.AUTO_ENGINES,
        importedAt: s.api.importedAt || 0,
        ai: { configured: aiModels.length > 0, count: aiModels.length, model: aiActive ? (aiActive.name || aiActive.model) : '' }
      };
    }

    case 'translate': {
      try {
        const r = await runTranslate(msg.q, msg.engine, { fresh: !!msg.fresh });
        return { ok: true, engine: r.engine, text: r.text, full: !!r.full, examples: r.examples || [] };
      }
      catch (e) { return { ok: false, error: 'translate-failed', message: String(e && e.message || e) }; }
    }

    case 'translateWord': {
      /* 单词弹窗「翻译」按钮：强制重新请求接口，取完整词典义项（不自动写库，由用户点「＋」或「覆盖」） */
      try {
        const r = await runTranslate(msg.word || msg.q, msg.engine || '', { fresh: true });
        return { ok: true, engine: r.engine, text: r.text, full: !!r.full, examples: r.examples || [] };
      } catch (e) { return { ok: false, error: 'translate-failed', message: String(e && e.message || e) }; }
    }

    case 'aiTranslate': {
      try { const r = await runAiTranslate(msg.q); return { ok: true, engine: r.engine, text: r.text, model: r.model || '' }; }
      catch (e) { return { ok: false, error: 'ai-translate-failed', message: String(e && e.message || e) }; }
    }

    case 'aiTranslateWord': {
      /* AI 单词翻译：按词性分组输出完整义项（无需用户选翻译接口，走已导入的大模型） */
      try {
        const r = await runAiTranslate(msg.word || msg.q, { word: true });
        return { ok: true, engine: r.engine, text: r.text, model: r.model || '', full: true };
      } catch (e) { return { ok: false, error: 'ai-translate-failed', message: String(e && e.message || e) }; }
    }

    case 'wordExamples': {
      /* 常见中英双语例句：复用有道词典完整词条（translate.js 内缓存，不重复请求网络） */
      try {
        const s = await store.getSettings();
        const r = await tr.wordExamples(msg.word, {
          api: s.api, engine: s.api.engine, proxyBase: '', root: s.link.pcRoot || '',
          fresh: !!msg.fresh, dictBase: (s.api && s.api.dictBase) || '', fetchImpl: (u, o) => fetch(u, o)
        });
        return { ok: true, engine: r.engine, examples: r.examples || [] };
      } catch (e) { return { ok: false, error: 'examples-failed', message: String(e && e.message || e), examples: [] }; }
    }

    case 'setWordMeaning': {
      /* 卡片「覆盖 / 单条＋并入」：写共享 vocab.json（含 meaningLocked），连不上时先存本机兜底 */
      try { return await applyWordMeaning(msg.word, msg.meaning, msg.display, msg.locked); }
      catch (e) { return { ok: false, error: 'meaning-failed', message: String(e && e.message || e) }; }
    }

    case 'wordStatuses': {
      /* 批量查一批词在「墨阶词库 + 用户手标」里的状态。字幕划词与正文着色共用：
         内容脚本把当前看到的词丢进来，只回传命中的状态对（unknown 不回传，省体积）。
         词形还原交给 text.js（articleStatuses 内部走 lemmas），页面侧只做 toLowerCase 查表。 */
      try {
        const words = Array.isArray(msg.words) ? msg.words.slice(0, 4000) : [];
        const [vocab, marks] = await Promise.all([ensureVocab(false), ensureMarks(false)]);
        const map = mergeWordMarks(vocab.map, marks);
        /* linked：词库（或手标）里到底有没有东西。内容脚本据此决定「要不要给字幕上色」——
           空词库时每个词都会算 unknown，满屏橙点比不标更糟，所以宁可不着色。 */
        const linked = map.size > 0;
        if (!words.length) return { ok: true, linked, statuses: [] };
        return { ok: true, linked, statuses: articleStatuses(words.join(' '), map) };
      } catch (e) { return { ok: false, error: 'status-failed', message: String(e && e.message || e) }; }
    }

    case 'phraseInfo': {
      try {
        const p = await ensurePhrases();
        return { ok: true, ready: p.isLoaded(), count: p.isLoaded() ? p.size() : 0, error: _phrErr };
      } catch (e) { return { ok: false, ready: false, count: 0, error: String(e && e.message || e) }; }
    }

    case 'phraseScan': {
      /* 内容脚本把段落数组丢进来，回每个段落里「词典收录的常用词组」的字符区间。
         关闭词组功能时直接回空，不加载 950KB 的库。 */
      const paras = Array.isArray(msg.paras) ? msg.paras.map(t => String(t == null ? '' : t)) : [];
      try {
        const s = await store.getSettings();
        if (!s.phrases.enabled) return { ok: true, disabled: true, spans: paras.map(() => []) };
        const p = await ensurePhrases();
        if (!p.isLoaded()) {
          return { ok: false, error: 'phrases-unavailable', message: _phrErr || '词组库未就绪', spans: paras.map(() => []) };
        }
        return { ok: true, count: p.size(), spans: paras.map(t => scanPhrases(p, t)) };
      } catch (e) {
        return { ok: false, error: 'phrase-scan-failed', message: String(e && e.message || e), spans: paras.map(() => []) };
      }
    }

    case 'analyze': {
      try { return await analyzeHref(msg.href, tabId, { force: !!msg.force }); }
      catch (e) { return { error: 'analyze-failed', message: String(e && e.message || e) }; }
    }

    case 'analyzeActive': {
      const tabs = await api.tabs.query({ active: true, currentWindow: true });
      const t = tabs && tabs[0];
      if (!t || !t.url) return { error: 'no-tab', message: '当前标签页不可用' };
      try { return await analyzeHref(t.url, t.id, { force: !!msg.force }); }
      catch (e) { return { error: 'analyze-failed', message: String(e && e.message || e) }; }
    }

    case 'analyzeArticle': {
      try { return await analyzeArticle(msg); }
      catch (e) { return { ok: false, error: 'analyze-failed', reason: String(e && e.message || e) }; }
    }

    case 'dictLookup': {
      try { return await dictLookup(msg); }
      catch (e) { return { ok: false, error: 'lookup-failed', message: String(e && e.message || e) }; }
    }

    case 'vocabStatus': {
      /* 打开弹窗时顺手拉一次最新词库，保证「已联动词库 · N 词」和 PC/网页端一致 */
      try { await refreshVocabQuiet(true); } catch (e) { /* 忽略：用缓存兜底 */ }
      const v = await ensureVocab(!!msg.force);
      const s = v.rec ? store.vocabToMap(v.rec) : new Map();
      const st = v.link.source === 'dir' ? { ok: true, name: String(v.link.label || '').replace(/^存档目录 · /, '') } : await fsx.dirStatus();
      return {
        ...v.link,
        dirSupported: fsx.dirSupported(),
        dirBound: !!(st && st.ok),
        dirName: (st && st.name) || '',
        summary: vocabSummary(s),
        cached: v.rec ? { at: v.rec.at, count: v.rec.count, source: v.rec.source, label: v.rec.label } : null
      };
    }

    /* ---------- 标记 ---------- */
    case 'marksGet': {
      const m = await ensureMarks(!!msg.force);
      return {
        ok: true,
        words: m.words,
        highlights: listHighlights(m, msg.urlKey || ''),
        summary: marksSummary(m, msg.urlKey || '')
      };
    }

    case 'markSet': {
      const word = String(msg.word || '').toLowerCase();
      const m = await ensureMarks(false);
      const before = (m.words && m.words[word]) || null;
      let prev = '';
      if (before) prev = before.prev || '';       /* 已在手动覆盖中 → 延续最初的词库状态 */
      else if (msg.status) {
        const v = await ensureVocab(false);
        prev = (v && v.map && v.map.get(word)) || '';   /* 覆盖前这个词在共享词库里的状态（空 = 词库原本没有） */
      }
      const meaning = String(msg.meaning == null ? '' : msg.meaning).trim().slice(0, 4000);
      const si = meaning ? await getSenseInfo(word) : null;
      const locked = msg.meaningLocked != null ? !!msg.meaningLocked : !!(si && si.meaningLocked);
      const next = msg.status
        ? setWordMark(m, word, msg.status, Date.now(), prev, meaning, locked)
        : clearWordMark(m, word);
      await saveMarks(next);

      /* 标记写回共享 vocab.json（带释义）：存档目录直连优先；没绑定目录时走墨阶本地服务（桌面版 / 网页版）。
         取消标记（再点一次）→ 把词库恢复成覆盖前的状态（原本没这个词就删掉并记墓碑）。 */
      const meanMap = meaning ? { [word]: meaning } : (before && before.meaning ? { [word]: before.meaning } : null);
      let shared = null;
      if (msg.status) shared = await pushMarksToShared({ [word]: msg.status }, null, meanMap);
      else if (before) {
        if (before.prev) shared = await pushMarksToShared({ [word]: before.prev }, null, meanMap);
        else shared = await pushMarksToShared({}, [word]);
      }
      return {
        ok: true, word, status: msg.status || null,
        summary: marksSummary(next, msg.urlKey || ''),
        shared: shared ? {
          ok: !!shared.ok, via: shared.via || '', changed: shared.changed || 0, removed: shared.removed || 0,
          skipped: shared.skipped || '', error: shared.error || ''
        } : null
      };
    }

    case 'hlAdd': {
      const m = await ensureMarks(false);
      const next = addHighlight(m, msg.urlKey || '', msg.text, msg.note, Date.now());
      await saveMarks(next);
      return { ok: true, highlights: listHighlights(next, msg.urlKey || ''), summary: marksSummary(next, msg.urlKey || '') };
    }

    case 'hlDel': {
      const m = await ensureMarks(false);
      const next = delHighlight(m, msg.urlKey || '', msg.id);
      await saveMarks(next);
      return { ok: true, highlights: listHighlights(next, msg.urlKey || ''), summary: marksSummary(next, msg.urlKey || '') };
    }

    case 'marksClear': {
      const next = normalizeMarks(await store.clearMarks());
      _marks = next;
      _articles.clear();
      return { ok: true, summary: marksSummary(next, msg.urlKey || '') };
    }

    case 'setVocab': {
      /* 由选项页导入文件后调用 */
      const rec = await store.setVocab(msg.source || 'file', msg.label || '导入文件', msg.entries || []);
      _vocab = { map: null, rec: null, link: null, at: 0 };
      await ensureVocab(true);
      return { ok: true, count: rec.count, label: rec.label };
    }

    case 'settingsPatched': {
      /* 插件的评级 / 划线样式等偏好已在当前页面写入 storage：广播给其它标签页，立刻切到同一套 */
      try { await broadcastSettingsToTabs(); } catch (e) { /* 忽略 */ }
      return { ok: true };
    }

    case 'settingsChanged': {
      _vocab = { map: null, rec: null, link: null, at: 0 };
      _pc = { at: 0, base: '', root: '' };
      _serverBase = '';
      _marks = null;
      _articles.clear();
      const v = await ensureVocab(true);
      await ensureMarks(true);
      return { ok: true, vocab: v.link };
    }

    /* ---------- 存档目录直连（免启动桌面版 / 三端同步） ---------- */
    case 'dirStatus': {
      const name = await dirNameOf();
      const st = await fsx.dirStatus();
      return {
        ok: !!(st && st.ok),
        supported: fsx.dirSupported(),
        offscreen: fsx.offscreenSupported(),
        bound: !!(st && st.ok),
        name: name || '',
        perm: (st && st.perm) || '',
        error: (st && !st.ok) ? (st.error || '') : ''
      };
    }

    case 'dirSync': {
      /* 从绑定的存档目录读 vocab.json，立即替换词表缓存 */
      try {
        const got = await readVocabFromDir();
        if (!got) {
          const st = await fsx.dirStatus();
          return { ok: false, error: fsx.dirSupported() ? ((st && st.error) || '目录里没有 vocab.json') : '当前浏览器不支持目录直连（Firefox 请用「导入文件」或本地服务）' };
        }
        const rec = await store.setVocab('dir', got.label, got.entries);
        _vocab = { map: null, rec: null, link: null, at: 0 };
        _articles.clear();
        await ensureVocab(true);
        /* 每次手动同步都顺手把目录里的 settings.json（翻译接口 + 大模型配置）重新读一遍 */
        let config = null;
        try {
          const c = await importConfigFromDir({ force: true });
          config = c && c.ok
            ? { ok: true, configured: !!c.configured, engines: c.engines || [], engine: c.engine || '', importedAt: c.importedAt || 0, ai: c.ai || null }
            : { ok: false, message: (c && (c.message || c.error)) || '' };
        } catch (e) { config = { ok: false, message: String(e && e.message || e) }; }
        return { ok: true, count: rec.count, name: got.root, label: rec.label, config };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    }

    case 'dirImportConfig': {
      /* 显式从绑定的存档目录读 settings.json → 导入翻译接口配置（桌面版不必打开） */
      try {
        const r = await importConfigFromDir({ force: true });
        if (!r.ok) return { ok: false, error: r.error || 'failed', message: r.message || '读取失败' };
        return { ok: true, engine: r.engine, engines: r.engines || [], configured: r.configured, importedAt: r.importedAt, ai: r.ai || null };
      } catch (e) { return { ok: false, error: 'failed', message: String(e && e.message || e) }; }
    }

    case 'dirPushMarks': {
      /* 把本地全部词标记一次性推回共享词库（存档目录优先，其次墨阶本地服务） */
      const m = await ensureMarks(false);
      const changes = msg.changes && typeof msg.changes === 'object' ? msg.changes : vc.marksToChanges(m.words);
      const r = await pushMarksToShared(changes, null, marksMeanings(m));
      return { ok: !!r.ok, via: r.via || '', changed: r.changed || 0, added: r.added || 0, updated: r.updated || 0, skipped: r.skipped || '', error: r.error || '' };
    }

    case 'dirForget': {
      await fsx.dirForget();
      _dirName = '';
      await store.saveSettings({ link: { dirName: '' } });
      return { ok: true };
    }

    case 'dirProbe': {
      /* 诊断：离屏文档能不能起来（FSA 在 service worker 里不可用时的兜底通道） */
      const p = await fsx.probeOffscreen();
      return { ok: !!p.ok, error: p.error || '', hasFsa: !!p.hasFsa, supported: fsx.dirSupported(), offscreen: fsx.offscreenSupported() };
    }

    case 'tabGone':
      return { ok: true };

    default:
      return { ok: false, message: '未知消息类型：' + (msg && msg.type) };
  }
});

/* ================= 生命周期 ================= */
/* 词库定时静默同步：PC / 网页版里改的词，插件端最多 1 分钟自动拿到（设置页「立即同步」/ 打开弹窗也会即时拉） */
const SYNC_ALARM = 'iv.vocabSync';
function setupSyncAlarm() {
  try { if (api.alarms && api.alarms.create) api.alarms.create(SYNC_ALARM, { periodInMinutes: 1 }); } catch (e) { /* 忽略 */ }
}
if (api.alarms && api.alarms.onAlarm) {
  api.alarms.onAlarm.addListener(a => {
    if (a && a.name === SYNC_ALARM) {
      _vocabRefreshAt = 0;                 /* 定时任务强制拉一次 */
      refreshVocabQuiet(true).catch(() => null);
    }
  });
}
if (api.runtime.onStartup) api.runtime.onStartup.addListener(() => { setupSyncAlarm(); });
/* 扩展被重新加载 / 更新后，已打开标签页里**旧的**内容脚本会被孤立：
   `chrome.runtime` 变成 undefined，胶囊会报「与扩展后台通信失败：Cannot read properties
   of undefined (reading 'sendMessage')」，而点扩展图标（弹窗是新上下文）却能评估。
   修法：更新时就地重注入内容脚本（旧的会自毁让位），用户无需手动刷新页面。 */
async function reinjectContentScripts() {
  if (!api.scripting || !api.scripting.executeScript) return;
  let tabs = [];
  try { tabs = await api.tabs.query({}); } catch (e) { return; }
  for (const t of tabs) {
    if (!t || t.id == null || !t.url || !/^https?:/i.test(t.url)) continue;
    const video = /^https?:\/\/([^/]*\.)?(youtube\.com|bilibili\.com)\//i.test(t.url);
    const file = video ? 'src/content/content.js' : 'src/content/article.js';
    try {
      await api.scripting.executeScript({ target: { tabId: t.id, allFrames: false }, files: [file] });
    } catch (e) { /* 没有该站点主机权限（普通网页）→ 忽略，弹窗触发时再补 */ }
  }
}

api.runtime.onInstalled.addListener(async d => {
  await store.getSettings();                 /* 写入默认值 */
  setupSyncAlarm();
  if (d && d.reason === 'install' && api.runtime.openOptionsPage) {
    /* 首次安装打开选项页，引导联动设置 */
    try { api.runtime.openOptionsPage(); } catch (e) { /* 忽略 */ }
  }
  if (d && d.reason === 'update') {
    try { await reinjectContentScripts(); } catch (e) { /* 忽略 */ }
  }
});

/* 切标签 / 更新时清空角标，避免残留 */
api.tabs.onUpdated.addListener((tabId, info) => {
  if (info && info.status === 'loading' && api.action.setBadgeText) {
    try { api.action.setBadgeText({ tabId, text: '' }); } catch (e) { /* 忽略 */ }
  }
});
