/* 大模型模块单元测试（不联网）：node web/tests/test-ai.mjs
   覆盖：配置预设 / 模型列表获取 / 三种协议调用 / AI 翻译 / 词库画像 / AI 找书 / 公版书导入 / AI 生成书 */
import { readFileSync } from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = readFileSync(path.join(__dirname, '..', 'js', 'ai.js'), 'utf8');

const results = [];
const check = (n, c, extra) => { results.push((c ? 'PASS' : 'FAIL') + ' ' + n + (extra ? ' | ' + String(extra).slice(0, 140) : '')); if (!c) process.exitCode = 1; };

let calls = [];
let responder = null;
const ctx = {
  console, setTimeout, clearTimeout, AbortController, Date, Math, JSON, Number, String, Array, Object, Promise, Error, RegExp,
  fetch: async () => { throw new Error('不应直接调用 fetch'); },
  window: null
};
ctx.window = ctx;
ctx.IR = {
  settings: {
    data: { ai: { models: [], activeId: '' } },
    save() { ctx._saved = (ctx._saved || 0) + 1; }
  },
  translate: {
    apiFetch: async (url, opts) => {
      calls.push({ url, opts });
      if (!responder) throw new Error('no responder');
      return responder(url, opts);
    }
  },
  vocab: { cache: [
    { word: 'apple', display: 'apple', status: 'known' },
    { word: 'wander', display: 'wander', status: 'learning' },
    { word: 'obsidian', display: 'obsidian', status: 'new' }
  ] },
  importers: { buildToc: blocks => blocks.map((b, i) => b.t === 'h' ? { title: b.text, bi: i } : null).filter(Boolean) },
  bookStore: { put: async b => { ctx._books = ctx._books || []; ctx._books.push(b); return b; } }
};
vm.createContext(ctx);
vm.runInContext(src, ctx, { filename: 'ai.js' });
const ai = ctx.IR.ai;

const jsonRes = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(obj) });
const textRes = (text, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => text });

/* 1. 预设 */
check('内置服务商 ≥ 12 个', ai.PROVIDERS.length >= 12, ai.PROVIDERS.length);
check('内置协议含 openai / anthropic / gemini', ['openai', 'anthropic', 'gemini'].every(p => ai.PROTOCOLS.some(x => x.id === p)));
check('内置创作策略 ≥ 4 个且默认策略存在', ai.STRATEGIES.length >= 4 && ai.STRATEGIES.some(s => s.id === ai.DEFAULT_STRATEGY));
check('上下文窗口预设包含 8K/32K/128K/1M', [8192, 32768, 128000, 1000000].every(n => ai.CONTEXT_PRESETS.includes(n)));
check('normalize 补 https 与默认上下文/策略', (() => {
  const n = ai.normalize({ provider: 'deepseek', baseUrl: 'api.deepseek.com/v1/', model: 'deepseek-chat', apiKey: ' sk-x ' });
  return n.baseUrl === 'https://api.deepseek.com/v1' && n.protocol === 'openai' && n.contextWindow === 128000 && n.strategy === 'engaging' && n.apiKey === 'sk-x';
})());

/* 2. 增删改 + 当前模型 */
const m1 = ai.add({ name: 'DeepSeek 主力', provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-deep', model: 'deepseek-chat' });
check('add 保存并自动设为当前', ai.models().length === 1 && ai.active().id === m1.id && ctx._saved >= 1);
const m2 = ai.add({ name: 'Claude', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'sk-ant', model: 'claude-3-5-sonnet-latest', contextWindow: 200000, strategy: 'literary' });
ai.setActive(m2.id);
check('setActive 切换当前模型', ai.active().id === m2.id);
ai.update(m2.id, { name: 'Claude 文学' });
check('update 保留 id/createdAt 并更新字段', ai.get(m2.id).name === 'Claude 文学' && ai.get(m2.id).contextWindow === 200000);

/* 2b. 创作策略：多选 + 查看编辑 + 自定义 + 提示词拼接 */
const multi = ai.normalize({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', strategies: ['graded', 'literary', 'bad-id', 'graded'] });
check('normalize 支持多选策略、去重并过滤无效 id', multi.strategy === 'graded' && multi.strategies.join(',') === 'graded,literary', JSON.stringify(multi.strategies));
ai.update(m2.id, { strategies: ['engaging', 'graded'] });
check('update 保存多条策略并兼容首项 strategy', ai.get(m2.id).strategies.join(',') === 'engaging,graded' && ai.get(m2.id).strategy === 'engaging');
const multiPrompt = ai.strategyPrompt(ai.get(m2.id));
check('strategyPrompt 支持多条策略并编号拼接', multiPrompt.includes('1.') && multiPrompt.includes('强钩子') && multiPrompt.includes('2.') && multiPrompt.includes('分级阅读'));
check('AI 翻译 system 同时融合多条策略语气', (() => { const s = ai._translationSystem(ai.get(m2.id)); return s.includes('画面感') && s.includes('清晰常见'); })());
const savedGraded = ai.saveStrategy('graded', { name: '分级·改名', desc: '我的说明', prompt: '只用 500 个高频词，每段不超过三句。' });
check('saveStrategy 可编辑内置策略并持久化到 strategyEdits', savedGraded.name === '分级·改名' && ai.strategy('graded').prompt.includes('只用 500 个高频词') &&
  !!ctx.IR.settings.data.ai.strategyEdits.graded && ai.strategyPrompt('graded').includes('只用 500 个高频词'));
const customSt = ai.addStrategy({ name: '悬疑慢热', desc: '慢热但每章留悬念', prompt: '每章结尾留一个反转，节奏先慢后快。' });
check('addStrategy 新建自定义策略并出现在 strategies()', ai.strategies().some(s => s.id === customSt.id && !s.builtin && s.name === '悬疑慢热'));
const tempModel = ai.add({ name: '策略测试', provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'k', model: 'deepseek-chat', strategies: ['engaging', customSt.id] });
check('模型可保存自定义策略组合', ai.get(tempModel.id).strategies.join(',') === 'engaging,' + customSt.id);
ai.removeStrategy(customSt.id);
check('removeStrategy 删除自定义策略并从模型组合中剔除', !ai.strategies().some(s => s.id === customSt.id) && ai.get(tempModel.id).strategies.join(',') === 'engaging');
ai.remove(tempModel.id);
ai.resetStrategy('graded');
check('resetStrategy 恢复内置策略默认内容', ai.strategy('graded').name.indexOf('分级阅读') === 0 && !ctx.IR.settings.data.ai.strategyEdits.graded);

/* 3. 模型列表（OpenAI / Anthropic / Gemini） */
calls = [];
responder = () => jsonRes({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] });
let list = await ai.listModels({ provider: 'deepseek', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-deep' });
check('OpenAI 兼容 listModels 解析 data[].id 并排序', list.length === 2 && list[0] === 'deepseek-chat' && list[1] === 'deepseek-reasoner', list.join(','));
check('OpenAI 兼容 listModels 带 Bearer 头与正确 URL', calls[0].url === 'https://api.deepseek.com/v1/models' && calls[0].opts.headers.Authorization === 'Bearer sk-deep', calls[0].url);

calls = [];
responder = () => jsonRes({ data: [{ id: 'claude-3-5-sonnet-latest' }] });
list = await ai.listModels({ provider: 'anthropic', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'sk-ant' });
check('Anthropic listModels 带 x-api-key + anthropic-version', list[0] === 'claude-3-5-sonnet-latest' && calls[0].opts.headers['x-api-key'] === 'sk-ant' && calls[0].opts.headers['anthropic-version'] === '2023-06-01');

calls = [];
responder = () => jsonRes({ models: [
  { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
] });
list = await ai.listModels({ provider: 'gemini', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'AIza-test' });
check('Gemini listModels 过滤 generateContent 并去掉 models/ 前缀', list.length === 1 && list[0] === 'gemini-2.5-pro', list.join(','));
check('Gemini listModels key 放在查询参数', calls[0].url.indexOf('key=AIza-test') >= 0, calls[0].url);

/* 4. 三种协议 chat */
calls = [];
responder = () => jsonRes({ choices: [{ message: { content: '你好' } }] });
ai.setActive(m1.id);
let out = await ai.chat([{ role: 'system', content: 'S' }, { role: 'user', content: 'Hi' }]);
check('OpenAI chat 解析 choices[0].message.content', out === '你好');
check('OpenAI chat 请求 /chat/completions 且带 model/messages/max_tokens', calls[0].url === 'https://api.deepseek.com/v1/chat/completions' &&
  JSON.parse(calls[0].opts.body).model === 'deepseek-chat' && JSON.parse(calls[0].opts.body).max_tokens > 0);

calls = [];
responder = () => jsonRes({ content: [{ type: 'text', text: 'Hello!' }] });
ai.setActive(m2.id);
out = await ai.chat([{ role: 'system', content: 'SYS' }, { role: 'user', content: 'Hi' }]);
const ab = JSON.parse(calls[0].opts.body);
check('Anthropic chat 解析 content[].text 且 system 独立', out === 'Hello!' && calls[0].url === 'https://api.anthropic.com/v1/messages' && ab.system === 'SYS' && ab.max_tokens > 0);

calls = [];
const m3 = ai.add({ name: 'Gemini', provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'AIza-test', model: 'gemini-2.5-flash' });
ai.setActive(m3.id);
responder = () => jsonRes({ candidates: [{ content: { parts: [{ text: 'Gem' }, { text: 'ini' }] } }] });
out = await ai.chat([{ role: 'user', content: 'Hi' }]);
const gb = JSON.parse(calls[0].opts.body);
check('Gemini chat 拼接 parts[].text 且走 :generateContent', out === 'Gemini' && calls[0].url.includes('/models/gemini-2.5-flash:generateContent?') === false && calls[0].url.endsWith(':generateContent') && gb.contents[0].parts[0].text === 'Hi');

/* 5. 错误提示（本地转发已不限制白名单） */
ai.setActive(m1.id);
responder = () => jsonRes({ error: { message: 'Forbidden' } }, 403);
let errMsg = '';
try { await ai.listModels({ provider: 'custom', protocol: 'openai', baseUrl: 'https://my-llm.example.com/v1', apiKey: 'k', model: 'm' }); }
catch (e) { errMsg = e.message; }
check('403 提示模型服务拒绝访问（不再引导写 proxy-allow.txt）', /模型服务拒绝访问/.test(errMsg) && !/proxy-allow\.txt/.test(errMsg), errMsg);

responder = () => jsonRes({ error: { message: 'Invalid API key' } }, 401);
try { await ai.chat([{ role: 'user', content: 'hi' }]); errMsg = ''; }
catch (e) { errMsg = e.message; }
check('401 提示 API Key 无效', /API Key 无效/.test(errMsg), errMsg);

const emptyCfg = { ai: { models: [], activeId: '' } };
ctx.IR.settings.data = emptyCfg;
try { await ai.translate('Hello'); errMsg = ''; } catch (e) { errMsg = e.message; }
check('未导入模型时翻译给出明确指引', /设置 → 大模型/.test(errMsg), errMsg);

/* 6. AI 翻译（恢复配置） */
ctx.IR.settings.data = { ai: { models: [m1], activeId: m1.id } };
ai._cfg(); /* ensure */
calls = [];
responder = (url, opts) => jsonRes({ choices: [{ message: { content: '“你好世界”' } }] });
const tr = await ai.translate('Hello world');
check('AI 翻译返回译文与引擎标签（去外层引号）', tr.text === '你好世界' && /^AI · DeepSeek 主力$/.test(tr.engine), JSON.stringify(tr));
check('AI 翻译 system 提示词要求只输出译文', JSON.parse(calls[0].opts.body).messages[0].content.includes('只输出译文'));

/* 6b. AI 单词全义翻译（单词弹窗「AI 单词翻译」） */
calls = [];
responder = (url, opts) => jsonRes({ choices: [{ message: { content: '```\n- adj. 洁净的；干净的\n- v. 清洁；清理\n- n. 清洁\n```' } }] });
const tw = await ai.translateWord('clean');
const twSys = JSON.parse(calls[0].opts.body).messages[0].content;
check('AI 单词翻译要求按词性输出完整义项并清理 Markdown 行首',
  tw.full === true && tw.text === 'adj. 洁净的；干净的\nv. 清洁；清理\nn. 清洁' && /完整词典释义/.test(twSys) && /每行一个词性/.test(twSys), JSON.stringify(tw));
ctx.IR.settings.data = { ai: { models: [], activeId: '' } };
try { await ai.translateWord('clean'); errMsg = ''; } catch (e) { errMsg = e.message; }
check('未导入模型时 AI 单词翻译给出明确指引', /设置 → 大模型/.test(errMsg), errMsg);
ctx.IR.settings.data = { ai: { models: [m1], activeId: m1.id } };

/* 6c. 长难句拆解：可编辑 Skill + JSON 结构化（本地分色 + 整句翻译） */
ai.resetSentenceSkill();
const defSkill = ai.sentenceSkill();
check('默认长难句 Skill 保留修剪法并含 6 类成分与整句翻译要求', /修剪法/.test(defSkill) && ['主干', '从句', '介词短语', '非谓语', '同位语', '其他修饰'].every(x => defSkill.includes(x)) && /整句/.test(defSkill) && /必须提供/.test(defSkill));
let emptySkillThrew = false;
try { ai.saveSentenceSkill('   '); } catch (e) { emptySkillThrew = true; }
check('空白 Skill 拒绝保存', emptySkillThrew === true);
ai.saveSentenceSkill('自定义拆句法：先找主干，再标修饰。');
check('自定义拆句 Skill 可保存并立即生效', ai.sentenceSkillCustom() === true && ai.sentenceSkill() === '自定义拆句法：先找主干，再标修饰。' && ctx.IR.settings.data.ai.sentenceSkill.includes('自定义拆句法'));
calls = [];
responder = () => jsonRes({ choices: [{ message: { content: '```json\n{"segments":[{"text":"The wolf","role":"main"},{"text":", ","role":"modifier"},{"text":"driven by hunger","role":"non-finite"},{"text":", did not notice the trap","role":"主干"},{"text":"that the hunter set","role":"从句"},{"text":".","role":"other"}],"translation":"狼因为饥饿没有注意到猎人设下的陷阱。","skeleton":"The wolf did not notice the trap.","skeletonTranslation":"狼没有注意到陷阱。","tip":"driven by hunger 是过去分词短语作原因状语。"}\n```' } }] });
const sa = await ai.analyzeSentence('The wolf, driven by hunger, did not notice the trap that the hunter set.');
const saBody = JSON.parse(calls[0].opts.body);
check('analyzeSentence 使用自定义 Skill 并附带固定 JSON 输出约束', saBody.messages[0].content.includes('自定义拆句法') && saBody.messages[0].content.includes('只输出一个合法 JSON 对象') && saBody.messages[1].content.includes('The wolf'));
check('analyzeSentence 解析分段/角色归一化/整句翻译/主干/难点', sa.structured && sa.structured.segments.length === 6 && sa.structured.segments[2].role === 'nonfinite' && sa.structured.segments[3].role === 'main' && sa.structured.segments[4].role === 'clause' && sa.structured.segments[5].role === 'modifier' && sa.structured.translation.includes('陷阱') && sa.structured.skeleton === 'The wolf did not notice the trap.' && sa.structured.skeletonTranslation.includes('狼') && sa.structured.tip.includes('过去分词'));
calls = [];
responder = () => jsonRes({ choices: [{ message: { content: '【修剪后】：The wolf [driven (by hunger)] did not notice the trap {that the hunter set}.\n【核心主干】：The wolf did not notice the trap. (狼没发现陷阱)' } }] });
const saPlain = await ai.analyzeSentence('The wolf, driven by hunger, did not notice the trap that the hunter set.');
check('analyzeSentence 模型返回非 JSON 时保留纯文本降级（structured=null）', saPlain.structured === null && /【修剪后】/.test(saPlain.text));
ai.resetSentenceSkill();
check('恢复默认 Skill 后回到内置内容并清除自定义', ai.sentenceSkillCustom() === false && ai.sentenceSkill() === ai.LONG_SENTENCE_PROMPT && !ctx.IR.settings.data.ai.sentenceSkill);

/* 7. 词库画像 */
const prof = ai.vocabProfile(2000);
check('vocabProfile 统计已学/在学/生词本', prof.counts.total === 3 && prof.counts.known === 1 && prof.counts.learning === 1 && prof.counts.fresh === 1);
check('vocabProfile 写入词表与 i+1 难度建议', prof.text.includes('apple') && prof.text.includes('obsidian') && prof.text.includes('i+1'));

/* 8. AI 找书 + 公版书核验 + 导入 */
calls = [];
ai.setActive(m1.id);
responder = (url, opts) => {
  if (url.includes('/chat/completions')) {
    if (opts.body.includes('分级阅读顾问')) {
      return jsonRes({ choices: [{ message: { content: '```json\n[{"title":"The Time Machine","author":"H. G. Wells","year":"1895","level":"B2","fit":"96%","reason":"短小精悍的科幻经典，词汇难度略高于你当前水平。","tags":["科幻","经典"],"searchQuery":"The Time Machine H. G. Wells"}]\n```' } }] });
    }
    if (opts.body.includes('策划一本原创英文小说')) {
      return jsonRes({ choices: [{ message: { content: '{"title":"The Last Lamplighter","author":"A. Reed","description":"灯塔熄灭前夜，少年必须找到最后一束光。","chapters":[{"title":"Chapter 1: The Dark Harbor","summary":"港口灯火熄灭，主角发现一封神秘来信。","targetWords":300},{"title":"Chapter 2: The Glass Tower","summary":"他潜入塔顶，揭开守灯人的秘密。","targetWords":300}]}' } }] });
    }
    const body = JSON.parse(opts.body);
    const u = body.messages.find(m => m.role === 'user').content;
    if (u.includes('第 1/2 章')) return jsonRes({ choices: [{ message: { content: 'Chapter 1: The Dark Harbor\n\nThe harbor went dark at midnight. Mira held the letter tight.\n\nA bell rang under the water, and she stepped toward the pier.' } }] });
    if (u.includes('第 2/2 章')) return jsonRes({ choices: [{ message: { content: 'Chapter 2: The Glass Tower\n\nAt the top of the tower, a single lamp still burned.\n\nShe reached for it — and the whole sea lit up.' } }] });
  }
  if (url.startsWith('https://gutendex.com/books/')) {
    return jsonRes({ results: [{ id: 35, title: 'The Time Machine', authors: [{ name: 'H. G. Wells' }], download_count: 1000, formats: { 'text/plain; charset=utf-8': 'https://www.gutenberg.org/cache/epub/35/pg35.txt' } }] });
  }
  if (url.startsWith('https://openlibrary.org/search.json')) {
    return jsonRes({ docs: [{ key: '/works/OL123W', title: 'The Time Machine', author_name: ['H. G. Wells'], first_publish_year: 1895 }] });
  }
  if (url.includes('gutenberg.org')) {
    return textRes('\ufeff*** START OF THE PROJECT GUTENBERG EBOOK THE TIME MACHINE ***\r\n\r\nChapter I\r\n\r\nThe Time Traveller was expounding a recondite matter to us. His grey eyes shone and twinkled, and his usually pale face was flushed and animated. The fire burned brightly, and the soft radiance of the incandescent lights in the lilies of silver caught the bubbles that flashed and passed in our glasses.\r\n\r\nChapter II\r\n\r\nI think that at that time none of us quite believed in the Time Machine. The fact is, the Time Traveller was one of those men who are too clever to be believed: you never felt that you saw all round him; you always suspected some subtle reserve, some ingenuity in ambush, behind his lucid frankness.\r\n\r\n*** END OF THE PROJECT GUTENBERG EBOOK THE TIME MACHINE ***');
  }
  if (opts && opts.method === 'POST') return jsonRes({ choices: [{ message: { content: 'OK' } }] });
  return jsonRes({});
};
const recs = await ai.recommendBooks({ genre: '科幻', count: 3 });
check('recommendBooks 解析 markdown 包裹的 JSON 数组', recs.length === 1 && recs[0].title === 'The Time Machine' && recs[0].tags.length === 2, JSON.stringify(recs[0]));
check('recommendBooks 请求里带词库画像和题材', calls[0].opts.body.includes('apple') && calls[0].opts.body.includes('科幻'));
const lookup = await ai.lookupBook(recs[0]);
check('lookupBook 匹配 Gutendex 与 Open Library', lookup.gutenberg && lookup.gutenberg.id === 35 && lookup.openLibrary && lookup.openLibrary.key === '/works/OL123W', JSON.stringify(lookup));
const gbook = await ai.importGutenberg(lookup.gutenberg, recs[0]);
check('importGutenberg 去掉 Gutenberg 头尾并建块/目录/封面', gbook.fmt === 'GUTENBERG' && gbook.blocks.length >= 4 && gbook.toc.length >= 2 &&
  !gbook.text.includes('GUTENBERG EBOOK') && gbook.cover.startsWith('data:image/svg+xml') && gbook.wordCount > 10, gbook.blocks.length + ' blocks, ' + gbook.toc.length + ' toc');
check('importGutenberg 写入书架', ctx._books.includes(gbook));

/* 9. AI 生成书（大纲 + 分章写作） */
calls = [];
ai.setActive(m1.id);
const prog = [];
const gen = await ai.generateBook({ genre: '悬疑', theme: '灯塔', outline: '少年寻找最后一束光', words: 600, chapters: 2, difficulty: 'auto' }, {
  onProgress: p => prog.push(p), isCancelled: () => false
});
const chatBodies = calls.map(c => c.opts.body || '');
check('generateBook 返回完整书籍对象（标题/作者/简介/封面/目录/元数据）', gen.title === 'The Last Lamplighter' && gen.author === 'A. Reed' &&
  gen.blocks.filter(b => b.t === 'h').length === 2 && gen.toc.length === 2 && gen.cover.startsWith('data:image/svg+xml') &&
  gen.aiMeta && gen.aiMeta.chapters === undefined && gen.aiMeta.genre === '悬疑' && gen.aiMeta.requestedWords === 600, JSON.stringify({ title: gen.title, blocks: gen.blocks.length, toc: gen.toc.length }));
check('generateBook 正文由 2 章组成且写入书架', gen.text.includes('The harbor went dark') && gen.text.includes('the whole sea lit up') && gen.wordCount > 30 && ctx._books.includes(gen));
check('generateBook 请求带词库、难度 i+1、创作策略和我的大纲', chatBodies.some(b => b.includes('apple')) &&
  chatBodies.some(b => b.includes('i+1')) && chatBodies.some(b => b.includes('强钩子')) && chatBodies.some(b => b.includes('少年寻找最后一束光')));
check('generateBook 进度回调包含大纲/写作/完成', prog.some(p => p.stage === 'outline') && prog.filter(p => p.stage === 'writing').length >= 2 && prog.some(p => p.stage === 'done'));

/* 10. 取消生成 */
let cancelled = false;
const gen2 = ai.generateBook({ words: 600, chapters: 2 }, { isCancelled: () => { cancelled = true; return cancelled; } }).catch(e => e);
const e2 = await gen2;
check('generateBook 支持取消', e2 instanceof Error && /取消/.test(e2.message), e2.message);

/* 11. 删除模型 */
ai.remove(m3.id);
check('remove 删除模型并修正 activeId', !ai.get(m3.id) && !!ai.active());

console.log(results.join('\n'));
console.log('FAILS=' + results.filter(r => r.startsWith('FAIL')).length + '/' + results.length);