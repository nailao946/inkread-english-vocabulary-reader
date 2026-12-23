/* InkLadder Video — 三端共享词库（vocab.json）的合并 / 写回纯逻辑
 *
 * 「一个位置、三端同步」的落点就是存档目录里的 vocab.json：
 *   桌面版（WPF 内置服务） / 网页版（start-server → serve.py） / 浏览器扩展
 *   三者读写同一份 <存档目录>/vocab.json。
 *
 * 托盘格式（与 web/js/filestore.js 的 IR.vocab.cache 完全一致）：
 *   [ { word, display, meaning, status, source, addedAt, updatedAt }, … ]
 *
 * 本模块只做纯函数（不碰 chrome.* / DOM / 磁盘），Node 可直接单测。
 */
import { normalizeStatus, statusStrict } from './vocab-source.js';

/** 插件写回时打的来源标记，便于在 Excel / 桌面版里区分 */
export const PLUGIN_SOURCE = 'inkread-plugin';

/** 合法词形：至少含一个字母/数字的词（挡住 ','、'   ' 这类脏 key 写进词库） */
const WORD_RE = /^[\p{L}\p{N}'’\-]{1,64}$/u;

/** 取词条的原形 key（小写）。桌面版写的是 word，个别备份只有 display。 */
export function entryWord(e) {
  if (!e || typeof e !== 'object') return '';
  return String(e.word || e.display || '').trim().toLowerCase();
}

/** 词条数组 → Map<word, status>（复用墨阶那套状态归一，容忍中文状态） */
export function entriesToStatusMap(list) {
  const m = new Map();
  for (const e of list || []) {
    const w = entryWord(e);
    if (!w) continue;
    m.set(w, normalizeStatus(e.status, 'new'));
  }
  return m;
}

/** 标记模型里的 words（{word:{status}}）→ {word: status} */
export function marksToChanges(words) {
  const out = {};
  const src = words || {};
  for (const k of Object.keys(src)) {
    const w = String(k || '').trim().toLowerCase();
    if (!w) continue;
    const st = src[k] && src[k].status;
    if (!st) continue;
    out[w] = st;
  }
  return out;
}

/**
 * 把 {word: status} 的改动合并进墨阶词条数组（原地不动，返回新数组）。
 *   · 已存在的词：改 status + updatedAt；若原词条没有释义且本次带了释义 → 顺带补全（不覆盖已有释义）
 *   · 新词：追加 {word, display, meaning: meanings[word] || '', status, source:'inkread-plugin', addedAt, updatedAt}
 * 状态未变化、释义也没补上的词会被跳过，因此「重复推送同一批标记」不会造成文件抖动。
 *
 * @param {Array} list      现有 vocab.json 内容（可为 null）
 * @param {object} changes  {word: status}
 * @param {number} now      时间戳
 * @param {object} [meanings] {word: 释义}（可选：卡片里查到的离线词典/在线翻译结果，写回词库后下次不再消耗 API）
 * @returns {{entries:Array, added:number, updated:number, changed:number}}
 */
export function upsertEntries(list, changes, now, meanings) {
  const src = Array.isArray(list) ? list.filter(e => e && typeof e === 'object') : [];
  const at = now || Date.now();
  const idx = new Map();
  src.forEach((e, i) => { const w = entryWord(e); if (w && !idx.has(w)) idx.set(w, i); });
  const meanOf = (raw, w) => {
    if (!meanings || typeof meanings !== 'object') return '';
    const v = (meanings[w] != null ? meanings[w] : (meanings[raw] != null ? meanings[raw] : ''));
    return String(v == null ? '' : v).trim();
  };

  let added = 0, updated = 0;
  for (const raw of Object.keys(changes || {})) {
    const w = String(raw || '').trim().toLowerCase();
    if (!w || !WORD_RE.test(w)) continue;
    const st = statusStrict(changes[raw], '');
    if (!st) continue;
    const mean = meanOf(raw, w);
    const i = idx.get(w);
    if (i == null) {
      idx.set(w, src.length);
      src.push({
        word: w, display: w, meaning: mean, status: st,
        source: PLUGIN_SOURCE, addedAt: at, updatedAt: at
      });
      added++;
    } else {
      const cur = src[i];
      const stChanged = statusStrict(cur.status, '') !== st;
      const needMean = !!mean && !String(cur.meaning || '').trim();
      if (stChanged || needMean) {
        const next = { ...cur, status: st, updatedAt: at };
        if (needMean) next.meaning = mean;
        src[i] = next;
        updated++;
      }
    }
  }
  return { entries: src, added, updated, changed: added + updated };
}

/** 墓碑：把被取消标记、且词库原本没有的词记下来（带时间戳），防止别的端旧缓存把它加回来 */
export function addTombstones(list, words, at) {
  const src = Array.isArray(list) ? list.filter(t => t && t.word) : [];
  const map = new Map(src.map(t => [String(t.word).toLowerCase(), Number(t.at) || 0]));
  for (const raw of (words || [])) {
    const w = String(raw || '').trim().toLowerCase();
    if (!w || !WORD_RE.test(w)) continue;
    map.set(w, at || Date.now());
  }
  return Array.from(map, ([word, t]) => ({ word, at: t }));
}

/** 重新标记了某个词 → 把它的墓碑清掉（新标记的时间更新，不再受旧墓碑约束） */
export function clearTombstones(list, words) {
  const set = new Set((words || []).map(w => String(w || '').trim().toLowerCase()).filter(Boolean));
  if (!set.size) return Array.isArray(list) ? list.slice() : [];
  return (Array.isArray(list) ? list : []).filter(t => t && t.word && !set.has(String(t.word).toLowerCase()));
}

/**
 * 从词条数组里删掉若干词（用于「取消手动标记」且该词原本并不在词库里 → 恢复原样）。
 * @param {Array}  list   现有 vocab.json 内容
 * @param {Array}  words  要删除的词（小写）
 * @returns {{entries:Array, removed:number}}
 */
export function removeEntries(list, words) {
  const src = Array.isArray(list) ? list.filter(e => e && typeof e === 'object') : [];
  const set = new Set((words || []).map(w => String(w || '').trim().toLowerCase()).filter(Boolean));
  if (!set.size) return { entries: src, removed: 0 };
  const out = src.filter(e => !set.has(entryWord(e)));
  return { entries: out, removed: src.length - out.length };
}

/** 只做比对，不产出新数组：判断一次推送会不会真的改文件 */
export function wouldChange(list, changes) {
  return upsertEntries(list, changes, 0).changed > 0;
}

/** 存档目录里 vocab.json 写的格式（与 filestore.writeJson 一致：1 空格缩进） */
export function stringifyVocab(entries) {
  return JSON.stringify(entries || [], null, 1);
}

/** 从文本解析 vocab.json；容忍 BOM 与墨阶备份对象（{vocab:[…]}） */
export function parseVocabText(text) {
  let s = String(text == null ? '' : text);
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  s = s.trim();
  if (!s) return [];
  const data = JSON.parse(s);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.vocab)) return data.vocab;
  return [];
}
