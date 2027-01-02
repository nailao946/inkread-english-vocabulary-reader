/* 墨阶 InkLadder — 大模型能力（OpenAI 兼容 / Anthropic / Gemini）
   设置里「导入大模型」后，AI 段落翻译、AI 找书、AI 生成书共用这里的统一调用层。
   API 请求走 IR.translate.apiFetch（桌面版 / 本地服务转发），Key 只存本机设置。 */
window.IR = window.IR || {};

IR.ai = {
  /* ---------- 内置服务商 / 协议 / 预设 ---------- */
  PROVIDERS: [
    { id: 'openai', name: 'OpenAI', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', contextWindow: 128000, hint: 'api.openai.com → API keys（sk-…）' },
    { id: 'deepseek', name: 'DeepSeek', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', contextWindow: 128000, hint: 'platform.deepseek.com → API keys' },
    { id: 'aliyun', name: '阿里云百炼', protocol: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', contextWindow: 128000, hint: '百炼控制台 → API-KEY（sk-…）' },
    { id: 'volcano', name: '火山方舟 · 豆包', protocol: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', contextWindow: 128000, hint: 'console.volcengine.com/ark → API Key（ark-…）' },
    { id: 'moonshot', name: 'Moonshot Kimi', protocol: 'openai', baseUrl: 'https://api.moonshot.cn/v1', contextWindow: 128000, hint: 'platform.moonshot.cn → API Key' },
    { id: 'zhipu', name: '智谱 GLM', protocol: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', contextWindow: 128000, hint: 'open.bigmodel.cn → API Key' },
    { id: 'siliconflow', name: '硅基流动 SiliconFlow', protocol: 'openai', baseUrl: 'https://api.siliconflow.cn/v1', contextWindow: 128000, hint: 'cloud.siliconflow.cn → API 密钥' },
    { id: 'openrouter', name: 'OpenRouter', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', contextWindow: 128000, hint: 'openrouter.ai → Keys（sk-or-…）' },
    { id: 'anthropic', name: 'Anthropic Claude', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', contextWindow: 200000, hint: 'console.anthropic.com → API keys（sk-ant-…）' },
    { id: 'gemini', name: 'Google Gemini', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', contextWindow: 1000000, hint: 'aistudio.google.com → Get API key' },
    { id: 'ollama', name: 'Ollama（本地）', protocol: 'openai', baseUrl: 'http://localhost:11434/v1', contextWindow: 32768, hint: '本地运行，API Key 随便填或留空' },
    { id: 'lmstudio', name: 'LM Studio（本地）', protocol: 'openai', baseUrl: 'http://localhost:1234/v1', contextWindow: 32768, hint: '本地运行，API Key 随便填或留空' },
    { id: 'custom', name: '自定义（OpenAI 兼容）', protocol: 'openai', baseUrl: '', contextWindow: 128000, hint: '任何兼容 /chat/completions 的服务' }
  ],
  PROTOCOLS: [
    { id: 'openai', name: 'OpenAI 兼容（/chat/completions）' },
    { id: 'anthropic', name: 'Anthropic Messages（/messages）' },
    { id: 'gemini', name: 'Google Gemini（generateContent）' }
  ],
  STRATEGIES: [
    { id: 'engaging', name: '强钩子 · 追读感（推荐）', desc: '开篇即冲突，章末留悬念，句子有画面感；AI 生成书首选。', prompt: '开篇三句内制造冲突或悬念，主角目标明确、阻碍不断升级，每章结尾必须留一个让人想立刻翻下一章的钩子，避免平铺直叙。' },
    { id: 'graded', name: '分级阅读 · i+1', desc: '严控生词比例，多用高频词与已学词，生词少量复现。', prompt: '严格控制难度，以高频词与学习者已学词为主，少量生词必须能从上下文猜出并在后续反复出现，句子不要过于绕。' },
    { id: 'literary', name: '文学细腻', desc: '重视文笔、氛围与句式变化，译文保留原文语气。', prompt: '重视氛围、意象与句式变化，用词讲究但不堆砌辞藻，译文保留原文的文学语气。' },
    { id: 'concise', name: '简洁高效', desc: '短句为主、信息密度高，不绕弯。', prompt: '短句为主，信息密度高，少用形容词堆砌，节奏明快。' },
    { id: 'balanced', name: '均衡', desc: '自然流畅，难度与趣味兼顾。', prompt: '自然流畅，难度与趣味兼顾，叙事推进清楚。' }
  ],
  CONTEXT_PRESETS: [8192, 16384, 32768, 65536, 128000, 200000, 1000000],
  /* 长难句成分角色（本地着色渲染用，提示词要求模型只输出这些 role） */
  SENTENCE_ROLES: [
    { id: 'main', label: '主干' },
    { id: 'clause', label: '从句' },
    { id: 'prep', label: '介词短语' },
    { id: 'nonfinite', label: '非谓语' },
    { id: 'appositive', label: '同位语' },
    { id: 'modifier', label: '其他修饰' }
  ],
  SENTENCE_ROLE_LABELS: { main: '主干', clause: '从句', prep: '介词短语', nonfinite: '非谓语', appositive: '同位语', modifier: '其他修饰' },

  DEFAULT_CONTEXT: 128000,
  DEFAULT_STRATEGY: 'engaging',

  /* ---------- 配置存取 ---------- */
  _cfg() {
    const s = IR.settings.data;
    if (!s.ai || typeof s.ai !== 'object') s.ai = { models: [], activeId: '' };
    if (!Array.isArray(s.ai.models)) s.ai.models = [];
    if (typeof s.ai.activeId !== 'string') s.ai.activeId = '';
    if (!s.ai.strategyEdits || typeof s.ai.strategyEdits !== 'object' || Array.isArray(s.ai.strategyEdits)) s.ai.strategyEdits = {};
    if (!Array.isArray(s.ai.customStrategies)) s.ai.customStrategies = [];
    return s.ai;
  },
  models() { return this._cfg().models; },
  provider(id) { return this.PROVIDERS.find(p => p.id === id) || this.PROVIDERS[this.PROVIDERS.length - 1]; },
  protocol(id) { return this.PROTOCOLS.find(p => p.id === id) ? id : 'openai'; },
  /* 生效的策略列表：内置预设 + 用户编辑覆盖 + 自定义策略 */
  strategies() {
    const cfg = this._cfg();
    const edits = cfg.strategyEdits || {};
    const out = this.STRATEGIES.map(s => {
      const e = edits[s.id] || {};
      return {
        id: s.id, builtin: true,
        name: (e.name != null && e.name !== '') ? e.name : s.name,
        desc: e.desc != null ? e.desc : s.desc,
        prompt: e.prompt != null && e.prompt !== '' ? e.prompt : s.prompt
      };
    });
    (cfg.customStrategies || []).forEach(c => {
      if (!c || !c.id || out.some(x => x.id === c.id)) return;
      out.push({ id: c.id, builtin: false, name: String(c.name || '自定义策略'), desc: String(c.desc || ''), prompt: String(c.prompt || '') });
    });
    return out;
  },
  strategy(id) { const list = this.strategies(); return list.find(p => p.id === id) || list[0]; },
  saveStrategy(id, data) {
    const cfg = this._cfg();
    const def = this.STRATEGIES.find(s => s.id === id);
    const clean = {
      name: String((data && data.name) || '').trim(),
      desc: String((data && data.desc) || '').trim(),
      prompt: String((data && data.prompt) || '').trim()
    };
    if (def) {
      const edit = {};
      if (clean.name && clean.name !== def.name) edit.name = clean.name;
      if (clean.desc !== def.desc) edit.desc = clean.desc;
      if (clean.prompt && clean.prompt !== def.prompt) edit.prompt = clean.prompt;
      if (Object.keys(edit).length) cfg.strategyEdits[id] = edit; else delete cfg.strategyEdits[id];
    } else {
      const c = cfg.customStrategies.find(s => s.id === id);
      if (c) {
        c.name = clean.name || c.name;
        c.desc = clean.desc;
        c.prompt = clean.prompt || c.prompt;
      }
    }
    IR.settings.save();
    return this.strategy(id);
  },
  resetStrategy(id) {
    const cfg = this._cfg();
    delete cfg.strategyEdits[id];
    IR.settings.save();
    return this.strategy(id);
  },
  addStrategy(data) {
    const cfg = this._cfg();
    const id = 'st_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const item = {
      id,
      name: String((data && data.name) || '').trim() || '自定义策略',
      desc: String((data && data.desc) || '').trim(),
      prompt: String((data && data.prompt) || '').trim()
    };
    cfg.customStrategies.push(item);
    IR.settings.save();
    return item;
  },
  removeStrategy(id) {
    const cfg = this._cfg();
    if (this.STRATEGIES.some(s => s.id === id)) return false;
    const i = cfg.customStrategies.findIndex(s => s.id === id);
    if (i < 0) return false;
    cfg.customStrategies.splice(i, 1);
    cfg.models.forEach(m => {
      if (Array.isArray(m.strategies)) m.strategies = m.strategies.filter(x => x !== id);
      if (m.strategies && !m.strategies.length) m.strategies = [this.DEFAULT_STRATEGY];
      if (m.strategy === id) m.strategy = (m.strategies && m.strategies[0]) || this.DEFAULT_STRATEGY;
    });
    IR.settings.save();
    return true;
  },
  /* 把模型里的策略配置（旧字段 strategy 字符串 / 新字段 strategies 数组）统一成有效 id 数组 */
  strategyIds(input) {
    const valid = this.strategies().map(s => s.id);
    let arr = [];
    if (Array.isArray(input)) arr = input.slice();
    else if (input && typeof input === 'object') {
      if (Array.isArray(input.strategies)) arr = input.strategies.slice();
      else if (typeof input.strategies === 'string' && input.strategies) arr = [input.strategies];
      if (!arr.length && input.strategy) arr = Array.isArray(input.strategy) ? input.strategy.slice() : [input.strategy];
    } else if (typeof input === 'string' && input) arr = [input];
    const out = [];
    arr.forEach(id => { if (valid.indexOf(id) >= 0 && out.indexOf(id) < 0) out.push(id); });
    if (!out.length) out.push(valid.indexOf(this.DEFAULT_STRATEGY) >= 0 ? this.DEFAULT_STRATEGY : valid[0]);
    return out;
  },
  normalize(c) {
    c = c || {};
    const p = this.provider(c.provider || 'custom');
    let baseUrl = String(c.baseUrl || '').trim().replace(/\/+$/, '');
    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) baseUrl = 'https://' + baseUrl;
    let n = parseInt(c.contextWindow, 10);
    if (!Number.isFinite(n) || n < 1024) n = p.contextWindow || this.DEFAULT_CONTEXT;
    const ids = this.strategyIds(c);
    return {
      id: c.id || '',
      name: String(c.name || '').trim() || (c.model ? String(c.model).trim() : p.name),
      provider: p.id,
      protocol: this.protocol(c.protocol || p.protocol),
      baseUrl,
      apiKey: String(c.apiKey || '').trim(),
      model: String(c.model || '').trim(),
      contextWindow: n,
      strategy: ids[0],
      strategies: ids,
      createdAt: c.createdAt || Date.now(),
      updatedAt: c.updatedAt || Date.now()
    };
  },
  active() {
    const cfg = this._cfg();
    return cfg.models.find(m => m.id === cfg.activeId) || cfg.models[0] || null;
  },
  get(id) { return this._cfg().models.find(m => m.id === id) || null; },
  setActive(id) {
    const cfg = this._cfg();
    if (!cfg.models.some(m => m.id === id)) return null;
    cfg.activeId = id;
    IR.settings.save();
    return this.get(id);
  },
  add(entry) {
    const cfg = this._cfg();
    const m = this.normalize(entry);
    if (!m.id) m.id = 'ai_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    m.createdAt = m.createdAt || Date.now();
    m.updatedAt = Date.now();
    cfg.models.push(m);
    if (!cfg.activeId) cfg.activeId = m.id;
    IR.settings.save();
    return m;
  },
  update(id, entry) {
    const cfg = this._cfg();
    const i = cfg.models.findIndex(m => m.id === id);
    if (i < 0) return null;
    const m = this.normalize(Object.assign({}, cfg.models[i], entry, { id, createdAt: cfg.models[i].createdAt }));
    m.updatedAt = Date.now();
    cfg.models[i] = m;
    if (!cfg.activeId) cfg.activeId = m.id;
    IR.settings.save();
    return m;
  },
  remove(id) {
    const cfg = this._cfg();
    const i = cfg.models.findIndex(m => m.id === id);
    if (i < 0) return false;
    cfg.models.splice(i, 1);
    if (cfg.activeId === id) cfg.activeId = cfg.models[0] ? cfg.models[0].id : '';
    IR.settings.save();
    return true;
  },
  label(cfg) { return cfg ? (cfg.name || cfg.model || 'AI 模型') : 'AI'; },
  strategyPrompt(input) {
    const list = this.strategyIds(input).map(id => this.strategy(id));
    if (list.length === 1) return `创作策略：${list[0].name}——${list[0].prompt}`;
    return '创作策略（可同时遵循以下多条，互为补充、不冲突时都要满足）：\n' +
      list.map((s, i) => `${i + 1}. ${s.name}：${s.prompt}`).join('\n');
  },

  /* ---------- 请求底层（统一走本地转发） ---------- */
  _apiFetch(url, opts) {
    if (IR.translate && typeof IR.translate.apiFetch === 'function') return IR.translate.apiFetch(url, opts);
    return fetch(url, opts);
  },
  async _request(url, opts, timeoutMs) {
    opts = Object.assign({}, opts || {});
    let timer = null, ctrl = null;
    if (typeof AbortController !== 'undefined' && timeoutMs) {
      ctrl = new AbortController();
      opts.signal = ctrl.signal;
      timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, timeoutMs);
    }
    try { return await this._apiFetch(url, opts); }
    catch (e) {
      if (e && e.name === 'AbortError') throw new Error('请求超时（' + Math.round((timeoutMs || 0) / 1000) + ' 秒）');
      throw e;
    } finally { if (timer) clearTimeout(timer); }
  },
  _errText(r, j, txt) {
    if (j && typeof j === 'object') {
      const e = j.error;
      if (e) return (e.message || e.code || (typeof e === 'string' ? e : JSON.stringify(e)));
      if (j.message) return String(j.message);
      if (j.error_msg) return String(j.error_msg);
      if (j.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
    }
    return String(txt || '').slice(0, 240) || ('HTTP ' + (r ? r.status : '?'));
  },
  _checkError(r, j, txt, label) {
    if (r && r.ok && !(j && j.error)) return;
    const msg = this._errText(r, j, txt);
    const status = r ? r.status : 0;
    let hint = '';
    if (status === 403) {
      hint = '（模型服务拒绝访问：请检查 API Key 权限、Base URL 路径，或该中转站是否允许调用此模型）';
    } else if (status === 401) {
      hint = '（API Key 无效、过期或没有权限）';
    } else if (status === 404) {
      hint = '（模型名不存在，或 Base URL / 接口地址填错了；点模型框右侧 ⟳ 重新获取模型列表）';
    } else if (status === 429) {
      hint = '（请求过于频繁或额度不足，稍后再试）';
    } else if (status >= 500) {
      hint = '（服务商暂时异常，稍后再试）';
    }
    const err = new Error(label + '：' + msg + hint);
    err.status = status;
    throw err;
  },

  _endpoint(cfg) {
    let base = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('大模型配置缺少 Base URL');
    if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
    if (cfg.protocol === 'anthropic') {
      base = base.replace(/\/messages$/i, '');
      return base + '/messages';
    }
    if (cfg.protocol === 'gemini') {
      base = base.replace(/\/models(?:\/.*)?$/i, '');
      return base + '/models/' + encodeURIComponent(cfg.model) + ':generateContent';
    }
    base = base.replace(/\/chat\/completions$/i, '');
    return base + '/chat/completions';
  },
  _modelsEndpoint(cfg) {
    let base = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('先填写 Base URL');
    if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
    if (cfg.protocol === 'anthropic') base = base.replace(/\/messages$/i, '');
    else if (cfg.protocol === 'gemini') {
      base = base.replace(/\/models(?:\/.*)?$/i, '');
      return base + '/models?pageSize=1000&key=' + encodeURIComponent(cfg.apiKey || '');
    } else base = base.replace(/\/chat\/completions$/i, '');
    return base + '/models';
  },
  _headers(cfg) {
    const h = { 'Content-Type': 'application/json' };
    if (cfg.protocol === 'anthropic') {
      h['x-api-key'] = cfg.apiKey;
      h['anthropic-version'] = '2023-06-01';
    } else if (cfg.apiKey) {
      h['Authorization'] = 'Bearer ' + cfg.apiKey;
    }
    return h;
  },

  /* 获取模型列表（模型输入框右侧的 ⟳ 按钮调用） */
  async listModels(rawCfg) {
    const cfg = this.normalize(rawCfg);
    if (!cfg.baseUrl) throw new Error('先填写 Base URL');
    if (!cfg.apiKey && cfg.protocol !== 'gemini' && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cfg.baseUrl)) {
      throw new Error('先填写 API Key');
    }
    const url = this._modelsEndpoint(cfg);
    let r, txt, j;
    try { r = await this._request(url, { method: 'GET', headers: this._headers(cfg) }, 30000); }
    catch (e) { throw new Error('获取模型列表失败：' + (e.message || e)); }
    txt = await r.text();
    try { j = txt ? JSON.parse(txt) : {}; } catch (e) { j = null; }
    if (!r.ok || (j && j.error)) this._checkError(r, j, txt, cfg.protocol === 'gemini' ? 'Gemini' : '模型服务');
    let list = [];
    if (j && Array.isArray(j.data)) {
      list = j.data.map(x => x && (x.id || x.name || x.model));
    } else if (j && Array.isArray(j.models)) {
      list = j.models.filter(m => !m || !Array.isArray(m.supportedGenerationMethods) || m.supportedGenerationMethods.indexOf('generateContent') >= 0)
        .map(m => m && (m.name || m.id || m.model));
    } else if (Array.isArray(j)) {
      list = j.map(x => typeof x === 'string' ? x : (x && (x.id || x.name)));
    }
    list = Array.from(new Set(list.filter(x => typeof x === 'string' && x.trim())
      .map(x => x.replace(/^models\//, '').trim()))).sort((a, b) => a.localeCompare(b));
    if (!list.length) throw new Error('接口没有返回可用模型（可以手动填写模型名）');
    return list;
  },

  /* 统一对话：messages = [{role:'system'|'user'|'assistant', content}] */
  async chat(messages, opts) {
    opts = opts || {};
    const cfg = opts.config ? this.normalize(opts.config) : (opts.modelId ? this.get(opts.modelId) : this.active());
    if (!cfg) throw new Error('还没有导入大模型：请到「设置 → 大模型」导入你的模型');
    if (!cfg.baseUrl) throw new Error('大模型配置缺少 Base URL');
    if (!cfg.model) throw new Error('大模型配置缺少模型名（点模型输入框右侧的 ⟳ 可自动获取）');
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cfg.baseUrl);
    if (!cfg.apiKey && !isLocal && cfg.protocol !== 'gemini') throw new Error('大模型配置缺少 API Key');
    const label = 'AI（' + this.label(cfg) + '）';
    const contextWindow = cfg.contextWindow || this.DEFAULT_CONTEXT;
    const maxTokens = Math.max(64, Math.min(opts.maxTokens || 4096, Math.max(256, Math.floor(contextWindow * 0.5))));
    const temp = opts.temperature == null ? 0.4 : opts.temperature;
    const url = this._endpoint(cfg);
    let body, headers = this._headers(cfg);

    if (cfg.protocol === 'anthropic') {
      const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
      const msgs = messages.filter(m => m.role !== 'system').map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
      if (!msgs.length) msgs.push({ role: 'user', content: 'Hello' });
      body = { model: cfg.model, max_tokens: maxTokens, temperature: temp, messages: msgs };
      if (sys) body.system = sys;
    } else if (cfg.protocol === 'gemini') {
      const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
      const contents = messages.filter(m => m.role !== 'system').map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(m.content || '') }]
      }));
      if (!contents.length) contents.push({ role: 'user', parts: [{ text: 'Hello' }] });
      body = { contents, generationConfig: { temperature: temp, maxOutputTokens: maxTokens } };
      if (sys) body.systemInstruction = { parts: [{ text: sys }] };
    } else {
      const msgs = messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : (m.role === 'system' ? 'system' : 'user'), content: String(m.content || '') }));
      body = { model: cfg.model, messages: msgs, temperature: temp, max_tokens: maxTokens };
    }

    let r, txt, j;
    try {
      r = await this._request(url, { method: 'POST', headers, body: JSON.stringify(body) }, opts.timeoutMs || 180000);
    } catch (e) {
      throw new Error(label + ' 请求失败：' + (e.message || e));
    }
    txt = await r.text();
    try { j = txt ? JSON.parse(txt) : {}; } catch (e) { j = null; }
    if (!r.ok || (j && j.error)) this._checkError(r, j, txt, label);

    let out = '';
    if (j && Array.isArray(j.choices) && j.choices[0]) {
      const c = j.choices[0].message && j.choices[0].message.content;
      if (typeof c === 'string') out = c;
      else if (Array.isArray(c)) out = c.map(p => (p && (p.text || p.content)) || '').join('');
    } else if (j && Array.isArray(j.content)) {
      out = j.content.map(p => (p && p.text) || '').join('');
    } else if (j && Array.isArray(j.candidates) && j.candidates[0]) {
      const cand = j.candidates[0];
      const parts = (cand.content && cand.content.parts) || [];
      out = parts.map(p => (p && p.text) || '').join('');
      if (!out && cand.finishReason) throw new Error(label + '：没有返回文本（finishReason=' + cand.finishReason + '）');
    }
    out = String(out || '').trim();
    if (!out) throw new Error(label + '：返回了空内容（可能触发内容限制或 max_tokens 太小）');
    return out;
  },

  async test(rawCfg) {
    const reply = await this.chat([{ role: 'user', content: 'Connectivity test. Reply with exactly: OK' }], {
      config: rawCfg, temperature: 0, maxTokens: 64, timeoutMs: 60000
    });
    return { ok: true, reply };
  },

  /* ---------- AI 段落翻译 ---------- */
  _translationSystem(input) {
    const ids = this.strategyIds(input);
    const extras = [];
    if (ids.includes('literary')) extras.push('尽量保留原文的文学语气、节奏与画面感。');
    if (ids.includes('graded')) extras.push('优先使用清晰常见的汉语表达，长难句可适当拆分，便于英语学习者对照理解。');
    if (ids.includes('concise')) extras.push('译文简洁利落，不增删原意。');
    if (ids.includes('engaging')) extras.push('译文自然流畅、有画面感，保留原文的张力与语气。');
    return '你是专业英汉翻译。把用户给出的英文翻译成准确、自然、流畅的简体中文；保持原意、语气与段落节奏。只输出译文本身，不要解释、不要加引号、不要任何前后缀。' +
      (extras.length ? ' ' + extras.join(' ') : '');
  },
  _chunks(text, cfg) {
    const maxChars = Math.max(1200, Math.min(12000, Math.floor((cfg.contextWindow || this.DEFAULT_CONTEXT) * 1.1)));
    text = String(text || '').trim();
    if (text.length <= maxChars) return [text];
    const sentences = text.split(/(?<=[.!?。！？])\s+/);
    const out = [];
    let buf = '';
    for (const s of sentences) {
      if (!s) continue;
      if (buf && (buf.length + 1 + s.length) > maxChars) { out.push(buf); buf = ''; }
      if (s.length > maxChars) {
        for (let i = 0; i < s.length; i += maxChars) out.push(s.slice(i, i + maxChars));
      } else buf += (buf ? ' ' : '') + s;
    }
    if (buf) out.push(buf);
    return out.length ? out : [text];
  },
  async translate(text, opts) {
    opts = opts || {};
    const cfg = opts.config ? this.normalize(opts.config) : (opts.modelId ? this.get(opts.modelId) : this.active());
    if (!cfg) throw new Error('还没有导入大模型：请到「设置 → 大模型」导入你的模型');
    const chunks = this._chunks(text, cfg);
    const outs = [];
    for (const ch of chunks) {
      if (!ch.trim()) continue;
      const out = await this.chat([
        { role: 'system', content: this._translationSystem(cfg) },
        { role: 'user', content: ch }
      ], { config: cfg, temperature: 0.2, maxTokens: Math.min(4096, Math.max(512, Math.ceil(ch.length * 1.3))) });
      outs.push(out.replace(/^["“]|["”]$/g, ''));
    }
    const outText = outs.join('\n').trim();
    if (!outText) throw new Error('AI 没有返回译文');
    return { text: outText, engine: 'AI · ' + this.label(cfg), model: cfg.model };
  },

  /* ---------- AI 单词全义翻译（单词弹窗里的「AI 单词翻译」按钮） ---------- */
  async translateWord(word, opts) {
    opts = opts || {};
    const w = String(word || '').trim();
    if (!w) throw new Error('缺少要查询的单词');
    const cfg = opts.config ? this.normalize(opts.config) : (opts.modelId ? this.get(opts.modelId) : this.active());
    if (!cfg) throw new Error('还没有导入大模型：请先到「设置 → 大模型」导入并选择模型');
    const system = '你是专业英汉词典。请给出英文单词的完整词典释义：按词性分组（如 n. / v. / adj. / adv. 等），每行一个词性，列出该词性的所有常见中文义项，用中文分号“；”分隔。只输出释义行本身，不要英文解释、例句、编号、Markdown、引号或任何多余前后缀。';
    const raw = await this.chat([
      { role: 'system', content: system },
      { role: 'user', content: w }
    ], { config: cfg, temperature: 0.2, maxTokens: 1600 });
    const text = String(raw || '')
      .replace(/^```(?:text)?\s*/i, '').replace(/\s*```$/i, '')
      .split(/\r?\n+/)
      .map(line => line.replace(/\*\*/g, '').replace(/^\s*(?:[-*•#>]+\s*|\d+[.、)]\s*)/, '').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
    if (!text) throw new Error('AI 没有返回单词释义');
    return { text, engine: 'AI · ' + this.label(cfg), model: cfg.model, full: true };
  },

  /* ---------- AI 长难句拆解（划词工具条「问 AI」：可编辑 Skill + 本地分色 + 整句翻译） ---------- */
  LONG_SENTENCE_PROMPT: '你是一位专业的英语长难句分析师。请用“修剪法”帮用户拆解英语长难句：既标出句子成分，也给出完整、自然的中文翻译。\n' +
    '一、成分识别规则：\n' +
    '1. 主干（main）：主语、谓语、宾语/表语，以及限定动词所在的核心结构。\n' +
    '2. 从句（clause）：由 that, which, who, whom, whose, where, when, if, although, because, since, as 等引导的从句。\n' +
    '3. 介词短语（prep）：由 in, on, at, with, by, for, of, about, from, to 等介词开头的短语。\n' +
    '4. 非谓语动词短语（nonfinite）：由 doing / done / to do 开头的修饰性短语；注意区分谓语动词和非谓语动词。\n' +
    '5. 同位语（appositive）：夹在逗号、破折号中间或紧跟在名词后、用于解释名词身份的名词短语。\n' +
    '6. 其他修饰（modifier）：不属于以上类别的形容词、副词、标点或其他修饰成分。\n' +
    '二、拆解与翻译要求：\n' +
    '1. 按原句顺序把整句切成连续片段，每个片段标一个主要成分；片段拼接后必须覆盖原句所有单词与标点，不遗漏、不重复、不改写。\n' +
    '2. 修饰成分内部还有嵌套时，按最外层主要成分标注；不要把整句都标成主干，也不要只给主干。\n' +
    '3. 必须提供整句准确、通顺的简体中文翻译，不能只翻译主干。\n' +
    '4. 另外给出核心主干英文和核心主干中文翻译。\n' +
    '5. 如果句子有倒装、省略、复杂嵌套等难点，用一句中文简要点拨；没有就留空。\n' +
    '6. 保持简洁，不写长篇语法讲解。',
  SENTENCE_FORMAT_CONTRACT: '【输出格式（必须严格遵守）】\n只输出一个合法 JSON 对象，不要 Markdown 代码块、不要注释或额外说明。格式如下：\n' +
    '{"segments":[{"text":"原句中的连续片段","role":"main|clause|prep|nonfinite|appositive|modifier"}],"translation":"整句中文翻译","skeleton":"核心主干英文","skeletonTranslation":"核心主干中文","tip":"难点解析（没有则空字符串）"}\n' +
    '要求：segments 按原句顺序排列，全部 text 拼接后必须覆盖原句全部内容（含空格与标点）；role 只能取 main、clause、prep、nonfinite、appositive、modifier；translation 必填。',
  sentenceSkill() {
    const cfg = this._cfg();
    const custom = typeof cfg.sentenceSkill === 'string' ? cfg.sentenceSkill.trim() : '';
    return custom || this.LONG_SENTENCE_PROMPT;
  },
  sentenceSkillCustom() {
    const cfg = this._cfg();
    const custom = typeof cfg.sentenceSkill === 'string' ? cfg.sentenceSkill.trim() : '';
    return !!custom && custom !== this.LONG_SENTENCE_PROMPT.trim();
  },
  saveSentenceSkill(text) {
    const t = String(text == null ? '' : text).trim();
    if (!t) throw new Error('Skill 内容不能为空');
    const cfg = this._cfg();
    if (t === this.LONG_SENTENCE_PROMPT.trim()) delete cfg.sentenceSkill;
    else cfg.sentenceSkill = t;
    IR.settings.save();
    return this.sentenceSkill();
  },
  resetSentenceSkill() {
    const cfg = this._cfg();
    delete cfg.sentenceSkill;
    IR.settings.save();
    return this.sentenceSkill();
  },
  _roleId(raw) {
    const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/[\s_\-]+/g, '');
    if (!s) return 'modifier';
    const map = {
      main: 'main', 主干: 'main', 核心: 'main', 核心主干: 'main', svo: 'main', 主谓宾: 'main', subject: 'main', predicate: 'main', object: 'main',
      clause: 'clause', 从句: 'clause', 从属从句: 'clause', subordinate: 'clause', subordinateclause: 'clause',
      prep: 'prep', preposition: 'prep', prepositional: 'prep', prepositionalphrase: 'prep', 介词: 'prep', 介词短语: 'prep',
      nonfinite: 'nonfinite', 非谓语: 'nonfinite', 非谓语动词: 'nonfinite', 非谓语短语: 'nonfinite', 非谓语动词短语: 'nonfinite', participle: 'nonfinite', infinitive: 'nonfinite', gerund: 'nonfinite',
      appositive: 'appositive', appos: 'appositive', 同位语: 'appositive',
      modifier: 'modifier', modify: 'modifier', other: 'modifier', 其他: 'modifier', 其他修饰: 'modifier', 修饰: 'modifier', 修饰语: 'modifier'
    };
    if (map[s]) return map[s];
    if (/(从句|clause|subordinate)/.test(s)) return 'clause';
    if (/(介词|prep)/.test(s)) return 'prep';
    if (/(非谓语|nonfinite|participle|infinitive|gerund)/.test(s)) return 'nonfinite';
    if (/(同位语|appos)/.test(s)) return 'appositive';
    if (/(主干|核心|main|backbone|skeleton|主谓宾|主语|谓语|宾语)/.test(s)) return 'main';
    return 'modifier';
  },
  _parseJsonObject(raw) {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    s = s.replace(/^```(?:json|javascript|js)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const tryParse = t => {
      if (!t) return null;
      try {
        const o = JSON.parse(t);
        return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
      } catch (e) { /* 尝试清理尾逗号 */ }
      try {
        const o = JSON.parse(t.replace(/,\s*([}\]])/g, '$1'));
        return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
      } catch (e) { return null; }
    };
    let o = tryParse(s);
    if (o) return o;
    const start = s.indexOf('{');
    if (start < 0) return null;
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < s.length; i++) {
      const ch = s.charAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          o = tryParse(s.slice(start, i + 1));
          if (o) return o;
        }
      }
    }
    const end = s.lastIndexOf('}');
    return end > start ? tryParse(s.slice(start, end + 1)) : null;
  },
  parseSentenceAnalysis(raw) {
    const o = this._parseJsonObject(raw);
    if (!o) return null;
    const list = o.segments || o.parts || o.components || o.chunks || o.clauses;
    if (!Array.isArray(list) || !list.length) return null;
    const segments = [];
    for (const item of list) {
      if (item == null) continue;
      const text = typeof item === 'string' ? item : (item.text != null ? item.text : (item.t != null ? item.t : (item.content != null ? item.content : item.value)));
      if (typeof text !== 'string' || text === '') continue;
      const roleRaw = typeof item === 'object' ? (item.role != null ? item.role : (item.type != null ? item.type : (item.r != null ? item.r : item.label))) : 'modifier';
      segments.push({ text, role: this._roleId(roleRaw) });
    }
    if (!segments.length) return null;
    const str = v => (v == null ? '' : String(v).trim());
    return {
      segments,
      translation: str(o.translation || o.translationZh || o.translation_zh || o.translate || o.zh || o.chinese),
      skeleton: str(o.skeleton || o.backbone || o.core || o.mainClause || o.main_clause),
      skeletonTranslation: str(o.skeletonTranslation || o.skeleton_translation || o.skeletonZh || o.skeleton_zh || o.coreTranslation || o.mainTranslation),
      tip: str(o.tip || o.note || o.hardPoint || o.difficulty || o.explanation)
    };
  },
  async analyzeSentence(sentence, opts) {
    opts = opts || {};
    const s = String(sentence || '').trim();
    if (!s) throw new Error('缺少要分析的句子');
    const cfg = opts.config ? this.normalize(opts.config) : (opts.modelId ? this.get(opts.modelId) : this.active());
    if (!cfg) throw new Error('还没有导入大模型：请先到「设置 → 大模型」导入并选择模型');
    const skill = (opts.skill != null ? String(opts.skill) : this.sentenceSkill()).trim() || this.LONG_SENTENCE_PROMPT;
    const raw = await this.chat([
      { role: 'system', content: skill + '\n\n' + this.SENTENCE_FORMAT_CONTRACT },
      { role: 'user', content: s }
    ], { config: cfg, temperature: 0.15, maxTokens: 1800 });
    const text = String(raw || '')
      .replace(/^```(?:text|markdown|json)?\s*/i, '').replace(/\s*```$/i, '')
      .replace(/\*\*/g, '')
      .trim();
    if (!text) throw new Error('AI 没有返回分析结果');
    return { text, structured: this.parseSentenceAnalysis(text), engine: 'AI · ' + this.label(cfg), model: cfg.model };
  },

  /* ---------- 学习者词汇画像（AI 找书 / AI 生成书共用） ---------- */
  vocabProfile(maxChars) {
    const all = (IR.vocab && Array.isArray(IR.vocab.cache)) ? IR.vocab.cache : [];
    const known = [], learning = [], fresh = [];
    for (const e of all) {
      const w = (e && (e.display || e.word)) || '';
      if (!w) continue;
      if (e.status === 'known') known.push(w);
      else if (e.status === 'learning') learning.push(w);
      else fresh.push(w);
    }
    const limit = maxChars || 4000;
    const joinLimit = (arr, max) => {
      let s = '', n = 0;
      for (const w of arr) {
        if (s.length + w.length + 2 > max) break;
        s += (s ? ', ' : '') + w; n++;
      }
      return s + (n < arr.length ? ' …（共 ' + arr.length + ' 词）' : '');
    };
    let out = `学习者词库：共 ${all.length} 词（已学 ${known.length} / 在学 ${learning.length} / 生词本 ${fresh.length}）。\n`;
    if (!all.length) {
      out += '词库暂时为空：请按英语高频词主导的 B1（约 2500 词）难度来选材，不要使用生僻词。\n';
    } else {
      if (known.length) out += '已学（已掌握）词汇：' + joinLimit(known, Math.floor(limit * 0.52)) + '\n';
      if (learning.length) out += '在学（半掌握）词汇：' + joinLimit(learning, Math.floor(limit * 0.22)) + '\n';
      if (fresh.length) out += '生词本（尚未掌握）词汇：' + joinLimit(fresh, Math.floor(limit * 0.14)) + '\n';
      out += '难度建议：目标 i+1（可理解度约 95%–98%）；优先使用高频词与上面的已学词，生词只少量引入并在上下文中复现。';
    }
    return { text: out.slice(0, limit), counts: { total: all.length, known: known.length, learning: learning.length, fresh: fresh.length } };
  },

  _parseJson(raw, wantArray) {
    let s = String(raw || '').trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    let start = wantArray ? s.indexOf('[') : s.indexOf('{');
    let end = wantArray ? s.lastIndexOf(']') : s.lastIndexOf('}');
    if (start >= 0 && end > start) s = s.slice(start, end + 1);
    try { return JSON.parse(s); } catch (e) { return null; }
  },

  /* ---------- AI 找书 ---------- */
  async recommendBooks(opts) {
    opts = opts || {};
    const cfg = opts.config ? this.normalize(opts.config) : this.active();
    if (!cfg) throw new Error('还没有导入大模型：请到「设置 → 大模型」导入你的模型');
    const count = Math.max(1, Math.min(8, parseInt(opts.count, 10) || 5));
    const profile = this.vocabProfile(3600).text;
    const system = `你是一位英语分级阅读顾问，精通用可理解输入（i+1）与二语词汇发展规律为学习者选书。
请根据学习者的词库，推荐下一本最适合、最能让他进步且读得下去的真实英文书。
要求：
1. 只推荐真实存在的英文书籍（优先 Project Gutenberg / Standard Ebooks 可获取的公版书，也可以是常见出版书），严禁编造书名、作者或年份。
2. 难度控制在 i+1（可理解度约 95%–98%）：比当前水平略高一点，既有成就感又能学到新词。
3. 题材要有吸引力、能让人想一直读下去；兼顾篇幅与语言难度。
4. 只输出 JSON 数组，不要 markdown 代码块、不要任何解释。每项字段：
   title（书名原文）, author（作者）, year（出版年，可空字符串）, level（难度，如 B1/B2/C1 或 i+1）, fit（可理解度估计，如 "96%"）, reason（中文推荐理由，说明为什么适合我、能怎么进步，60–120字）, tags（2–4 个中文标签数组）, searchQuery（用于搜索的书名 + 作者）。
${this.strategyPrompt(cfg)}`;
    const user = `我的词汇情况：\n${profile}\n\n${opts.genre ? '我这次想看的题材 / 方向：' + opts.genre + '\n' : ''}请推荐 ${count} 本适合我下一阶段阅读的英文书。`;
    const raw = await this.chat([{ role: 'system', content: system }, { role: 'user', content: user }], { config: cfg, temperature: 0.65, maxTokens: 2600 });
    const arr = this._parseJson(raw, true);
    if (!Array.isArray(arr) || !arr.length) throw new Error('AI 返回的推荐格式无法解析，请重试一次');
    return arr.filter(x => x && x.title).slice(0, count).map(x => ({
      title: String(x.title || '').trim(),
      author: String(x.author || '').trim(),
      year: String(x.year || '').trim(),
      level: String(x.level || '').trim(),
      fit: String(x.fit || '').trim(),
      reason: String(x.reason || '').trim(),
      tags: Array.isArray(x.tags) ? x.tags.slice(0, 4).map(String) : [],
      searchQuery: String(x.searchQuery || [x.title, x.author].filter(Boolean).join(' ')).trim(),
      gutenberg: null,
      openLibrary: null
    }));
  },

  async _fetchJson(url, timeoutMs) {
    const r = await this._request(url, { method: 'GET' }, timeoutMs || 9000);
    const txt = await r.text();
    let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) {}
    if (!r.ok || !j) throw new Error('HTTP ' + r.status);
    return j;
  },
  /* 内置「找书工具」：用 Gutendex（Project Gutenberg 索引）+ Open Library 核验是否真实存在 / 可获取 */
  async lookupBook(rec) {
    const q = encodeURIComponent([rec.title, rec.author].filter(Boolean).join(' ') || rec.title);
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
    const want = norm(rec.title);
    const score = (t) => {
      const n = norm(t);
      if (!n) return 0;
      if (n === want) return 3;
      if (n.indexOf(want) >= 0 || want.indexOf(n) >= 0) return 2;
      const ws = want.split(' ').filter(w => w.length > 2);
      return ws.length ? ws.filter(w => n.indexOf(w) >= 0).length / ws.length : 0;
    };
    const tasks = [
      this._fetchJson('https://gutendex.com/books/?search=' + q, 9000).then(j => {
        const results = (j && j.results) || [];
        let best = null, bs = 0;
        for (const b of results.slice(0, 8)) {
          const sc = score(b.title);
          if (sc > bs) { bs = sc; best = b; }
        }
        if (best && bs >= 0.5) {
          let textUrl = '';
          const fm = best.formats || {};
          for (const k of Object.keys(fm)) {
            if (/^text\/plain/i.test(k) && /utf-?8/i.test(k + ' ' + fm[k])) { textUrl = fm[k]; break; }
          }
          if (!textUrl) for (const k of Object.keys(fm)) {
            if (/^text\/plain/i.test(k)) { textUrl = fm[k]; break; }
          }
          if (!textUrl) textUrl = 'https://www.gutenberg.org/cache/epub/' + best.id + '/pg' + best.id + '.txt';
          return { id: best.id, title: best.title, author: (best.authors || []).map(a => a.name).join(', '),
            download_count: best.download_count, textUrl, url: 'https://www.gutenberg.org/ebooks/' + best.id };
        }
        return null;
      }).catch(() => null),
      this._fetchJson('https://openlibrary.org/search.json?limit=1&q=' + q, 9000).then(j => {
        const d = (j && j.docs && j.docs[0]) || null;
        if (!d) return null;
        return { key: d.key, title: d.title, author: (d.author_name || []).slice(0, 2).join(', '),
          year: d.first_publish_year || '', url: 'https://openlibrary.org' + (d.key || '') };
      }).catch(() => null)
    ];
    const [gut, ol] = await Promise.all(tasks);
    return { gutenberg: gut, openLibrary: ol };
  },

  /* 从 Project Gutenberg 取回公版书正文并导入书架 */
  async importGutenberg(g, rec) {
    if (!g || !g.id) throw new Error('没有可导入的 Gutenberg 版本');
    let url = g.textUrl || ('https://www.gutenberg.org/cache/epub/' + g.id + '/pg' + g.id + '.txt');
    let r = await this._request(url, { method: 'GET' }, 60000);
    if (!r.ok) {
      url = 'https://www.gutenberg.org/files/' + g.id + '/' + g.id + '-0.txt';
      r = await this._request(url, { method: 'GET' }, 60000);
    }
    if (!r.ok) throw new Error('下载公版书失败（HTTP ' + r.status + '）');
    let text = await r.text();
    if (/^\s*<!doctype html|<html/i.test(text)) throw new Error('该版本返回的是网页而不是纯文本，请到 Gutenberg 页面手动下载 EPUB');
    const s = text.search(/\*\*\*\s*START OF (THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*/i);
    if (s >= 0) { const nl = text.indexOf('\n', s); text = nl >= 0 ? text.slice(nl + 1) : text; }
    const e = text.search(/\*\*\*\s*END OF (THE|THIS) PROJECT GUTENBERG EBOOK/i);
    if (e >= 0) text = text.slice(0, e);
    text = text.replace(/\r\n/g, '\n').trim();
    if (text.length < 200) throw new Error('公版书正文为空或过短');
    const blocks = [];
    for (const seg of text.split(/\n\s*\n/)) {
      const t = seg.replace(/\s+/g, ' ').trim();
      if (!t) continue;
      if (t.length < 100 && /^(chapter|book|part|prologue|epilogue|act|scene)\b/i.test(t)) blocks.push({ t: 'h', text: t });
      else blocks.push({ t: 'p', text: t });
    }
    const title = (rec && rec.title) || g.title || ('Gutenberg #' + g.id);
    const author = (rec && rec.author) || g.author || '';
    const words = (text.match(/[A-Za-z][A-Za-z'’\-]*/g) || []).length;
    const book = {
      id: 'bk_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      title, author, description: (rec && rec.reason) || ('Project Gutenberg #' + g.id + ' 公版书'),
      cover: this.coverDataUri(title, author), fmt: 'GUTENBERG', text, blocks,
      toc: IR.importers.buildToc(blocks), wordCount: words, addedAt: Date.now(), progress: 0,
      source: g.url || ('https://www.gutenberg.org/ebooks/' + g.id)
    };
    await IR.bookStore.put(book);
    return book;
  },

  /* ---------- AI 生成书 ---------- */
  _clamp(n, lo, hi) { n = Number(n); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo; },
  _difficultyText(d) {
    if (d === 'easy') return '偏易：可理解度 ≥98%，几乎不出现生词，适合泛读提速。';
    if (d === 'ideal') return '适中：i+1 黄金区间，可理解度 95%–98%，只引入少量可猜测的新词。';
    if (d === 'challenge') return '略有挑战：可理解度 90%–95%，允许出现一些需要结合上下文猜测的词。';
    return '自动匹配我的词库：i+1（可理解度约 95%–98%），以我认识的词和高频词为主，少量新词在故事里反复出现。';
  },
  async generateBook(spec, hooks) {
    hooks = hooks || {};
    spec = spec || {};
    const cfg = this.active();
    if (!cfg) throw new Error('还没有导入大模型：请到「设置 → 大模型」导入你的模型');
    const words = Math.round(this._clamp(spec.words, 600, 80000));
    let nCh = parseInt(spec.chapters, 10) || 0;
    if (!nCh) nCh = Math.round(words / 700);
    nCh = Math.round(this._clamp(nCh, 1, 24));
    const difficultyText = this._difficultyText(spec.difficulty || 'auto');
    const profile = this.vocabProfile(3200).text;
    const strategyText = this.strategyPrompt(cfg);
    const notify = (stage, cur, total, extra) => { try { hooks.onProgress && hooks.onProgress(Object.assign({ stage, current: cur, total, extra: extra || '' })); } catch (e) {} };
    const cancelled = () => !!(hooks.isCancelled && hooks.isCancelled());

    notify('outline', 0, nCh, '正在构思书名与全书大纲…');
    const outlineSystem = `你是擅长写扣人心弦英文小说的作者，同时深谙英语分级阅读（i+1）。你只输出合法 JSON，不要 markdown 代码块或解释。\n${strategyText}`;
    const outlineUser = `请为我策划一本原创英文小说（不是现有书的改写），只输出一个 JSON 对象：
- 类型：${spec.genre || '不限（请自行选择最有吸引力的类型）'}
- 题材 / 设定：${spec.theme || '不限'}
- 我的故事想法 / 大纲：${spec.outline || '无，请自由发挥，但要新颖、有张力'}
- 目标总词数：约 ${words} 个英文单词
- 章节数：${nCh}
- 难度要求：${difficultyText}
${profile}
${strategyText}
要求：
1. 故事必须非常抓人：开篇就有冲突或悬念，主角有明确目标，阻碍不断升级，每章结尾留下强力钩子。
2. 用自然、地道的现代英文写作，难度严格符合上面的要求（不要把中文写进正文）。
3. JSON 字段：{"title":"英文书名","author":"英文笔名（可留空）","description":"中文简介（30–60 字，勾人）","chapters":[{"title":"Chapter 1: ...","summary":"本章剧情梗概（中文，80–150 字，写清冲突与结尾钩子）","targetWords":${Math.round(words / nCh)}}]}
chapters 必须正好 ${nCh} 章，每章 targetWords 相加约等于 ${words}。`;
    const rawOutline = await this.chat([{ role: 'system', content: outlineSystem }, { role: 'user', content: outlineUser }], {
      config: cfg, temperature: 0.8, maxTokens: Math.min(4000, Math.max(1200, nCh * 180))
    });
    const outline = this._parseJson(rawOutline, false);
    if (!outline || !Array.isArray(outline.chapters) || !outline.chapters.length) throw new Error('AI 返回的大纲格式无法解析，请重试一次');
    let chapters = outline.chapters.filter(c => c && c.title).slice(0, nCh).map((c, i) => ({
      title: String(c.title || ('Chapter ' + (i + 1))).trim(),
      summary: String(c.summary || '').trim(),
      targetWords: Math.round(this._clamp(c.targetWords, 150, Math.max(300, words)))
    }));
    if (!chapters.length) throw new Error('AI 没有生成章节大纲');
    const title = String(spec.title || outline.title || 'Untitled Story').trim();
    const author = String(outline.author || 'AI 创作').trim();
    const description = String(outline.description || '').trim();

    notify('writing', 0, chapters.length, '大纲完成：《' + title + '》');
    const blocks = [];
    const allText = [];
    const summaries = chapters.map((c, i) => `Chapter ${i + 1}: ${c.title} — ${c.summary}`).join('\n');
    let prevTail = '';
    let actualWords = 0;

    for (let i = 0; i < chapters.length; i++) {
      if (cancelled()) throw new Error('已取消生成');
      const ch = chapters[i];
      const remainingWords = Math.max(150, words - actualWords);
      const remainingCh = chapters.length - i;
      const target = i === chapters.length - 1
        ? Math.max(150, Math.min(Math.round(ch.targetWords * 1.6), remainingWords))
        : Math.max(120, ch.targetWords || Math.round(words / chapters.length));
      const maxCharsIn = Math.max(2600, Math.min(22000, Math.floor((cfg.contextWindow || this.DEFAULT_CONTEXT) * 1.6)));
      const trim = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n) : s; };
      const u = `书名：${title}
简介：${description}
全书大纲：
${trim(summaries, Math.floor(maxCharsIn * 0.3))}

现在请写第 ${i + 1}/${chapters.length} 章：${ch.title}
本章梗概：${ch.summary}
目标篇幅：约 ${target} 个英文单词（±15%，不要明显短于目标）。
难度要求：${difficultyText}
${trim(profile, Math.floor(maxCharsIn * 0.22))}
${strategyText}
${prevTail ? '上一章结尾（必须自然承接）：\n' + trim(prevTail, Math.floor(maxCharsIn * 0.2)) : ''}

硬性要求：
1. 只输出本章英文正文。第一行写章节标题（例如 "Chapter ${i + 1}: ..."），空一行后开始正文；不要解释、不要 markdown 代码块、不要中文。
2. 英文难度符合上面的要求（${difficultyText}），多用高频词和已学词，新词少量且在语境中可猜。
3. 对话、动作、感官细节交替推进，节奏紧凑；本章结尾留下强钩子。`;

      notify('writing', i, chapters.length, `正在写第 ${i + 1}/${chapters.length} 章：${ch.title}`);
      const maxTokens = Math.min(8192, Math.max(512, Math.round(target * 1.7 + 350)));
      const raw = await this.chat([
        { role: 'system', content: `你是擅长写抓人英文小说的作者，严格按分级阅读难度写作。${strategyText}\n只输出本章英文正文，不要任何解释或 markdown。` },
        { role: 'user', content: u }
      ], { config: cfg, temperature: 0.88, maxTokens, timeoutMs: 300000 });
      let body = raw.replace(/^```(?:[a-z]+)?\s*/i, '').replace(/\s*```$/i, '').trim();
      /* 拆出章节标题（第一行），没有就用大纲标题 */
      let chTitle = ch.title;
      const lines = body.split(/\r?\n/);
      if (lines.length && /^#{0,3}\s*(chapter|prologue|epilogue|part)\b/i.test(lines[0].trim())) {
        chTitle = lines.shift().replace(/^#{0,3}\s*/, '').trim();
      }
      body = lines.join('\n').trim();
      /* 去掉模型偶尔多写的标题重复 */
      body = body.replace(/^#{0,3}\s*(chapter|prologue|epilogue)\s*\d*\s*[:：\-—][^\n]*\n+/i, '').trim();
      if (!body) throw new Error('第 ' + (i + 1) + ' 章没有生成正文，请重试');
      blocks.push({ t: 'h', text: chTitle });
      for (const seg of body.split(/\n\s*\n+/)) {
        let t = seg.replace(/[ \t]+/g, ' ').trim();
        if (!t) continue;
        /* 有些模型只用单换行分段：短行合并，长段保留 */
        if (!/\n/.test(seg) && t.length > 0) blocks.push({ t: 'p', text: t });
        else {
          for (const sub of t.split(/\n+/)) {
            const s = sub.trim(); if (s) blocks.push({ t: 'p', text: s });
          }
        }
      }
      const chWords = (body.match(/[A-Za-z][A-Za-z'’\-]*/g) || []).length;
      actualWords += chWords;
      allText.push(chTitle + '\n\n' + body);
      prevTail = body.slice(-2600);
      notify('writing', i + 1, chapters.length, `第 ${i + 1}/${chapters.length} 章完成（约 ${chWords} 词）`);
    }

    const text = allText.join('\n\n');
    const wordCount = (text.match(/[A-Za-z][A-Za-z'’\-]*/g) || []).length;
    const book = {
      id: 'bk_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      title, author, description: description || 'AI 根据你的想法与词汇水平生成',
      cover: this.coverDataUri(title, author), fmt: 'AI', text, blocks,
      toc: IR.importers.buildToc(blocks), wordCount, addedAt: Date.now(), progress: 0,
      aiMeta: {
        genre: spec.genre || '', theme: spec.theme || '', outline: spec.outline || '',
        requestedWords: words, difficulty: spec.difficulty || 'auto',
        model: cfg.model, modelName: cfg.name, strategy: cfg.strategy, strategies: (cfg.strategies || [cfg.strategy]).slice(), createdAt: Date.now()
      }
    };
    await IR.bookStore.put(book);
    notify('done', chapters.length, chapters.length, `《${title}》生成完成，共约 ${wordCount.toLocaleString()} 词`);
    return book;
  },

  /* 生成书 / 导入公版书的封面（SVG data URI，不需要联网） */
  coverDataUri(title, author) {
    const escXml = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const wrap = (s, n) => {
      const words = String(s || '').split(/\s+/); const lines = []; let cur = '';
      for (const w of words) {
        if (cur && (cur + ' ' + w).length > n) { lines.push(cur); cur = w; }
        else cur += (cur ? ' ' : '') + w;
      }
      if (cur) lines.push(cur);
      return lines.slice(0, 5);
    };
    const tl = wrap(title || 'Untitled', 16);
    const al = wrap(author || '', 24).slice(0, 2);
    const tspans = tl.map((l, i) => `<tspan x="180" dy="${i === 0 ? 0 : 34}">${escXml(l)}</tspan>`).join('');
    const atspans = al.map((l, i) => `<tspan x="180" dy="${i === 0 ? 0 : 20}">${escXml(l)}</tspan>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="520" viewBox="0 0 360 520">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2C2C2A"/><stop offset="1" stop-color="#4A3B22"/></linearGradient></defs>
<rect width="360" height="520" rx="14" fill="url(#g)"/>
<rect x="22" y="22" width="316" height="476" rx="8" fill="none" stroke="#FAC775" stroke-opacity=".45" stroke-width="1.5"/>
<path d="M56 112 Q108 96 160 114 L160 152 Q108 134 56 150 Z" fill="#FAC775" fill-opacity=".9"/>
<path d="M304 112 Q252 96 200 114 L200 152 Q252 134 304 150 Z" fill="#FAC775" fill-opacity=".9"/>
<line x1="180" y1="106" x2="180" y2="154" stroke="#2C2C2A" stroke-width="3"/>
<g fill="#F3F0E8" font-family="Georgia, 'Times New Roman', serif" font-size="27" font-weight="600" text-anchor="middle">
<text x="180" y="238">${tspans}</text></g>
<g fill="#FAC775" font-family="'Segoe UI', 'Microsoft YaHei', sans-serif" font-size="14" text-anchor="middle">
<text x="180" y="438">${atspans}</text></g>
</svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
};