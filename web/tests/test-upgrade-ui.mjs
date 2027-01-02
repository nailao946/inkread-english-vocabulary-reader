/* 真机无头 Edge E2E：本轮 18 项 UI / 交互优化回归
   用法：node web/tests/test-upgrade-ui.mjs
   依赖：Python（serve.py）、Edge；全程临时 profile 与临时存档目录，不碰真实数据。 */
import { spawn, spawnSync } from 'child_process';
import { rmSync, mkdtempSync } from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9250, SRV = 8671;
const TMP = mkdtempSync(path.join(os.tmpdir(), 'inkladder-upgrade-e2e-'));
const PROFILE = path.join(TMP, 'profile');
const SANDBOX = path.join(TMP, 'store');

const killEdgeOnPort = () => {
  if (process.platform !== 'win32') return;
  try {
    spawnSync('powershell', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'msedge.exe' -and $_.CommandLine -match '--remote-debugging-port=${PORT}' -and $_.CommandLine -match '--headless=new' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
      { stdio: 'ignore' });
  } catch (e) {}
};
killEdgeOnPort();
const server = spawn(process.env.PY || 'python', [path.join(ROOT, 'web/tools/serve.py'), String(SRV), '--no-open'], { stdio: 'ignore' });
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--window-size=1280,920', 'about:blank'], { stdio: 'ignore' });
const killAll = () => {
  try { killEdgeOnPort(); } catch (e) {}
  try { edge.kill(); } catch (e) {}
  try { server.kill(); } catch (e) {}
  try { rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
};
process.on('exit', killAll);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = tabs.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) {}
    await sleep(250);
  }
  throw new Error('CDP 超时');
}
const ws = new WebSocket(await getWsUrl());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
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
const res = [];
const check = (n, c, extra) => res.push((c ? 'PASS' : 'FAIL') + ' ' + n + (extra !== undefined ? ' | ' + String(extra).slice(0, 180) : ''));

await send('Page.enable');
await send('Runtime.enable');
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  try {
    if (location.origin && location.origin.indexOf('http://127.0.0.1:${SRV}') === 0) {
      var raw = localStorage.getItem('ir.settings');
      var s = raw ? JSON.parse(raw) : {};
      s.storageDir = ${JSON.stringify(SANDBOX.replace(/\\/g, '/'))};
      s.ai = { models: [], activeId: '' };
      localStorage.setItem('ir.settings', JSON.stringify(s));
    }
  } catch (e) {}
` });

try {
  await send('Page.navigate', { url: `http://127.0.0.1:${SRV}/index.html` });
  await waitFor("window.IR && IR.reader && IR.cloud && IR.vocab && document.documentElement.dataset.boot === '1'", 20000, 'app boot');
  await sleep(500);
  check('页面启动无 JS 异常', exceptions.length === 0, exceptions.join(' ; '));

  /* 1. 主界面：无生词本入口；状态文案只保留已就绪（网页端无 WPF 标题栏） */
  check('主导航已移除生词本入口', await evl("!document.querySelector('[data-page=\"study\"]') && !document.querySelector('#page-study') && !document.querySelector('#studyMount')") === true);
  const navTexts = await evl("[...document.querySelectorAll('.nav-btn')].map(b => b.textContent.trim()).join(',')");
  check('导航只保留 阅读/词库/设置（无生词本）', navTexts === '阅读,词库,设置', navTexts);

  /* 2. 打开示例书，翻页模式：整页锁滚、目录悬浮不挤压、段落三按钮、句子 span */
  await evl("document.querySelector('#btnDemo').click()");
  await waitFor("!document.querySelector('#readingView').hidden && document.querySelectorAll('.article p').length >= 2", 10000, 'demo open');
  if (await evl("IR.reader.mode !== 'page'")) await evl("document.querySelector('#btnMode').click()");
  await waitFor("IR.reader.mode === 'page' && IR.reader.pageEls && IR.reader.pageEls.length > 0", 5000, 'page mode');
  const paged = JSON.parse(await evl(`(() => {
    const bodyOverflow = getComputedStyle(document.body).overflow;
    const head = document.querySelector('.reading-head');
    let prevented = false;
    const ev = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
    head.dispatchEvent(ev);
    prevented = ev.defaultPrevented;
    return JSON.stringify({ pagedCls: document.body.classList.contains('reader-paged'), bodyOverflow, prevented });
  })()`));
  check('翻页模式锁住整页纵向滚动（正文外滚轮不滚动页面）', paged.pagedCls === true && paged.bodyOverflow === 'hidden' && paged.prevented === true, JSON.stringify(paged));
  const paraBtns = JSON.parse(await evl(`(() => {
    const p = document.querySelector('.article p');
    const btns = [...p.querySelectorAll('.para-tr')];
    const [tr, ai, rd] = btns;
    const sizeOf = b => { const r = b.getBoundingClientRect(); return Math.round(r.width * 10) / 10 + 'x' + Math.round(r.height * 10) / 10; };
    return JSON.stringify({
      count: btns.length,
      trSvg: !!(tr && tr.querySelector('svg.ui-ico')), trLabel: tr ? tr.getAttribute('aria-label') : '',
      aiText: ai ? ai.textContent.trim() : '', aiLabel: ai ? ai.getAttribute('aria-label') : '',
      readSvg: !!(rd && rd.querySelector('svg.ui-ico')), readLabel: rd ? rd.getAttribute('aria-label') : '',
      sizes: btns.map(sizeOf),
      sents: p.querySelectorAll('.sent').length
    });
  })()`));
  check('段落末尾为翻译图标 / AI / 朗读图标三个同尺寸按钮，且正文按句包成 .sent',
    paraBtns.count === 3 && paraBtns.trSvg && paraBtns.trLabel === '翻译本段' && paraBtns.aiText === 'AI' && paraBtns.readSvg && paraBtns.readLabel === '朗读本段' &&
    paraBtns.sizes.length === 3 && paraBtns.sizes.every(s => s === paraBtns.sizes[0]) && paraBtns.sents >= 1, JSON.stringify(paraBtns));

  const tocCheck = JSON.parse(await evl(`(async () => {
    const scroll = document.querySelector('.reading-scroll');
    const before = scroll.getBoundingClientRect().width;
    document.querySelector('#tocFab').click();
    await new Promise(r => setTimeout(r, 320));
    const side = document.querySelector('#tocSide');
    const sr = side.getBoundingClientRect(), cr = scroll.getBoundingClientRect();
    const after = cr.width;
    const pos = getComputedStyle(side).position;
    const open = document.querySelector('#readingBody').classList.contains('toc-open');
    document.querySelector('#btnTocClose').click();
    await new Promise(r => setTimeout(r, 280));
    return JSON.stringify({ before, after, pos, open, overlay: sr.right > cr.left });
  })()`));
  check('目录从左侧滑出为悬浮抽屉：不挤压正文（宽度不变）', tocCheck.open === true && tocCheck.pos === 'fixed' && tocCheck.overlay === true && Math.abs(tocCheck.before - tocCheck.after) < 1, JSON.stringify(tocCheck));

  /* 3. 划词工具条：翻译 / 问 AI / 划线；划线持久化 + 划线列表 */
  const selCheck = JSON.parse(await evl(`(async () => {
    const p = document.querySelector('.article p');
    const sent = p.querySelector('.sent');
    const range = document.createRange(); range.selectNodeContents(sent);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    sent.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));
    const bar = document.querySelector('#selBar');
    const visible = !bar.hidden;
    const btns = visible ? [...bar.querySelectorAll('button')] : [];
    const labels = btns.map(b => b.getAttribute('aria-label') || '');
    const icons = {
      trans: !!bar.querySelector('#selTransBtn svg.ui-ico'),
      aiText: bar.querySelector('#selAiBtn') ? bar.querySelector('#selAiBtn').textContent.trim() : '',
      mark: !!bar.querySelector('#selMarkBtn svg.ui-ico')
    };
    const styleOf = b => { const cs = getComputedStyle(b); return [cs.color, cs.backgroundColor, cs.borderColor, cs.fontSize, cs.fontWeight, cs.height, cs.width].join('|'); };
    const styles = btns.map(styleOf);
    const uniform = styles.length === 3 && styles.every(s => s === styles[0]);
    document.querySelector('#selMarkBtn').click();
    await new Promise(r => setTimeout(r, 220));
    const hlCount = IR.reader.currentBook.highlights ? IR.reader.currentBook.highlights.length : 0;
    const marked = document.querySelectorAll('.article .sent.hl-marked').length;
    document.querySelector('#tocFab').click();
    await new Promise(r => setTimeout(r, 300));
    document.querySelector('#tocTabHighlights').click();
    await new Promise(r => setTimeout(r, 60));
    const hlItems = document.querySelectorAll('#highlightList .hl-item').length;
    const hlTab = !document.querySelector('#highlightList').hidden;
    document.querySelector('#btnTocClose').click();
    await new Promise(r => setTimeout(r, 260));
    return JSON.stringify({ visible, labels, icons, uniform, styles, hlCount, marked, hlItems, hlTab });
  })()`));
  check('选中句子弹出 翻译 / 问 AI / 划线 三个图标按钮',
    selCheck.visible === true && selCheck.labels.join(',') === '翻译,问 AI,划线' &&
    selCheck.icons.trans === true && selCheck.icons.aiText === 'AI' && selCheck.icons.mark === true, JSON.stringify(selCheck));
  check('划词工具条三个按钮的字体颜色与风格统一', selCheck.uniform === true, JSON.stringify(selCheck.styles));
  check('划线后句子上出现下划线并写入书籍，划线页签可集中查看', selCheck.hlCount === 1 && selCheck.marked >= 1 && selCheck.hlItems === 1 && selCheck.hlTab === true, JSON.stringify(selCheck));

  /* 4. 问 AI：长难句修剪法按钮走 IR.ai.analyzeSentence 并显示结果 */
  const aiCheck = JSON.parse(await evl(`(async () => {
    window.__aiAsked = '';
    IR.ai.active = () => true;
    IR.ai.analyzeSentence = async (text) => { window.__aiAsked = text; return { text: '【修剪后】：The wolf [driven (by hunger)] did not notice the trap {that the hunter set}.\\n【核心主干】：The wolf did not notice the trap.', engine: 'test-ai' }; };
    const p = document.querySelectorAll('.article p')[1] || document.querySelector('.article p');
    const sent = p.querySelector('.sent');
    const range = document.createRange(); range.selectNodeContents(sent);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    sent.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));
    document.querySelector('#selAiBtn').click();
    await new Promise(r => setTimeout(r, 180));
    const popup = document.querySelector('#wordPopup');
    const body = popup.querySelector('.wp-ai-body');
    const txt = body ? body.textContent : '';
    const ok = !popup.hidden && txt.includes('【修剪后】') && txt.includes('【核心主干】');
    const wide = popup.classList.contains('wp-wide');
    IR.ai.active = () => false;
    const close = popup.querySelector('[data-op="close"]'); if (close) close.click();
    return JSON.stringify({ ok, wide, asked: window.__aiAsked.length, txt: txt.slice(0, 60) });
  })()`));
  check('划词「问 AI」调用长难句拆解并展示【修剪后】/【核心主干】', aiCheck.ok === true && aiCheck.wide === true && aiCheck.asked > 0, JSON.stringify(aiCheck));

  /* 4b. 长难句拆解的结构化结果：本地按成分着色 + 整句翻译/核心主干/难点解析 */
  const saCheck = JSON.parse(await evl(`(() => {
    const out = IR.reader._renderSentenceAnalysis({ structured: { segments: [
      { text: 'The wolf', role: 'main' }, { text: ', ', role: 'modifier' }, { text: 'driven by hunger', role: 'nonfinite' }, { text: ', did not notice the trap', role: 'main' }, { text: 'that the hunter set', role: 'clause' }, { text: '.', role: 'modifier' }
    ], translation: '狼因为饥饿没有注意到猎人设下的陷阱。', skeleton: 'The wolf did not notice the trap.', skeletonTranslation: '狼没有注意到陷阱。', tip: 'driven by hunger 是过去分词短语作原因状语。' }, text: '' });
    const div = document.createElement('div'); div.innerHTML = out;
    const roles = [...div.querySelectorAll('.sa-seg')].map(x => x.className.replace(/^sa-seg\\s+/, ''));
    const vars = ['--sa-main', '--sa-clause', '--sa-prep', '--sa-nonfinite', '--sa-appos', '--sa-mod'].every(v => getComputedStyle(document.documentElement).getPropertyValue(v).trim());
    return JSON.stringify({
      roles, vars,
      sentence: (div.querySelector('.sa-sentence') || {}).textContent || '',
      chips: [...div.querySelectorAll('.sa-chip')].map(x => x.textContent.trim()),
      trans: (div.querySelector('.sa-translation') || {}).textContent || '',
      skeleton: (div.querySelector('.sa-skeleton-en') || {}).textContent || '',
      skeletonZh: (div.querySelector('.sa-skeleton-zh') || {}).textContent || '',
      tip: (div.querySelector('.sa-tip') || {}).textContent || ''
    });
  })()`));
  check('拆解结果本地按成分着色（主干/修饰/非谓语/从句）并保留原句', saCheck.roles.join(',') === 'sa-main,sa-modifier,sa-nonfinite,sa-main,sa-clause,sa-modifier' && saCheck.sentence === 'The wolf, driven by hunger, did not notice the trap that the hunter set.' && saCheck.vars === true && saCheck.chips.join(',') === '主干,从句,非谓语,其他修饰', JSON.stringify(saCheck));
  check('拆解结果同时展示整句翻译、核心主干（中英）和难点解析', saCheck.trans.includes('陷阱') && saCheck.skeleton === 'The wolf did not notice the trap.' && saCheck.skeletonZh.includes('狼') && saCheck.tip.includes('难点解析') && saCheck.tip.includes('过去分词'), JSON.stringify(saCheck));

  /* 5. 本段朗读 + 朗读全文从当前页第一句开始（stub TTS 合成） */
  const speechCheck = JSON.parse(await evl(`(async () => {
    IR.tts.canSpeak = () => true;
    window.__said = [];
    IR.tts._speakInternal = async (text) => { window.__said.push(text); await new Promise(r => setTimeout(r, 90)); return true; };
    IR.reader.jumpToPage(1);
    await new Promise(r => setTimeout(r, 80));
    const page = IR.reader.pageEls[IR.reader.pageIndex];
    const firstBi = +page.querySelector('[data-bi]').dataset.bi;
    const firstSent = IR.reader._splitSentences(IR.reader.blocks[firstBi].text)[0].trim();
    IR.reader.speech.play();
    await new Promise(r => setTimeout(r, 60));
    const activeCount = document.querySelectorAll('.reading-sentence').length;
    const paraOn = document.querySelectorAll('.para-read.on').length;
    const firstSpoken = window.__said[0] || '';
    IR.reader.speech.stop();
    await new Promise(r => setTimeout(r, 40));
    /* 本段朗读 */
    const p = document.querySelector('.article p');
    const paraBi = +p.dataset.bi;
    window.__said = [];
    IR.reader.speech.playParagraph(paraBi);
    await new Promise(r => setTimeout(r, 50));
    const paraBtnOn = document.querySelector('.para-read.on') ? document.querySelector('.para-read.on').dataset.read : '';
    const paraSentHi = document.querySelectorAll('.reading-sentence').length;
    const paraSpokenCount = window.__said.length;
    IR.reader.speech.stop();
    return JSON.stringify({ firstBi, firstSent: firstSent.slice(0, 40), firstSpoken: String(firstSpoken).slice(0, 40), activeCount, paraOn, paraBtnOn, paraBi, paraSentHi, paraSpokenCount });
  })()`));
  check('朗读全文从当前页第一段第一句开始并高亮当前句', speechCheck.firstSpoken === speechCheck.firstSent && speechCheck.activeCount === 1, JSON.stringify(speechCheck));
  check('段落「读」只读本段并高亮句子/按钮', speechCheck.paraBtnOn === String(speechCheck.paraBi) && speechCheck.paraSentHi >= 1 && speechCheck.paraSpokenCount >= 1, JSON.stringify(speechCheck));

  /* 6. 词库：点词发音、全选、固定批量条、回顶、多格式导出与范围规则 */
  await evl(`(async () => {
    for (const w of ['wolf', 'hunger', 'trap', 'hunter', 'quiet']) await IR.vocab.mark(w, w, 'new');
    return true;
  })()`);
  await evl("document.querySelector('#btnBackShelf').click()");
  await sleep(300);
  await evl("document.querySelector('[data-page=\"vocab\"]').click()");
  await waitFor("document.querySelector('#vocabMount [data-role=\"rows\"]') && document.querySelectorAll('.vrow:not(.vhead)').length >= 1", 8000, 'vocab rows');
  const vocabCheck = JSON.parse(await evl(`(async () => {
    window.__vocabSaid = '';
    IR.tts.speak = w => { window.__vocabSaid = w; };
    const row = document.querySelector('.vrow:not(.vhead)');
    const word = row.querySelector('.v-word');
    word.click();
    const said = window.__vocabSaid;
    const allChk = document.querySelector('[data-check-all]');
    allChk.checked = true; allChk.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 30));
    const batch = document.querySelector('[data-role="batch"]');
    const batchVisible = !batch.hidden;
    const batchFixed = getComputedStyle(batch).position;
    const selCount = +batch.querySelector('[data-role="selcount"]').textContent;
    const st = document.querySelector('#vocabMount')._state;
    const scopeSel = IR.vocab.exportScope(st).desc;
    document.querySelector('[data-bulk="clear"]').click();
    await new Promise(r => setTimeout(r, 20));
    const scopeAll = IR.vocab.exportScope(document.querySelector('#vocabMount')._state).desc;
    document.querySelector('[data-act="export-xlsx"]').click();
    await new Promise(r => setTimeout(r, 60));
    const fmts = [...document.querySelectorAll('.export-fmt')].map(l => l.querySelector('input').value);
    const selectedFmt = (document.querySelector('[data-export-fmt]:checked') || {}).value;
    const goDisabled = document.querySelector('[data-export-go]').disabled;
    const note = document.querySelector('[data-export-note]').textContent;
    const closeBtn = document.querySelector('.modal-close'); if (closeBtn) closeBtn.click();
    const srcEl = document.querySelector('.vrow:not(.vhead) .v-src');
    const srcTip = srcEl ? srcEl.title : '';
    const topBtn = document.querySelector('[data-role="top"]');
    return JSON.stringify({ said, word: word.textContent.trim(), batchVisible, batchFixed, selCount, scopeSel, scopeAll, fmts, selectedFmt, goDisabled, note: note.slice(0, 50), src: srcEl ? srcEl.textContent.trim() : '', srcTip, top: !!topBtn });
  })()`));
  check('词库点击单词发音', vocabCheck.said === vocabCheck.word, JSON.stringify(vocabCheck));
  check('词库全选后底部固定批量条显示并计数正确', vocabCheck.batchVisible === true && vocabCheck.batchFixed === 'fixed' && vocabCheck.selCount >= 1, JSON.stringify(vocabCheck));
  check('导出范围：勾选优先，未选导出全部；导出弹窗 4 种格式', vocabCheck.scopeSel.includes('已勾选') && vocabCheck.scopeAll.includes('全部') && vocabCheck.fmts.join(',') === 'bbdc,momo,excel-dictation,excel-full', JSON.stringify(vocabCheck));
  check('不背单词格式不足 20 词时禁用并提示', vocabCheck.selectedFmt === 'bbdc' && vocabCheck.goDisabled === true && vocabCheck.note.includes('20'), JSON.stringify(vocabCheck));
  check('词库来源悬浮可看具体出处且带回到顶部按钮', vocabCheck.top === true && vocabCheck.srcTip.length > 0, JSON.stringify(vocabCheck));

  /* 7. 设置页：关于、? 悬浮说明、翻译接口折叠、TTS 外部 API、存档打开、云同步无 ☁ / 状态上报 */
  await evl("document.querySelector('[data-page=\"settings\"]').click()");
  await waitFor("document.querySelector('[data-cloud-card]') && document.querySelector('[data-sec=\"github\"]')", 8000, 'settings');
  const brandCheck = JSON.parse(await evl(`(() => {
    const logo = document.querySelector('.topbar .brand .logo');
    const fav = document.querySelector('link[rel="icon"]');
    const apple = document.querySelector('link[rel="apple-touch-icon"]');
    return JSON.stringify({
      isImg: !!logo && logo.tagName === 'IMG',
      src: logo ? logo.getAttribute('src') : '',
      text: logo ? logo.textContent.trim() : '',
      fav: fav ? fav.getAttribute('href') : '',
      apple: apple ? apple.getAttribute('href') : ''
    });
  })()`));
  check('顶部 Logo 使用应用图标、页面 favicon / apple-touch-icon 统一',
    brandCheck.isImg && brandCheck.src === 'icons/icon-192.png' && brandCheck.text === '' &&
    brandCheck.fav === 'icons/icon-192.png' && brandCheck.apple === 'icons/icon-192.png', JSON.stringify(brandCheck));
  const setCheck = JSON.parse(await evl(`(async () => {
    const ghTab = document.querySelector('.settings-tabs [data-tab="github"]').textContent.trim();
    const tabsOrder = [...document.querySelectorAll('.settings-tabs button')].map(b => b.textContent.trim());
    const sectionsOrder = [...document.querySelectorAll('.settings-body .settings-section')].map(x => x.dataset.sec);
    const skillDetails = document.querySelector('details[data-sentence-skill]');
    const tipInput = document.querySelector('[data-sentence-skill-input]');
    const skillInfo = {
      exists: !!skillDetails, closed: !!skillDetails && skillDetails.open === false,
      badge: document.querySelector('[data-sentence-skill-badge]') ? document.querySelector('[data-sentence-skill-badge]').textContent.trim() : '',
      text: tipInput ? tipInput.value : '',
      inLlm: !!(document.querySelector('[data-sec="llm"] [data-sentence-skill]') && document.querySelector('[data-sec="llm"] [data-sentence-skill-save]') && document.querySelector('[data-sec="llm"] [data-sentence-skill-reset]'))
    };
    const tips = document.querySelectorAll('.help-tip').length;
    const tipTip = document.querySelector('.help-tip') ? document.querySelector('.help-tip').getAttribute('data-tip') : '';
    const mgr = document.querySelector('details[data-api-manager]');
    const mgrClosed = mgr && mgr.open === false;
    const backupBtns = [...document.querySelectorAll('.backup-actions button')].map(b => b.textContent.trim());
    const storeOpen = !!document.querySelector('[data-store-open]');
    const cloudTitle = document.querySelector('[data-cloud-title]').textContent;
    const eng = document.querySelector('[data-tts-engine]');
    eng.value = 'api'; eng.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 30));
    const apiVisible = !document.querySelector('[data-tts-api]').hidden;
    const providers = [...document.querySelectorAll('[data-tts-provider] option')].map(o => o.value);
    eng.value = 'local'; eng.dispatchEvent(new Event('change', { bubbles: true }));
    const ghVer = !!document.querySelector('[data-gh-ver]') && !!document.querySelector('[data-gh-check]');
    const star = !!document.querySelector('.gh-star');
    return JSON.stringify({ ghTab, tabsOrder, sectionsOrder, skillInfo, tips, tipTip: tipTip.slice(0, 20), mgrClosed, backupBtns, storeOpen, cloudTitle, apiVisible, providers, ghVer, star });
  })()`));
  check('设置排序：主题 → 发音 → 标注三色 → 翻译接口 → AI 大模型 → 快捷键 → 云同步与备份 → 关于',
    setCheck.tabsOrder.join(',') === '主题,发音,标注三色,翻译接口,AI 大模型,快捷键,云同步与备份,关于' &&
    setCheck.sectionsOrder.join(',') === 'theme,tts,colors,translate,llm,keys,storage,github', JSON.stringify({ tabs: setCheck.tabsOrder, secs: setCheck.sectionsOrder }));
  check('AI 大模型内置可编辑的长难句拆解 Skill（默认折叠，默认含修剪法与整句翻译要求）',
    setCheck.skillInfo.exists === true && setCheck.skillInfo.closed === true && setCheck.skillInfo.inLlm === true && setCheck.skillInfo.badge === '默认' && setCheck.skillInfo.text.includes('修剪法') && ['主干', '从句', '介词短语', '非谓语', '同位语', '其他修饰'].every(x => setCheck.skillInfo.text.includes(x)) && setCheck.skillInfo.text.includes('简体中文翻译') && setCheck.skillInfo.text.includes('必须提供'), JSON.stringify(setCheck.skillInfo).slice(0, 260));
  check('设置「关于」页含版本号、检测更新、支持作者小星星', setCheck.ghTab === '关于' && setCheck.ghVer === true && setCheck.star === true, JSON.stringify(setCheck));
  check('设置冗余说明改为标题旁 ? 悬浮提示', setCheck.tips >= 5 && setCheck.tipTip.length > 0, JSON.stringify(setCheck));
  check('翻译接口管理默认折叠精简', setCheck.mgrClosed === true, JSON.stringify(setCheck));
  check('TTS 支持切换外部 API 且含小米/豆包/阿里/OpenAI 兼容', setCheck.apiVisible === true && ['mimo', 'doubao', 'aliyun', 'openai'].every(k => setCheck.providers.includes(k)), JSON.stringify(setCheck));
  check('备份仅两按钮 + 存档目录可打开文件夹 + 云同步标题无 ☁', setCheck.backupBtns.join(',') === '导出备份,导入备份' && setCheck.storeOpen === true && !setCheck.cloudTitle.includes('☁'), JSON.stringify(setCheck));

  const skillUiCheck = JSON.parse(await evl(`(async () => {
    const details = document.querySelector('details[data-sentence-skill]');
    details.open = true;
    const input = document.querySelector('[data-sentence-skill-input]');
    input.value = '自定义拆句法：先找谓语动词，再按从句、介词短语、非谓语逐层标注。';
    document.querySelector('[data-sentence-skill-save]').click();
    await new Promise(r => setTimeout(r, 50));
    const saved = IR.ai.sentenceSkillCustom() === true && IR.ai.sentenceSkill().includes('先找谓语动词') && document.querySelector('[data-sentence-skill-badge]').textContent.trim() === '自定义' && document.querySelector('[data-sentence-skill-status]').textContent.includes('自定义') && String(IR.settings.data.ai.sentenceSkill || '').includes('先找谓语动词');
    document.querySelector('[data-sentence-skill-reset]').click();
    await new Promise(r => setTimeout(r, 50));
    const reset = IR.ai.sentenceSkillCustom() === false && document.querySelector('[data-sentence-skill-badge]').textContent.trim() === '默认' && input.value.includes('修剪法') && !IR.settings.data.ai.sentenceSkill && document.querySelector('[data-sentence-skill-status]').textContent.includes('默认');
    details.open = false;
    return JSON.stringify({ saved, reset });
  })()`));
  check('保存自定义 Skill 立即生效并写入设置；恢复默认还原内置提示词', skillUiCheck.saved === true && skillUiCheck.reset === true, JSON.stringify(skillUiCheck));

  /* 7b. 内置 6 款英文阅读字体：选项 + 本地 woff2 加载 + 阅读字体变量/预览同步 */
  const fontCheck = JSON.parse(await evl(`(async () => {
    const ff = document.querySelector('[data-ff]');
    const opts = [...ff.querySelectorAll('option')].map(o => o.value);
    const groups = [...ff.querySelectorAll('optgroup')].map(g => g.label);
    const map = { literata: 'Ink Literata', lora: 'Ink Lora', sourceserif: 'Ink Source Serif', newsreader: 'Ink Newsreader', ebgaramond: 'Ink EB Garamond', atkinson: 'Ink Atkinson' };
    const loaded = {};
    for (const v of Object.keys(map)) {
      const fam = map[v];
      try {
        const r = await document.fonts.load('16px "' + fam + '"');
        loaded[v] = r.length > 0 && document.fonts.check('16px "' + fam + '"');
      } catch (e) { loaded[v] = false; }
    }
    const prev = document.querySelector('[data-ff-preview]');
    const oldFam = IR.settings.data.reader.fontFamily;
    const realAfter = IR.reader._afterTypographyChange;
    IR.reader._afterTypographyChange = () => {};
    IR.settings.data.reader.fontFamily = 'literata';
    IR.reader._applyFont();
    const varSet = getComputedStyle(document.documentElement).getPropertyValue('--article-font').includes('Ink Literata');
    const previewFam = prev ? getComputedStyle(prev).fontFamily : '';
    const stacks = Object.keys(map).every(k => String(IR.reader.READING_FONTS[k] || '').includes(map[k]));
    IR.settings.data.reader.fontFamily = oldFam;
    IR.reader._applyFont();
    IR.reader._afterTypographyChange = realAfter;
    return JSON.stringify({ opts, groups, loaded, varSet, previewFam, stacks, hasPreview: !!prev });
  })()`));
  check('内置 6 款英文阅读字体可选并本地成功加载（woff2）',
    ['literata', 'lora', 'sourceserif', 'newsreader', 'ebgaramond', 'atkinson'].every(k => fontCheck.opts.includes(k)) &&
    fontCheck.groups.join(',') === '内置英文阅读字体,系统字体' &&
    fontCheck.stacks === true && fontCheck.hasPreview === true &&
    Object.values(fontCheck.loaded).every(Boolean), JSON.stringify(fontCheck));
  check('选择内置字体后阅读字体变量与预览区同步切换',
    fontCheck.varSet === true && fontCheck.previewFam.includes('Ink Literata'), JSON.stringify(fontCheck));

  /* 7c. 设置 → 主题里直接有阅读字体与排版（与阅读页 Aa 面板双向同步） */
  const themeTypoCheck = JSON.parse(await evl(`(async () => {
    const sec = document.querySelector('[data-sec="theme"]');
    const ff = sec.querySelector('[data-ff]');
    const prev = sec.querySelector('[data-ff-preview]');
    const fsBtns = [...sec.querySelectorAll('[data-fs]')];
    const lh = sec.querySelector('[data-lh]');
    const oldFam = IR.settings.data.reader.fontFamily;
    const oldSize = IR.settings.data.reader.fontSize;
    const oldLh = IR.settings.data.reader.lineHeight;
    const panelFf = document.querySelector('#fontPanel [data-ff]');
    ff.value = 'lora'; ff.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 40));
    const fam = IR.settings.data.reader.fontFamily;
    const varFam = getComputedStyle(document.documentElement).getPropertyValue('--article-font');
    const prevFam = prev ? getComputedStyle(prev).fontFamily : '';
    const panelSynced = !!panelFf && panelFf.value === 'lora';
    const upBtn = fsBtns.find(b => b.dataset.fs === '+1');
    upBtn.click();
    await new Promise(r => setTimeout(r, 20));
    const sizeUp = IR.settings.data.reader.fontSize;
    const sizeLabel = sec.querySelector('[data-fs-val]').textContent.trim();
    const panelSize = document.querySelector('#fontPanel [data-fs-val]').textContent.trim();
    lh.value = '2.3'; lh.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 20));
    const lhVal = IR.settings.data.reader.lineHeight;
    const lhText = sec.querySelector('[data-lh-val]').textContent.trim();
    ff.value = oldFam; ff.dispatchEvent(new Event('change', { bubbles: true }));
    IR.settings.data.reader.fontSize = oldSize; IR.settings.data.reader.lineHeight = oldLh;
    IR.settings.save(); IR.reader._applyFont(); IR.reader.syncTypographyUI();
    return JSON.stringify({ hasFont: !!ff, hasFs: fsBtns.length === 2, hasLh: !!lh, hasPrev: !!prev,
      fam, varOk: varFam.includes('Ink Lora'), prevOk: prevFam.includes('Ink Lora'), panelSynced,
      sizeUp, sizeOk: sizeUp === oldSize + 1 && String(sizeUp) === sizeLabel && String(sizeUp) === panelSize,
      lhVal, lhOk: Math.abs(lhVal - 2.3) < 1e-6 && lhText === '2.3' });
  })()`));
  check('设置 → 主题包含字体 / 字号 / 行距 / 预览，改动与阅读页 Aa 面板双向同步',
    themeTypoCheck.hasFont && themeTypoCheck.hasFs && themeTypoCheck.hasLh && themeTypoCheck.hasPrev &&
    themeTypoCheck.fam === 'lora' && themeTypoCheck.varOk && themeTypoCheck.prevOk && themeTypoCheck.panelSynced &&
    themeTypoCheck.sizeOk && themeTypoCheck.lhOk, JSON.stringify(themeTypoCheck));

  const dotCheck = JSON.parse(await evl(`(async () => {
    window.__inkMsgs = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = { postMessage: m => window.__inkMsgs.push(m) };
    const oldCfg = IR.cloud.cfg;
    const oldState = IR.cloud.state;
    IR.cloud.saveCfg({ provider: 'custom', url: 'http://127.0.0.1:9/dav/', dir: 'InkLadder', user: 'u', pass: 'p', auto: false, syncKeys: false }, { noUi: true, noAuto: true });
    IR.cloud.state = { lastSyncAt: Date.now(), lastError: '', lastSummary: null, settings: {}, vocab: {}, books: {} };
    IR.cloud.refreshUI();
    IR.cloud.state.lastError = '模拟失败';
    IR.cloud.refreshUI();
    const states = window.__inkMsgs.map(m => { try { return JSON.parse(m).state; } catch (e) { return ''; } });
    IR.cloud.cfg = oldCfg; IR.cloud.state = oldState; IR.cloud.refreshUI();
    return JSON.stringify(states);
  })()`));
  check('云同步状态上报：成功 ok（绿）/ 失败 err（红）', dotCheck.includes('ok') && dotCheck.includes('err') && dotCheck.filter((x, i, a) => a.indexOf(x) === i).every(x => ['ok', 'err', 'idle', 'syncing'].includes(x)), JSON.stringify(dotCheck));

  check('全流程无 JS 异常', exceptions.length === 0, exceptions.join(' ; '));
} catch (e) {
  check('测试执行异常', false, e && e.stack || e);
} finally {
  console.log(res.join('\n'));
  const fails = res.filter(r => r.startsWith('FAIL')).length;
  console.log(`UPGRADE_UI OK=${res.length - fails}/${res.length}`);
  try { ws.close(); } catch (e) {}
  killAll();
  process.exit(fails ? 1 : 0);
}
