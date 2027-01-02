/* 真机无头 Edge E2E：大模型导入 → AI 段落翻译 → AI 找书/导入公版书 → AI 生成书
   用法：node web/tests/test-ai-ui.mjs
   依赖：Python（serve.py）、Edge；全程使用临时 profile 和临时存档目录，不碰真实数据。 */
import { spawn } from 'child_process';
import { writeFileSync, rmSync, mkdtempSync } from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9246, SRV = 8668, MOCK = 8799;
const TMP = mkdtempSync(path.join(os.tmpdir(), 'inkladder-ai-e2e-'));
const PROFILE = path.join(TMP, 'profile');
const SANDBOX = path.join(TMP, 'store');

/* ---------- 本地假大模型服务（OpenAI 兼容） ---------- */
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    const send = obj => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const reply = content => send({ choices: [{ message: { role: 'assistant', content } }] });
    setTimeout(() => {
      if (req.url.startsWith('/v1/models')) return send({ data: [{ id: 'mock-model-a' }, { id: 'mock-model-b' }] });
      if (req.url.startsWith('/v1/chat/completions')) {
        let j = {};
        try { j = JSON.parse(body); } catch (e) {}
        const sys = (j.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
        const user = (j.messages || []).filter(m => m.role === 'user').map(m => m.content).join('\n');
        if (sys.includes('专业英汉翻译')) return reply('这是 AI 译文：港口在午夜熄灯。');
        if (sys.includes('分级阅读顾问')) return reply(JSON.stringify([{ title: 'The Time Machine', author: 'H. G. Wells', year: '1895', level: 'B2', fit: '96%', reason: '短小精悍的科幻经典，难度略高于你当前水平，能积累时间与科技词汇。', tags: ['科幻', '经典'], searchQuery: 'The Time Machine H. G. Wells' }]));
        if (user.includes('策划一本原创英文小说')) return reply(JSON.stringify({ title: 'The Glass Harbor', author: 'E2E Author', description: '灯塔熄灭前夜，少年必须找到最后一束光。', chapters: [{ title: 'Chapter 1: The Dark Harbor', summary: '港口熄灯，主角收到神秘来信。', targetWords: 300 }, { title: 'Chapter 2: The Glass Tower', summary: '他潜入塔顶，发现守灯人的秘密。', targetWords: 300 }] }));
        if (user.includes('第 1/2 章')) return reply('Chapter 1: The Dark Harbor\n\nThe harbor went dark at midnight. Mira held the letter tight.\n\nA bell rang under the water, and she stepped toward the pier.');
        if (user.includes('第 2/2 章')) return reply('Chapter 2: The Glass Tower\n\nAt the top of the tower, a single lamp still burned.\n\nShe reached for it — and the whole sea lit up.');
        return reply('OK');
      }
      res.writeHead(404); res.end('{}');
    }, 120);
  });
});
await new Promise(r => mock.listen(MOCK, '127.0.0.1', r));

const server = spawn(process.env.PY || 'python', [path.join(ROOT, 'web/tools/serve.py'), String(SRV), '--no-open'], { stdio: 'ignore' });
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--window-size=1280,920', 'about:blank'], { stdio: 'ignore' });
const killAll = () => {
  try { edge.kill(); } catch {}
  try { server.kill(); } catch {}
  try { mock.close(); } catch {}
  try { rmSync(TMP, { recursive: true, force: true }); } catch {}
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
const check = (n, c, extra) => res.push((c ? 'PASS' : 'FAIL') + ' ' + n + (extra !== undefined ? ' | ' + String(extra).slice(0, 160) : ''));
const shoot = async name => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(TMP, name), Buffer.from(s.result.data, 'base64'));
};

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
  (function(){
    var orig = window.fetch.bind(window);
    window.fetch = function(input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var dec = '';
      try { dec = decodeURIComponent(url); } catch (e) { dec = url; }
      var json = function(o) { return Promise.resolve(new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } })); };
      if (dec.indexOf('gutendex.com/books/') >= 0) return json({ results: [{ id: 35, title: 'The Time Machine', authors: [{ name: 'H. G. Wells' }], download_count: 1200, formats: { 'text/plain; charset=utf-8': 'https://www.gutenberg.org/cache/epub/35/pg35.txt' } }] });
      if (dec.indexOf('openlibrary.org/search.json') >= 0) return json({ docs: [{ key: '/works/OL1W', title: 'The Time Machine', author_name: ['H. G. Wells'], first_publish_year: 1895 }] });
      if (dec.indexOf('gutenberg.org') >= 0) {
        var body = '*** START OF THE PROJECT GUTENBERG EBOOK THE TIME MACHINE ***\\n\\nChapter I\\n\\n' +
          'The Time Traveller was expounding a recondite matter to us. His grey eyes shone and twinkled. '.repeat(10) +
          '\\n\\nChapter II\\n\\n' + 'I think that at that time none of us quite believed in the Time Machine. '.repeat(10) +
          '\\n\\n*** END OF THE PROJECT GUTENBERG EBOOK THE TIME MACHINE ***';
        return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'text/plain' } }));
      }
      return orig(input, init);
    };
  })();
` });

try {
  await send('Page.navigate', { url: `http://127.0.0.1:${SRV}/index.html` });
  await waitFor("window.IR && IR.reader && document.documentElement.dataset.boot === '1'", 20000, 'app boot');
  await sleep(600);

  check('页面启动无 JS 异常', exceptions.length === 0, exceptions.join(' ; '));
  check('新品牌显示在顶栏', await evl("document.querySelector('.brand-name').textContent.includes('墨阶 InkLadder') && document.querySelector('.logo').tagName === 'IMG' && document.querySelector('.logo').getAttribute('src') === 'icons/icon-192.png'") === true);
  check('「AI 生成书」位于「导入电子书」左侧', await evl("document.querySelector('#btnAiBook').nextElementSibling.id === 'btnImportBook' && document.querySelector('#btnAiBook').previousElementSibling.id === 'btnFindBook'") === true);

  /* ---------- 1. 设置 → 大模型 → 导入（获取模型列表 / 保存） ---------- */
  await evl("document.querySelector('[data-page=\"settings\"]').click()");
  await waitFor("document.querySelector('[data-sec=\"llm\"]')", 8000, 'llm section');
  check('设置页有大模型分区和导入按钮', await evl("!!document.querySelector('[data-sec=\"llm\"]') && !!document.querySelector('[data-ai-add]')") === true);
  await evl("document.querySelector('[data-tab=\"llm\"]').click()");
  await evl("document.querySelector('[data-ai-add]').click()");
  await waitFor("document.querySelector('.llm-dialog [data-ai-f=\"provider\"]')", 5000, 'llm dialog');
  await evl(`(() => {
    const box = document.getElementById('modalBox');
    const set = (f, v) => { const el = box.querySelector('[data-ai-f="' + f + '"]'); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
    set('provider', 'custom');
    set('name', 'E2E 测试模型');
    set('baseUrl', 'http://127.0.0.1:${MOCK}/v1');
    set('apiKey', 'sk-e2e-test');
    return true;
  })()`);
  await evl("document.querySelector('[data-ai-refresh]').click()");
  await waitFor("document.querySelector('[data-ai-model-pick]') && !document.querySelector('[data-ai-model-pick]').hidden && document.querySelectorAll('[data-ai-model-pick] option').length >= 3", 8000, 'model list');
  check('点 ⟳ 自动获取模型列表并显示下拉', await evl("document.querySelector('[data-ai-f=\"model\"]').value === 'mock-model-a' && document.querySelector('[data-ai-model-status]').textContent.includes('已获取 2 个模型')") === true,
    await evl("document.querySelector('[data-ai-model-status]').textContent"));
  await evl(`(() => { const sel = document.querySelector('[data-ai-model-pick]'); sel.value = 'mock-model-b'; sel.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  check('从列表选择模型会回填输入框', await evl("document.querySelector('[data-ai-f=\"model\"]').value") === 'mock-model-b');
  check('上下文窗口与创作策略有预设值', await evl("document.querySelector('[data-ai-f=\"contextWindow\"]').value === '128000' && document.querySelectorAll('.strat-chip').length >= 5 && document.querySelector('.strat-chip.on') && document.querySelector('.strat-chip.on').dataset.aiStrategyChip === 'engaging'") === true);
  await evl("document.querySelector('.strat-chip[data-ai-strategy-chip=\"graded\"]').click()");
  check('创作策略可多选（已选 2 项）', await evl("document.querySelectorAll('.strat-chip.on').length === 2 && document.querySelector('[data-ai-strategy-hint]').textContent.includes('已选 2 项')") === true,
    await evl("document.querySelector('[data-ai-strategy-hint]').textContent"));
  await evl("document.querySelector('[data-ai-strategy-manage]').click()");
  await waitFor("!document.querySelector('[data-ai-strategy-panel]').hidden && document.querySelectorAll('.strat-item').length >= 5", 4000, 'strategy panel');
  check('点「查看 / 编辑策略」展开全部策略列表', await evl("document.querySelectorAll('.strat-item').length >= 5 && !!document.querySelector('[data-strat-edit]')") === true);
  await evl("document.querySelector('[data-strat-edit=\"graded\"]').click()");
  await waitFor("document.querySelector('[data-strat-f=\"prompt\"]')", 4000, 'strategy editor');
  await evl(`(() => {
    const f = (k, v) => { const el = document.querySelector('[data-strat-f="' + k + '"]'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    f('desc', 'E2E 修改后的说明');
    f('prompt', '只用 800 个高频词，每段不超过三句。');
    return true;
  })()`);
  await evl("document.querySelector('[data-strat-save]').click()");
  await waitFor("!document.querySelector('[data-strat-f=\"prompt\"]')", 4000, 'strategy saved');
  check('策略可查看并编辑内置内容且持久化', await evl("IR.ai.strategy('graded').prompt.includes('800 个高频词') && IR.settings.data.ai.strategyEdits && !!IR.settings.data.ai.strategyEdits.graded && !!document.querySelector('.strat-item')") === true);
  await evl("document.querySelector('[data-strat-new]').click()");
  await waitFor("document.querySelector('[data-strat-f=\"name\"]')", 4000, 'new strategy editor');
  await evl(`(() => {
    const f = (k, v) => { const el = document.querySelector('[data-strat-f="' + k + '"]'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    f('name', 'E2E 反转策略');
    f('desc', '每章结尾都有反转');
    f('prompt', '每章结尾必须留一个反转，节奏先慢后快。');
    return true;
  })()`);
  await evl("document.querySelector('[data-strat-save]').click()");
  await waitFor("document.querySelectorAll('.strat-chip.on').length === 3", 4000, 'new strategy selected');
  check('可新建自定义策略并自动加入已选', await evl("document.querySelectorAll('.strat-chip.on').length === 3 && IR.ai.strategies().some(s => s.name === 'E2E 反转策略') && document.querySelector('[data-ai-strategy-hint]').textContent.includes('E2E 反转策略')") === true,
    await evl("document.querySelector('[data-ai-strategy-hint]').textContent"));
  await shoot('01-llm-dialog.png');
  await evl("document.querySelector('[data-ai-save]').click()");
  await waitFor("document.querySelectorAll('.llm-card').length === 1", 5000, 'llm card');
  check('保存后大模型卡片出现在设置页并设为当前', await evl("document.querySelector('.llm-card').textContent.includes('E2E 测试模型') && !!document.querySelector('.llm-card .api-badge.ok') && IR.ai.active().model === 'mock-model-b'") === true);
  check('保存后模型记录多选策略并在卡片显示组合', await evl("IR.ai.active().strategies.length === 3 && IR.ai.active().strategy === 'engaging' && document.querySelector('.llm-card').textContent.includes('强钩子') && document.querySelector('.llm-card').textContent.includes('分级阅读') && document.querySelector('.llm-card').textContent.includes('E2E 反转策略')") === true,
    await evl("JSON.stringify({s:IR.ai.active().strategies, card:document.querySelector('.llm-card').textContent.replace(/\\s+/g,' ').slice(0,200)})"));
  await shoot('02-llm-settings.png');

  /* ---------- 2. 阅读器段落翻译：译 + AI 两个按钮同样大小 ---------- */
  await evl("document.querySelector('[data-page=\"reader\"]').click()");
  await sleep(400);
  await evl("document.querySelector('#btnDemo').click()");
  await waitFor("document.querySelectorAll('.article p .para-tr').length >= 2", 12000, 'demo article');
  const btnInfo = await evl(`(() => {
    const p = document.querySelector('.article p');
    const btns = [...p.querySelectorAll('.para-tr')];
    const a = btns.find(b => b.dataset.mode === 'ai'), t = btns.find(b => !b.dataset.mode && !b.classList.contains('para-read'));
    if (!a || !t) return JSON.stringify({ ok: false });
    const ra = a.getBoundingClientRect(), rt = t.getBoundingClientRect();
    return JSON.stringify({ ok: true, aw: Math.round(ra.width*10)/10, tw: Math.round(rt.width*10)/10, ah: Math.round(ra.height*10)/10, th: Math.round(rt.height*10)/10, textA: a.textContent.trim(), labelT: t.getAttribute('aria-label'), svgT: !!t.querySelector('svg.ui-ico') });
  })()`);
  let bi = {}; try { bi = JSON.parse(btnInfo); } catch (e) {}
  check('每段同时有翻译图标和「AI」按钮且尺寸一致', bi.ok && bi.textA === 'AI' && bi.labelT === '翻译本段' && bi.svgT && Math.abs(bi.aw - bi.tw) <= 1 && Math.abs(bi.ah - bi.th) <= 1, btnInfo);
  await evl("document.querySelector('.article p .para-tr.para-ai').click()");
  await waitFor("document.querySelector('.para-trans[data-mode=\"ai\"] .pt-src')", 10000, 'ai translation');
  check('点「AI」调用导入的大模型翻译并显示引擎与译文', await evl("document.querySelector('.para-trans .pt-src').textContent.includes('AI · E2E 测试模型') && document.querySelector('.para-trans').textContent.includes('这是 AI 译文')") === true,
    await evl("document.querySelector('.para-trans').textContent.slice(0,120)"));
  await shoot('03-ai-paragraph-translate.png');

  /* ---------- 3. 找书 → AI 找书 → 核验公版书 → 一键导入 ---------- */
  await evl("document.querySelector('#btnBackShelf').click()");
  await waitFor("!document.querySelector('#shelfView').hidden", 5000, 'shelf');
  await evl("document.querySelector('#btnFindBook').click()");
  await waitFor("document.querySelector('[data-ftab=\"ai\"]')", 5000, 'find modal');
  await evl("document.querySelector('[data-ftab=\"ai\"]').click()");
  check('找书弹窗有站点搜索 / AI 找书双标签，AI 面板内置提示词与公版工具说明', await evl("document.querySelector('[data-fpane=\"ai\"]').textContent.includes('无需配置 MCP') && document.querySelector('[data-fpane=\"ai\"]').textContent.includes('i+1')") === true);
  await evl("document.querySelector('[data-af-genre]').value = '科幻'; document.querySelector('[data-af-go]').click()");
  await waitFor("document.querySelector('.ai-rec-card')", 12000, 'ai rec card');
  await waitFor("document.querySelector('.ai-rec-badge.ok')", 12000, 'gutenberg check');
  check('AI 找书显示推荐卡 + Gutenberg 可获取标记 + 导入按钮', await evl("document.querySelector('.ai-rec-card').textContent.includes('The Time Machine') && document.querySelector('.ai-rec-card').textContent.includes('Gutenberg #35') && !!document.querySelector('[data-rec-import]')") === true,
    await evl("document.querySelector('.ai-rec-card').textContent.replace(/\\s+/g,' ').slice(0,180)"));
  await shoot('04-ai-find-book.png');
  await evl("document.querySelector('[data-rec-import]').click()");
  await waitFor("!document.querySelector('#readingView').hidden && document.querySelector('#readingTitle').textContent.includes('The Time Machine')", 15000, 'imported gutenberg open');
  check('点「导入公版书到书架」自动下载并打开阅读', await evl("document.querySelectorAll('.article p').length >= 2") === true);

  /* ---------- 4. 书架 → AI 生成书（大纲 + 分章） ---------- */
  await evl("document.querySelector('#btnBackShelf').click()");
  await waitFor("!document.querySelector('#shelfView').hidden", 5000, 'shelf2');
  await sleep(400);
  const shelfCountBefore = await evl("document.querySelectorAll('#shelfList .sg-cell, #shelfList .book-card').length");
  await evl("document.querySelector('#btnAiBook').click()");
  await waitFor("document.querySelector('[data-aib-go]')", 5000, 'ai book dialog');
  check('AI 生成书弹窗含类型/题材/大纲/字数/章节/难度', await evl("['data-aib-genre','data-aib-theme','data-aib-outline','data-aib-words','data-aib-chapters','data-aib-difficulty'].every(k => !!document.querySelector('[' + k + ']'))") === true);
  await evl(`(() => {
    document.querySelector('[data-aib-genre]').value = '悬疑';
    document.querySelector('[data-aib-theme]').value = '灯塔';
    document.querySelector('[data-aib-outline]').value = '少年寻找最后一束光';
    document.querySelector('[data-aib-words]').value = '1200';
    document.querySelector('[data-aib-chapters]').value = '0';
    return true;
  })()`);
  await evl("document.querySelector('[data-aib-go]').click()");
  await waitFor("!document.querySelector('#readingView').hidden && document.querySelector('#readingTitle').textContent.includes('The Glass Harbor')", 25000, 'generated book open');
  const genInfo = await evl(`(async () => {
    const books = await IR.bookStore.getAll();
    const b = books.find(x => x.title === 'The Glass Harbor');
    return JSON.stringify({ found: !!b, fmt: b && b.fmt, blocks: b && b.blocks.length, heads: b && b.blocks.filter(x => x.t === 'h').length, toc: b && b.toc.length, words: b && b.wordCount, cover: !!(b && b.cover && b.cover.startsWith('data:image/svg+xml')), meta: b && b.aiMeta, text: b && b.text.slice(0, 260), bl: b && b.blocks });
  })()`);
  let gi = {}; try { gi = JSON.parse(genInfo); } catch (e) {}
  check('AI 生成书完成并自动加入书架、打开阅读', gi.found && gi.fmt === 'AI' && gi.heads === 2 && gi.toc === 2 && gi.words > 20 && gi.cover && gi.meta && gi.meta.genre === '悬疑' && gi.meta.requestedWords === 1200, genInfo.slice(0, 260));
  check('生成书的阅读页显示两个章节标题', await evl("document.querySelectorAll('.article .block-heading').length") === 2);
  await shoot('05-ai-generated-book.png');
  await evl("document.querySelector('#btnBackShelf').click()");
  await sleep(500);
  check('回到书架后能看到 AI 生成的书', await evl("document.querySelector('#shelfList').textContent.includes('The Glass Harbor') && document.querySelector('#shelfList').textContent.includes('The Time Machine')") === true);
  check('全流程无 JS 异常', exceptions.length === 0, exceptions.join(' ; '));
} catch (err) {
  check('E2E 执行异常', false, err && err.stack || err);
  try { await shoot('error.png'); } catch (e) {}
  const dump = await evl("document.body ? document.body.innerText.slice(0, 800) : ''");
  console.log('PAGE DUMP:', dump);
}

console.log(res.join('\n'));
console.log('FAILS=' + res.filter(r => r.startsWith('FAIL')).length + '/' + res.length);
try { ws.close(); } catch (e) {}
killAll();
process.exit(res.some(r => r.startsWith('FAIL')) ? 1 : 0);