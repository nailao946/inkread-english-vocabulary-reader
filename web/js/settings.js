/* 墨阶 InkLadder — 设置页：主题 / 标注颜色 / TTS / 翻译接口 / 数据 */
window.IR = window.IR || {};

IR.settingsPage = {
  mount(mountEl) {
    const s = IR.settings.data;
    const cs = s.colors || {};
    const px = s.api.proxy || {};
    const curCol = k => cs[k] || getComputedStyle(document.documentElement).getPropertyValue('--w-' + k).trim();

    /* 各引擎必填项判断（用于状态徽标） */
    const filled = {
      youdao: c => !!(c.secret && (c.key || c.apiKeys)),
      tencent: c => !!(c.secretId && c.secretKey),
      aliyun: c => !!c.apiKey,
      alimt: c => !!(c.accessKeyId && c.accessKeySecret),
      volcano: c => !!c.apiKey,
      volmt3: c => !!c.apiKey,
      volmt: c => !!(c.accessKeyId && c.accessKeySecret),
      deepl: c => !!c.apiKey,
      ms: c => !!c.apiKey,
      libre: c => !!(c.url || c.apiKey),
      mymemory: () => true, google: () => true, bing: () => true,
      proxy: c => !!(c.on && c.url)
    };
    /* 已配置数量（分组标题上显示） */
    const cnt = names => names.filter(n => filled[n] && filled[n](s.api[n] || {})).length;

    /* 生成一张可折叠接口卡片：fields = [标签, 字段名, 占位符?, 是否密码?]；link = [文案, 网址]；extra = 额外 HTML（如下拉）
       徽标三态：未配置（灰）/ 已配置+测试通过（绿 ✓）/ 已配置+测试未通过（红 ✗）/ 已配置未测试（灰）
       展开规则：已配置自动展开；但用户手动收起过（_collapsed）就不再自动展开 */
    const card = (name, title, fields, hint, link, extra) => {
      const cfg = s.api[name] || {};
      const ok = filled[name](cfg);
      const tested = cfg._testOk;                 /* undefined=未测试 true=通过 false=未通过 */
      const openAttr = (ok && !cfg._collapsed) ? ' open' : '';
      const badgeHtml = !ok
        ? `<span class="api-badge" data-badge="${name}">未配置</span>`
        : tested === true
          ? `<span class="api-badge ok" data-badge="${name}">已配置 ✓</span>`
          : tested === false
            ? `<span class="api-badge bad" data-badge="${name}">已配置 ✗</span>`
            : `<span class="api-badge" data-badge="${name}">已配置</span>`;
      const statusText = !ok ? '未配置'
        : tested === true ? '已配置 · 上次测试通过 ✓'
        : tested === false ? '已配置 · 上次测试未通过 ✗'
        : '已配置 · 未测试';
      const field = f => {
        const attrs = `data-api-in="${name}.${f[1]}" value="${IR.esc((s.api[name] && s.api[name][f[1]]) || '')}" placeholder="${IR.esc(f[2] || '')}"`;
        /* 密码框：加「显示/隐藏」切换按钮 */
        return f[3]
          ? `<div class="settings-row"><label>${f[0]}</label><div class="pw-box">` +
            `<input class="input" type="password" ${attrs}>` +
            `<button type="button" class="btn btn-sm pw-eye" data-pw-eye tabindex="-1" title="显示或隐藏密文">显示</button></div></div>`
          : `<div class="settings-row"><label>${f[0]}</label><input class="input" ${attrs}></div>`;
      };
      return `
        <details class="api-card" data-card="${name}"${openAttr}>
          <summary>
            <h4>${title}</h4>
            ${badgeHtml}
          </summary>
          <div class="api-card-body">
            <div class="api-lead">
              <span class="api-desc">${hint || ''}</span>
              ${link ? `<a class="api-get" href="${link[1]}" target="_blank" rel="noopener">${link[0]} ↗</a>` : ''}
            </div>
            ${(fields || []).map(field).join('')}
            ${extra || ''}
            <div class="api-card-foot">
              <button class="btn btn-sm btn-primary" data-api-save="${name}">保存</button>
              <button class="btn btn-sm" data-api-test="${name}">测试</button>
              <span class="api-status" data-api-status="${name}">${statusText}</span>
            </div>
          </div>
        </details>`;
    };

    /* ---------- 大模型（导入 / 列表 / 弹窗） ---------- */
    const aiCfg = (s.ai && Array.isArray(s.ai.models)) ? s.ai : (s.ai = { models: [], activeId: '' });
    const aiProviders = (IR.ai && IR.ai.PROVIDERS) || [
      { id: 'openai', name: 'OpenAI', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', contextWindow: 128000 },
      { id: 'custom', name: '自定义（OpenAI 兼容）', protocol: 'openai', baseUrl: '', contextWindow: 128000 }
    ];
    const aiProtocols = (IR.ai && IR.ai.PROTOCOLS) || [{ id: 'openai', name: 'OpenAI 兼容（/chat/completions）' }];
    const aiStrategies = (IR.ai && IR.ai.strategies) ? IR.ai.strategies() : [{ id: 'engaging', name: '强钩子 · 追读感（推荐）', desc: '', prompt: '' }];
    const aiProviderName = id => (aiProviders.find(p => p.id === id) || { name: id || '自定义' }).name;
    const aiStrategyName = id => {
      const list = (IR.ai && IR.ai.strategies) ? IR.ai.strategies() : aiStrategies;
      return (list.find(p => p.id === id) || list[0] || { name: id || '默认' }).name;
    };
    const aiStrategyNames = m => {
      const ids = Array.isArray(m.strategies) && m.strategies.length ? m.strategies : [m.strategy || 'engaging'];
      return ids.map(aiStrategyName).join(' + ');
    };
    const aiModelCard = (m, activeId) => {
      const active = m.id === activeId;
      return `
        <div class="llm-card${active ? ' active' : ''}" data-ai-card="${IR.esc(m.id)}">
          <div class="llm-card-head">
            <b>${IR.esc(m.name || m.model || '未命名模型')}</b>
            <span class="api-badge${active ? ' ok' : ''}">${active ? '当前使用' : '已导入'}</span>
          </div>
          <div class="llm-card-meta">${IR.esc(m.model || '（未填模型名）')} · ${IR.esc(aiProviderName(m.provider))} · ${IR.esc(m.protocol || 'openai')} · 上下文 ${Number(m.contextWindow || 0).toLocaleString()} tokens</div>
          <div class="llm-card-meta">创作策略：${IR.esc(aiStrategyNames(m))}</div>
          <div class="llm-card-foot">
            ${active ? '' : `<button class="btn btn-sm btn-primary" data-ai-set-active="${IR.esc(m.id)}">设为当前</button>`}
            <button class="btn btn-sm" data-ai-edit="${IR.esc(m.id)}">编辑</button>
            <button class="btn btn-sm btn-danger" data-ai-del="${IR.esc(m.id)}">删除</button>
          </div>
        </div>`;
    };
    const aiActiveId = () => {
      const c = (s.ai && Array.isArray(s.ai.models)) ? s.ai : { models: [], activeId: '' };
      return c.models.some(m => m.id === c.activeId) ? c.activeId : ((c.models[0] && c.models[0].id) || '');
    };
    const aiSelectHtml = () => {
      const list = (s.ai && s.ai.models) || [];
      const act = aiActiveId();
      if (!list.length) return '<option value="">（还没有导入模型）</option>';
      return list.map(m => `<option value="${IR.esc(m.id)}"${m.id === act ? ' selected' : ''}>${IR.esc(m.name || m.model)}（${IR.esc(m.model)}）</option>`).join('');
    };
    const aiListHtml = () => {
      const list = (s.ai && s.ai.models) || [];
      const act = aiActiveId();
      if (!list.length) {
        return '<div class="llm-empty">还没有导入大模型。点右上角「＋ 导入大模型」填写显示名称、服务商、Base URL、API Key，模型列表可一键获取；上下文窗口和创作策略已预设好，直接保存即可使用。</div>';
      }
      return list.map(m => aiModelCard(m, act)).join('');
    };

    const ghRepo = IR.GITHUB_REPO || 'https://github.com/nailao946/inkread-english-vocabulary-reader';

    mountEl.innerHTML = `
      <div class="settings-layout">
      <nav class="settings-tabs" data-tabs title="点击跳转到对应设置">
        <button data-tab="theme">主题</button>
        <button data-tab="colors">标注三色</button>
        <button data-tab="tts">发音</button>
        <button data-tab="keys">快捷键</button>
        <button data-tab="translate">翻译接口</button>
        <button data-tab="llm">大模型</button>
        <button data-tab="storage">存储与存档</button>
        <button data-tab="data">数据与配置</button>
        <button data-tab="github">GitHub · 关于</button>
      </nav>
      <div class="settings-body">
      <div class="panel settings-section" data-sec="theme">
        <h3>主题</h3>
        <div class="theme-cards" data-role="themes"></div>
        <p class="settings-note">5 套主题随时切换，所有界面（阅读器 / 词库 / 弹窗）同步生效。</p>
      </div>
      <div class="panel settings-section" data-sec="colors">
        <h3>单词标注三色</h3>
        <div class="settings-row"><label>生词（不会）</label><input type="color" class="input" data-color="unknown" value="${curCol('unknown')}"><span class="settings-note" style="margin:0">词库里没有的词</span></div>
        <div class="settings-row"><label>在学</label><input type="color" class="input" data-color="learning" value="${curCol('learning')}"><span class="settings-note" style="margin:0">标记为「在学」的词</span></div>
        <div class="settings-row"><label>已学</label><input type="color" class="input" data-color="known" value="${curCol('known')}"><span class="settings-note" style="margin:0">标记为「已学」的词</span></div>
        <div class="settings-row"><button class="btn btn-ghost" data-reset-colors>恢复主题默认色</button></div>
        <p class="settings-note">自定义颜色优先于主题默认色，对所有主题生效。</p>
      </div>
      <div class="panel settings-section" data-sec="tts">
        <h3>发音（本地 TTS）</h3>
        <div class="settings-row"><label>音色</label><select class="input tts-voice-select" data-tts-voice></select></div>
        <div class="settings-row"><label>语速</label><input type="range" class="tts-rate-range" min="0.5" max="1.5" step="0.05" value="${(s.tts && s.tts.rate) || 0.9}" data-tts-rate><span data-tts-rate-val>${(s.tts && s.tts.rate) || 0.9}x</span></div>
        <div class="settings-row"><label>点词自动发音</label><label class="switch"><input type="checkbox" data-tts-auto ${(s.tts && s.tts.autoSpeak !== false) ? 'checked' : ''}><span class="switch-track"></span></label></div>
        <div class="settings-row"><button class="btn" data-tts-test>试听：trepidation</button></div>
        <p class="settings-note">${IR.esc((IR.shell && IR.shell.ttsNote) || '调用 Windows 本地语音（微软 David / Zira 等）。列表为空时，先在系统「设置 → 时间和语言 → 语音」添加英语语音包。')}</p>
      </div>

      <div class="panel settings-section" data-sec="keys">
        <h3>快捷键</h3>
        <p class="settings-note">点击按键框后直接按下想用的新按键即可自动录入（例如把翻页改成 A / D）。翻页快捷键只在阅读界面生效；在输入框里打字不会误触发。</p>
        <div class="key-list">
          ${IR.KEY_ACTIONS.map(a => `<div class="key-row">
            <span class="key-name">${IR.esc(a.name)}</span>
            <button type="button" class="key-btn" data-key-bind="${a.id}" title="点击后按下新按键">${IR.esc(IR.keys.label(IR.keys.config()[a.id]))}</button>
            <span class="key-desc">${IR.esc(a.desc)}</span>
          </div>`).join('')}
          <div class="key-row key-fixed"><span class="key-name">关闭弹窗 / 目录 / 词典</span><kbd>Esc</kbd><span class="key-desc">固定</span></div>
          <div class="key-row key-fixed"><span class="key-name">找书搜索框提交</span><kbd>Enter</kbd><span class="key-desc">固定</span></div>
        </div>
        <div class="settings-row">
          <button class="btn btn-sm" data-keys-reset>恢复默认快捷键</button>
          <span class="settings-note" style="margin:0">默认：← 上一页 · → 下一页</span>
        </div>
      </div>

      <div class="panel settings-section" data-sec="translate">
        <h3>翻译接口</h3>

        <div class="api-toolbar">
          <div class="api-tool-row">
            <label>默认引擎</label>
            <select class="input api-engine-select" data-engine>
              <option value="auto" ${!s.api.engine || s.api.engine === 'auto' ? 'selected' : ''}>自动（已配置的优先 → 免费兜底）</option>
              <optgroup label="官方接口（需 Key）">
                <option value="youdao" ${s.api.engine === 'youdao' ? 'selected' : ''}>有道智云</option>
                <option value="tencent" ${s.api.engine === 'tencent' ? 'selected' : ''}>腾讯云 TMT</option>
                <option value="aliyun" ${s.api.engine === 'aliyun' ? 'selected' : ''}>阿里云百炼</option>
                <option value="alimt" ${s.api.engine === 'alimt' ? 'selected' : ''}>阿里云机器翻译</option>
                <option value="volcano" ${s.api.engine === 'volcano' ? 'selected' : ''}>火山方舟 · 豆包</option>
                <option value="volmt3" ${s.api.engine === 'volmt3' ? 'selected' : ''}>火山机器翻译（API Key）</option>
                <option value="volmt" ${s.api.engine === 'volmt' ? 'selected' : ''}>火山机器翻译 · 经典（AccessKey）</option>
                <option value="deepl" ${s.api.engine === 'deepl' ? 'selected' : ''}>DeepL</option>
                <option value="ms" ${s.api.engine === 'ms' ? 'selected' : ''}>微软翻译（Azure）</option>
              </optgroup>
              <optgroup label="开源 / 自建">
                <option value="libre" ${s.api.engine === 'libre' ? 'selected' : ''}>LibreTranslate</option>
              </optgroup>
              <optgroup label="免费内置（无需 Key）">
                <option value="mymemory" ${s.api.engine === 'mymemory' ? 'selected' : ''}>MyMemory（国内直连）</option>
                <option value="google" ${s.api.engine === 'google' ? 'selected' : ''}>谷歌翻译</option>
                <option value="bing" ${s.api.engine === 'bing' ? 'selected' : ''}>必应翻译</option>
              </optgroup>
            </select>
            <span class="settings-note" style="margin:0">划词 / 点词句子翻译用；单词释义优先走内置词典</span>
          </div>
          <div class="api-tool-row">
            <label>点词自动翻译</label>
            <label class="switch"><input type="checkbox" data-auto-trans ${(s.reader && s.reader.autoTranslate === false) ? '' : 'checked'}><span class="switch-track"></span></label>
            <span class="settings-note" style="margin:0">点单词弹窗后自动出译文，无需再点「翻译」</span>
          </div>
          <div class="api-status" data-localproxy>本地转发：检测中…</div>
          <details class="api-help" data-order-box>
            <summary>自动模式尝试顺序（点开调整；腾讯默认垫底）</summary>
            <div class="auto-order-list" data-order-list></div>
            <div class="api-card-foot" style="margin-top:.4rem">
              <button class="btn btn-sm" data-order-reset>恢复默认顺序</button>
              <span class="api-hint">只影响「自动」引擎：按此顺序试已配置的接口，都失败才用 MyMemory 兜底</span>
            </div>
          </details>
        </div>

        <div class="api-group">
          <div class="api-group-title">国内云厂商 · 官方接口<span class="api-group-count">已配置 ${cnt(['youdao', 'tencent', 'aliyun', 'alimt', 'volcano', 'volmt3', 'volmt', 'deepl', 'ms'])}/9</span></div>
          <div class="api-grid">
            ${card('youdao', '有道智云', [
              ['应用ID', 'key', '官网「应用ID」'],
              ['API Keys', 'apiKeys', '官网「查看」获取；选填，鉴权失败自动重试'],
              ['应用密钥', 'secret', '官网「应用密钥」', true]
            ], '官方三字段', ['有道智云控制台', 'https://ai.youdao.com/'])}
            ${card('tencent', '腾讯云 TMT', [
              ['SecretId', 'secretId', '访问管理 → API 密钥'],
              ['SecretKey', 'secretKey', '访问管理 → API 密钥', true],
              ['地域', 'region', '默认 ap-guangzhou']
            ], '无 API Key 方案，只能用密钥对', ['腾讯云 API 密钥', 'https://console.cloud.tencent.com/cam/capi'])}
            ${card('aliyun', '阿里云百炼（API Key）', [
              ['API Key', 'apiKey', 'bailian.console.aliyun.com → API-KEY（sk-…）', true],
              ['模型', 'model', '留空用 qwen-plus；可填 qwen-turbo 等']
            ], '只要一个 API Key（大模型翻译）', ['百炼 API-KEY 页面', 'https://bailian.console.aliyun.com/'])}
            ${card('alimt', '阿里云机器翻译', [
              ['AccessKeyId', 'accessKeyId', 'LTAI 开头；RAM 子账号建议只授权机器翻译', true],
              ['AccessKeySecret', 'accessKeySecret', '与 AccessKeyId 成对使用', true]
            ], '通用版全领域；专业版垂类更准（需分别开通）', ['机器翻译控制台', 'https://mt.console.aliyun.com/'], `
              <div class="settings-row"><label>版本</label>
                <select class="input api-mini-select" data-api-in="alimt.edition">
                  <option value="general" ${((s.api.alimt || {}).edition || 'general') === 'general' ? 'selected' : ''}>通用版（全领域）</option>
                  <option value="pro" ${(s.api.alimt || {}).edition === 'pro' ? 'selected' : ''}>专业版（垂类）</option>
                </select>
                <span class="settings-note" style="margin:0">专业版需另开通</span></div>
              <div class="settings-row"><label>场景（专业版）</label>
                <select class="input api-mini-select" data-api-in="alimt.scene">
                  <option value="social" ${((s.api.alimt || {}).scene || 'social') === 'social' ? 'selected' : ''}>社交（口语化，默认）</option>
                  <option value="description" ${(s.api.alimt || {}).scene === 'description' ? 'selected' : ''}>商品描述</option>
                  <option value="title" ${(s.api.alimt || {}).scene === 'title' ? 'selected' : ''}>商品标题</option>
                  <option value="communication" ${(s.api.alimt || {}).scene === 'communication' ? 'selected' : ''}>商品沟通</option>
                  <option value="medical" ${(s.api.alimt || {}).scene === 'medical' ? 'selected' : ''}>医疗</option>
                  <option value="finance" ${(s.api.alimt || {}).scene === 'finance' ? 'selected' : ''}>金融</option>
                </select></div>`)}
            ${card('volcano', '火山方舟 · 豆包（API Key）', [
              ['API Key', 'apiKey', '形如 ark-xxxx…；console.volcengine.com/ark → API Key 管理', true],
              ['模型', 'model', '留空用 doubao-seed-translation；也可填 ep-… 等其他已开通模型']
            ], '大模型翻译，只要一个 API Key', ['火山方舟 API Key', 'https://console.volcengine.com/ark'])}
            ${card('volmt3', '火山机器翻译（API Key）', [
              ['API Key', 'apiKey', '控制台 → 机器翻译 → API Key（UUID 形式）', true],
              ['资源 ID', 'resourceId', '默认 volc.speech.mt，一般不用改']
            ], '官方 v3 接口（openspeech），只要一个 API Key · 自动识别源语言', ['火山引擎控制台', 'https://console.volcengine.com/'])}
            ${card('volmt', '火山机器翻译 · 经典（AccessKey）', [
              ['AccessKey', 'accessKeyId', '控制台右上角头像 → 访问密钥；建议 IAM 子账号', true],
              ['SecretKey', 'accessKeySecret', '与 AccessKey 成对使用', true]
            ], '经典接口（非大模型），需先在控制台开通机器翻译服务', ['火山控制台', 'https://console.volcengine.com/'])}
            ${card('deepl', 'DeepL（API Free / Pro）', [
              ['API Key', 'apiKey', '免费版 Key 以 :fx 结尾；自动选 api-free / api', true]
            ], '只要一个 API Key', ['DeepL 账户 → API 密钥', 'https://www.deepl.com/your-account/keys'])}
            ${card('ms', '微软翻译（Azure）', [
              ['API Key', 'apiKey', 'Azure 翻译资源 → 密钥和终结点 → KEY 1', true],
              ['区域', 'region', '多服务/区域资源必填，如 eastasia；全局资源可空']
            ], '只要一个 API Key（+区域）', ['Azure 翻译服务', 'https://portal.azure.com/'])}
          </div>
        </div>

        <div class="api-group">
          <div class="api-group-title">开源 / 自建</div>
          <div class="api-grid">
            ${card('libre', 'LibreTranslate', [
              ['服务地址', 'url', '留空用 libretranslate.com；自建可填 http://localhost:5000'],
              ['API Key', 'apiKey', '自建实例通常留空；公开实例多数需要', true]
            ], '可自建、可离线部署', ['LibreTranslate 官网', 'https://libretranslate.com/'])}
          </div>
        </div>

        <div class="api-group">
          <div class="api-group-title">免费内置 · 无需 Key</div>
          <div class="api-grid">
            <details class="api-card" data-card="free">
              <summary><h4>免费引擎</h4><span class="api-badge ok">内置可用</span></summary>
              <div class="api-card-body">
                <div class="api-card-foot">
                  <button class="btn btn-sm" data-api-test="mymemory">测试 MyMemory</button>
                  <button class="btn btn-sm" data-api-test="google">测试谷歌</button>
                  <button class="btn btn-sm" data-api-test="bing">测试必应</button>
                </div>
                <div class="api-status" data-api-status="mymemory">MyMemory · 国内直连，开箱即用</div>
                <div class="api-status" data-api-status="google">谷歌 · 大陆网络通常不通，需代理</div>
                <div class="api-status" data-api-status="bing">必应 · 令牌接口有地区限制，需海外网络</div>
              </div>
            </details>
          </div>
        </div>

        <div class="api-group">
          <div class="api-group-title">网络</div>
          <div class="api-grid">
            <details class="api-card" data-card="proxy"${px.on && px.url ? ' open' : ''}>
              <summary>
                <h4>代理访问（谷歌 / 必应等）</h4>
                <span class="api-badge${px.on && px.url ? ' ok' : ''}" data-badge="proxy">${px.on && px.url ? '已启用' : '未启用'}</span>
              </summary>
              <div class="api-card-body">
                <div class="settings-row"><label>启用代理</label><label class="switch"><input type="checkbox" data-proxy-on ${px.on ? 'checked' : ''}><span class="switch-track"></span></label></div>
                <div class="settings-row"><label>代理地址</label><input class="input" data-proxy-url value="${IR.esc(px.url)}" placeholder="http://127.0.0.1:7890"></div>
                <div class="api-card-foot">
                  <button class="btn btn-sm btn-primary" data-proxy-save>保存</button>
                  <button class="btn btn-sm" data-proxy-test>测试谷歌</button>
                </div>
                <div class="api-status" data-proxy-status>${px.on && px.url ? '已启用 · ' + IR.esc(px.url) : '未启用'}</div>
              </div>
            </details>
          </div>
        </div>

        <details class="api-help">
          <summary>怎么申请 Key / 哪些是必填（点开看）</summary>
          <div class="api-help-body">
            <p><b>有道智云</b>：<a href="https://ai.youdao.com/" target="_blank" rel="noopener">ai.youdao.com</a> → 应用总览 → 查看应用，取「应用ID + API Keys + 应用密钥」，三行都填上最稳（签名用应用ID，鉴权失败会自动换 API Keys 重试）。</p>
            <p><b>腾讯云</b>：<a href="https://console.cloud.tencent.com/cam/capi" target="_blank" rel="noopener">访问管理 → API 密钥</a> 取 SecretId / SecretKey；地域默认 ap-guangzhou。腾讯云没有纯 API Key 方案，只能用密钥对。</p>
            <p><b>阿里云百炼</b>：<a href="https://bailian.console.aliyun.com/" target="_blank" rel="noopener">百炼控制台 → API-KEY</a>，<b>只要一个 API Key</b>（形如 sk-…），不需要 AccessKey；模型留空用 qwen-plus。</p>
            <p><b>阿里云机器翻译</b>：<a href="https://mt.console.aliyun.com/" target="_blank" rel="noopener">机器翻译控制台</a> 先开通通用版服务，再用 AccessKeyId / AccessKeySecret 对（经典机翻，非大模型）。</p>
            <p><b>火山方舟（豆包大模型）</b>：<a href="https://console.volcengine.com/ark" target="_blank" rel="noopener">方舟控制台 → API Key</a>，<b>只要一个 API Key</b>；模型填你已开通的模型名或接入点 ID（ep-…），留空用内置默认。</p>
            <p><b>火山机器翻译（API Key）</b>：<a href="https://console.volcengine.com/" target="_blank" rel="noopener">火山引擎控制台</a> → 机器翻译 → 复制 API Key（UUID 形式），<b>只要这一个</b>；
            接口为官方 v3（openspeech），源语言自动识别，推荐优先使用。</p>
            <p><b>火山机器翻译 · 经典（AccessKey）</b>：同一控制台开通机器翻译服务后，用 AccessKey / SecretKey 对走经典接口（非大模型）；
            与上面的 API Key 版是<b>两个独立产品</b>，开通其一即可。</p>
            <p><b>DeepL</b>：<a href="https://www.deepl.com/your-account/keys" target="_blank" rel="noopener">DeepL 账户 → API 密钥</a>，<b>只要一个 API Key</b>；免费版 Key 以 <code>:fx</code> 结尾，程序会自动选 api-free / api 端点。</p>
            <p><b>微软翻译（Azure）</b>：<a href="https://portal.azure.com/" target="_blank" rel="noopener">Azure 门户</a> 创建「翻译服务」资源 → 密钥和终结点 → KEY 1；<b>多服务/区域资源必须填区域</b>（如 eastasia），全局资源可留空。</p>
            <p><b>LibreTranslate</b>：<a href="https://libretranslate.com/" target="_blank" rel="noopener">官方实例</a> 或你自建的实例（Docker 一条命令即可）；自建通常不需要 Key。
            自建实例可留空 API Key，自建域名直接填写即可（本地转发不限制域名）。</p>
            <p class="settings-note"><b>代理怎么接（桌面版生效）</b>：Clash 默认混合端口 <code>7890</code> → <code>http://127.0.0.1:7890</code>；
            v2rayN 默认 HTTP <code>10809</code> / SOCKS <code>10808</code> → <code>http://127.0.0.1:10809</code> 或 <code>socks5://127.0.0.1:10808</code>（也支持 <code>socks5://</code>）。
            订阅链接只能导入到 Clash / v2rayN 客户端里（软件「订阅」→ 粘贴订阅 URL → 更新），程序不直连订阅。
            网页版不走这个设置，直接在加速软件里开「系统代理」或 TUN 模式即可。</p>
            <p class="settings-note">浏览器直连官方接口会被 CORS 拦截：<b>桌面版自带转发</b>；<b>网页版</b>请用
            <code>web/start-server.bat</code>（或 <code>python web/tools/serve.py</code>）启动，即可正常使用官方接口。
            Key 只保存在本机，不联网、不上传。</p>
          </div>
        </details>
      </div>

      <div class="panel settings-section" data-sec="llm">
        <h3>大模型</h3>
        <p class="settings-note">导入你自己的大模型：阅读器段落末尾的「AI」翻译、「找书 → AI 找书」和「AI 生成书」都会调用这里选中的模型。API Key 只保存在本机。</p>
        <div class="llm-toolbar">
          <div class="settings-row">
            <label>当前使用模型</label>
            <select class="input ai-active-select" data-ai-active>${aiSelectHtml()}</select>
            <button class="btn btn-primary" data-ai-add>＋ 导入大模型</button>
          </div>
        </div>
        <div class="llm-list" data-ai-list>${aiListHtml()}</div>
        <p class="settings-note">内置服务商：OpenAI / DeepSeek / 阿里云百炼 / 火山方舟 / Kimi / 智谱 GLM / 硅基流动 / OpenRouter / Anthropic Claude / Google Gemini / Ollama / LM Studio / 自定义。
        调用协议、上下文窗口、创作策略都已预设；「模型」输入框右侧的 ⟳ 可自动获取模型列表。</p>
      </div>

      <div class="panel settings-section" data-sec="storage">
        <h3>存储与存档</h3>
        <div class="settings-row">
          <label>存档目录</label>
          <input class="input store-dir-input" data-store-dir value="${IR.esc(s.storageDir || '')}" placeholder="${IR.esc((IR.shell && IR.shell.storePlaceholder) || '留空 = 默认（我的文档\\InkLadder）')}">
          <button class="btn btn-sm btn-primary" data-store-save>保存路径</button>
          <button class="btn btn-sm" data-store-open>打开文件夹</button>
        </div>
        <div class="api-status" data-store-status>存档：检测中…</div>
        <div class="settings-row">
          <button class="btn" data-store-now>立即存档（全部）</button>
          <button class="btn" data-store-merge>并入磁盘词库</button>
          <button class="btn" data-store-restore>从存档恢复</button>
          <button class="btn btn-ghost" data-store-reveal>查看存档说明</button>
        </div>
        <p class="settings-note">生词 / 书籍 / 设置自动写入存档目录，重开自动还原。
        <b>「并入磁盘词库」</b>会把磁盘上较新的词并进来、把本机较新的词写回磁盘——浏览器扩展里标的词，在这里点一下就能拿到（反之亦然）。</p>
      </div>
      <div class="panel settings-section" data-sec="data">
        <h3>数据与配置</h3>
        <div class="settings-row">
          <button class="btn btn-primary" data-act="export-config">导出配置（含 API Key）</button>
          <button class="btn" data-act="import-config">导入配置</button>
          <input type="file" accept=".json" data-cfg-file hidden>
        </div>
        <p class="settings-note">换设备只导这一个文件，导入即用（含接口 Key 与全部设置）。</p>
        <div class="settings-row">
          <button class="btn" data-act="export">导出全量备份（词库+设置）</button>
          <button class="btn" data-act="import-bk">恢复全量备份</button>
          <input type="file" accept=".json" data-bk-file hidden>
        </div>
        <p class="settings-note">全量备份额外含生词库；恢复后自动刷新。默认只存本机，开启上方「云同步」后才会上传到你的个人网盘（WebDAV）。</p>
      </div>
      <div class="panel settings-section gh-section" data-sec="github">
        <h3>GitHub · 关于</h3>
        <div class="gh-card">
          <div class="gh-main">
            <div class="gh-title">
              <span class="gh-mark">墨</span>
              <div>
                <b>墨阶 InkLadder</b>
                <div class="gh-sub">本地优先的英语精读与生词量分析工具</div>
              </div>
            </div>
            <div class="gh-ver-row">
              <span class="gh-ver">当前版本 <b data-gh-ver>v${IR.esc(IR.APP_VERSION || '0.5.0')}</b></span>
              <button type="button" class="btn btn-sm" data-gh-check>检测更新</button>
              <span class="gh-status" data-gh-status></span>
            </div>
          </div>
          <div class="gh-actions">
            <a class="btn btn-primary gh-star" href="${IR.esc(IR.GITHUB_REPO || '')}" target="_blank" rel="noopener" title="在 GitHub 打开仓库，点 Star 支持作者">★ 支持作者 · 点个小星星</a>
            <a class="btn" href="${IR.esc(IR.GITHUB_REPO || '')}" target="_blank" rel="noopener">跳转到 GitHub 仓库 ↗</a>
            <a class="btn btn-ghost" href="${IR.esc((IR.GITHUB_REPO || '') + '/releases')}" target="_blank" rel="noopener">Release 版本记录 ↗</a>
          </div>
        </div>
        <div class="gh-support">
          <div class="gh-support-block">
            <span class="gh-support-label">问题反馈</span>
            <div class="gh-actions">
              <a class="btn btn-sm gh-issue-bug" data-gh-issue="bug" href="${IR.esc(ghRepo + '/issues/new?template=bug_report.yml')}" target="_blank" rel="noopener" title="打开 GitHub 的中文 Bug 反馈模板">🐞 提交 Bug</a>
              <a class="btn btn-sm gh-issue-feature" data-gh-issue="feature" href="${IR.esc(ghRepo + '/issues/new?template=feature_request.yml')}" target="_blank" rel="noopener" title="打开 GitHub 的中文建议模板">💡 提交建议</a>
            </div>
            <span class="gh-support-hint">模板已写好中文引导，按提示填写即可</span>
          </div>
          <div class="gh-support-block">
            <span class="gh-support-label">QQ 交流群</span>
            <div class="gh-actions">
              <code class="gh-qq" data-gh-qq>1125450213</code>
              <button type="button" class="btn btn-sm" data-gh-copy-qq>复制群号</button>
            </div>
            <span class="gh-support-hint">使用交流、问题反馈都欢迎</span>
          </div>
        </div>
        <p class="settings-note">点「检测更新」会读取 GitHub 最新的 Release 版本号并与当前版本对比；点小星星会打开 GitHub 仓库页面，登录后点 Star 即可支持作者。遇到 Bug 或有好想法，点「提交 Bug / 提交建议」会直接打开 GitHub 的中文模板；也可以加入 QQ 群 1125450213 交流。</p>
      </div>
      </div><!-- /settings-body -->
      </div><!-- /settings-layout -->`;

    /* ---------- 主题卡片 ---------- */
    const themesEl = IR.$('[data-role="themes"]', mountEl);
    const renderThemes = () => {
      themesEl.innerHTML = '';
      for (const t of IR.THEMES) {
        const el = IR.el('button', { class: 'theme-card' + (IR.settings.data.theme === t.id ? ' selected' : ''), 'data-theme-id': t.id });
        el.innerHTML = `
          <div class="theme-card-name">${t.id === '0' ? t.name + ' · 默认' : t.name}</div>
          <div class="theme-stripe">
            <i style="background:${t.swatch.bg}"></i><i style="background:${t.swatch.panel}"></i>
            <i style="background:${t.swatch.unknown}"></i><i style="background:${t.swatch.learning}"></i>
            <i style="background:${t.swatch.known}"></i><i style="background:${t.swatch.accent}"></i>
          </div>
          <div class="theme-card-desc">${t.desc}</div>`;
        el.addEventListener('click', () => { IR.applyTheme(t.id); renderThemes(); });
        themesEl.appendChild(el);
      }
    };
    renderThemes();

    /* ---------- 三色自定义 ---------- */
    IR.$$('[data-color]', mountEl).forEach(inp => inp.addEventListener('input', () => {
      const k = inp.dataset.color;
      s.colors = s.colors || {};
      s.colors[k] = inp.value;
      IR.settings.save();
      IR.applyTheme(s.theme);
    }));
    IR.$('[data-reset-colors]', mountEl).addEventListener('click', () => {
      s.colors = null;
      IR.settings.save();
      IR.applyTheme(s.theme);
      this.mount(mountEl);
      IR.toast('已恢复主题默认色', 'ok');
    });

    /* ---------- TTS ---------- */
    const voiceSel = IR.$('[data-tts-voice]', mountEl);
    const renderVoices = () => {
      const cur = (s.tts && s.tts.voiceURI) || '';
      const list = IR.tts.voices.length ? IR.tts.voices : [{ voiceURI: '', name: '（未检测到英语音色）', lang: '' }];
      voiceSel.innerHTML = list.map(v =>
        `<option value="${IR.esc(v.voiceURI)}" ${v.voiceURI === cur ? 'selected' : ''}>${IR.esc(v.name)}（${IR.esc(v.lang)}）</option>`).join('');
    };
    renderVoices();
    document.addEventListener('ir:voices', renderVoices);
    voiceSel.addEventListener('change', () => { s.tts = s.tts || {}; s.tts.voiceURI = voiceSel.value; IR.settings.save(); });
    const rate = IR.$('[data-tts-rate]', mountEl);
    rate.addEventListener('input', () => {
      s.tts = s.tts || {}; s.tts.rate = +rate.value;
      IR.$('[data-tts-rate-val]', mountEl).textContent = rate.value + 'x';
      IR.settings.save();
    });
    IR.$('[data-tts-test]', mountEl).addEventListener('click', () => IR.tts.speak('trepidation'));
    IR.$('[data-tts-auto]', mountEl).addEventListener('change', e => {
      s.tts = s.tts || {};
      s.tts.autoSpeak = e.target.checked;
      IR.settings.save();
    });

    /* ---------- 快捷键：点击按键框 → 按下新键自动录入（与另一个动作重复时自动互换） ---------- */
    const keyBtns = IR.$$('[data-key-bind]', mountEl);
    const refreshKeyBtns = () => {
      const cfg = IR.keys.config();
      keyBtns.forEach(b => {
        b.classList.remove('capturing');
        b.textContent = IR.keys.label(cfg[b.dataset.keyBind]);
      });
    };
    keyBtns.forEach(btn => {
      const actId = btn.dataset.keyBind;
      const onBlur = () => finishCapture();
      const finishCapture = () => {
        if (!btn.classList.contains('capturing')) return;
        document.removeEventListener('keydown', onKey, true);
        btn.removeEventListener('blur', onBlur);
        refreshKeyBtns();
      };
      const onKey = e => {
        if (e.repeat) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') { finishCapture(); return; }
        if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;      /* 只按修饰键不算 */
        const k = IR.keys.normalize(e.key);
        if (!k) return;
        if (!s.reader) s.reader = {};
        if (!s.reader.keys) s.reader.keys = IR.keys.defaults();
        const cfg = IR.keys.config();
        const action = IR.KEY_ACTIONS.find(a => a.id === actId);
        const other = IR.KEY_ACTIONS.find(a => a.id !== actId && cfg[a.id] === k);
        if (other) s.reader.keys[other.id] = cfg[actId];                        /* 冲突则交换，避免两动作同键 */
        s.reader.keys[actId] = k;
        IR.settings.save();
        finishCapture();
        if (other) IR.toast(`${action.name} 改为 ${IR.keys.label(k)}；${other.name} 已互换为 ${IR.keys.label(s.reader.keys[other.id])}`, 'ok');
        else IR.toast(`${action.name} 已绑定为 ${IR.keys.label(k)}`, 'ok');
      };
      btn.addEventListener('click', () => {
        if (btn.classList.contains('capturing')) return;
        refreshKeyBtns();
        btn.classList.add('capturing');
        btn.textContent = '请按下新按键…（Esc 取消）';
        document.addEventListener('keydown', onKey, true);
        btn.addEventListener('blur', onBlur);
      });
    });
    const keysReset = IR.$('[data-keys-reset]', mountEl);
    if (keysReset) keysReset.addEventListener('click', () => {
      if (!s.reader) s.reader = {};
      s.reader.keys = IR.keys.defaults();
      IR.settings.save();
      refreshKeyBtns();
      IR.toast('已恢复默认快捷键：← 上一页 · → 下一页', 'ok');
    });

    /* ---------- 翻译接口：保存 / 测试（所有引擎通用） ---------- */
    const title = name => {
      const h = IR.$(`[data-card="${name}"] h4`, mountEl);
      return h ? h.textContent : name;
    };
    const setStatus = (name, cls, text) => {
      const el = IR.$(`[data-api-status="${name}"]`, mountEl);
      if (!el) return;
      el.className = 'api-status' + (cls ? ' ' + cls : '');
      el.textContent = text;
    };
    const setBadge = (name, ok) => {
      const el = IR.$(`[data-badge="${name}"]`, mountEl);
      if (!el) return;
      const tested = s.api[name] ? s.api[name]._testOk : undefined;
      if (!ok) { el.className = 'api-badge'; el.textContent = '未配置'; return; }
      if (tested === true) { el.className = 'api-badge ok'; el.textContent = '已配置 ✓'; }
      else if (tested === false) { el.className = 'api-badge bad'; el.textContent = '已配置 ✗'; }
      else { el.className = 'api-badge'; el.textContent = '已配置'; }
    };
    const collect = name => {
      const c = IR.$(`[data-card="${name}"]`, mountEl);
      const vals = {};
      if (c) IR.$$('[data-api-in]', c).forEach(inp => { vals[inp.dataset.apiIn.split('.')[1]] = inp.value.trim(); });
      return vals;
    };

    IR.$$('[data-api-save]', mountEl).forEach(btn => btn.addEventListener('click', () => {
      const name = btn.dataset.apiSave;
      if (!s.api[name]) s.api[name] = {};
      Object.assign(s.api[name], collect(name));
      /* 配置改了，上次的测试结果不再可信 */
      if ('_testOk' in s.api[name]) delete s.api[name]._testOk;
      IR.settings.save();
      const ok = filled[name](s.api[name]);
      setBadge(name, ok);
      setStatus(name, ok ? 'ok' : '', ok ? '已保存 ✓（可点「测试」验证连通）' : '已保存（必填项不完整）');
      IR.toast(title(name) + ' 配置已保存', 'ok');
    }));

    IR.$$('[data-api-test]', mountEl).forEach(btn => btn.addEventListener('click', async () => {
      const name = btn.dataset.apiTest;
      const cfg = s.api[name];
      if (cfg && typeof cfg === 'object') Object.assign(cfg, collect(name));   /* 免费引擎无配置字段 */
      if ('_testOk' in (cfg || {})) delete cfg._testOk;                        /* 重测前先清旧结果 */
      IR.settings.save();
      if (filled[name] && cfg) setBadge(name, filled[name](cfg));
      setStatus(name, '', '测试中…');
      try {
        const r = await IR.translate[name]('hello');
        if (cfg && typeof cfg === 'object') { cfg._testOk = true; IR.settings.save(); }
        setBadge(name, true);
        setStatus(name, 'ok', '连接成功 ✓ hello → ' + r.text);
      } catch (err) {
        if (cfg && typeof cfg === 'object') { cfg._testOk = false; IR.settings.save(); }
        setBadge(name, cfg && filled[name] ? filled[name](cfg) : false);
        setStatus(name, 'err', '失败：' + err.message);
      }
    }));

    /* 密码框「显示/隐藏」切换 */
    IR.$$('[data-pw-eye]', mountEl).forEach(btn => btn.addEventListener('click', () => {
      const inp = btn.parentElement && btn.parentElement.querySelector('input');
      if (!inp) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.textContent = show ? '隐藏' : '显示';
    }));

    /* 手动收起过的卡片不再自动展开（每次切换都记住状态） */
    IR.$$('.api-card[data-card]', mountEl).forEach(d => d.addEventListener('toggle', () => {
      const name = d.dataset.card;
      if (!name || !s.api[name]) return;          /* 免费引擎卡（free）不追踪 */
      s.api[name]._collapsed = !d.open;
      IR.settings.save();
    }));

    /* ---------- 自动模式尝试顺序（可自定义，腾讯默认垫底） ---------- */
    const AUTO_LABELS = {
      youdao: '有道智云', tencent: '腾讯云 TMT', aliyun: '阿里云百炼', alimt: '阿里云机器翻译',
      volcano: '火山方舟 · 豆包', volmt3: '火山机器翻译（API Key）', volmt: '火山机器翻译 · 经典',
      deepl: 'DeepL', ms: '微软翻译', libre: 'LibreTranslate'
    };
    const AUTO_DEFAULT = (IR.translate.AUTO_ENGINES || []).slice();
    const getOrder = () => {
      let o = Array.isArray(s.api.autoOrder) && s.api.autoOrder.length
        ? s.api.autoOrder.filter(n => AUTO_DEFAULT.indexOf(n) >= 0) : [];
      for (const k of AUTO_DEFAULT) if (o.indexOf(k) < 0) o.push(k);   /* 漏掉的引擎补到最后 */
      return o;
    };
    const renderOrder = () => {
      const list = IR.$('[data-order-list]', mountEl);
      if (!list) return;
      const order = getOrder();
      list.innerHTML = order.map((n, i) => `
        <div class="order-row">
          <span class="order-idx">${i + 1}</span>
          <span class="order-name">${AUTO_LABELS[n] || n}</span>
          <span class="order-mark">${filled[n] && filled[n](s.api[n] || {}) ? '已配置' : '未配置'}</span>
          <button type="button" class="btn btn-sm" data-order-up="${i}"${i === 0 ? ' disabled' : ''}>上移</button>
          <button type="button" class="btn btn-sm" data-order-down="${i}"${i === order.length - 1 ? ' disabled' : ''}>下移</button>
        </div>`).join('');
    };
    renderOrder();
    const orderBox = IR.$('[data-order-box]', mountEl);
    if (orderBox) {
      orderBox.addEventListener('click', e => {
        const up = e.target.closest('[data-order-up]');
        const down = e.target.closest('[data-order-down]');
        const reset = e.target.closest('[data-order-reset]');
        const order = getOrder();
        if (up) {
          const i = +up.dataset.orderUp;
          [order[i - 1], order[i]] = [order[i], order[i - 1]];
        } else if (down) {
          const i = +down.dataset.orderDown;
          [order[i], order[i + 1]] = [order[i + 1], order[i]];
        } else if (reset) {
          order.length = 0;
          order.push(...AUTO_DEFAULT);
        } else return;
        s.api.autoOrder = order;
        IR.settings.save();
        renderOrder();
      });
    }

    /* 本地转发状态：桌面版自带；网页版需用 start-server.bat / tools/serve.py 启动 */
    const lpEl = IR.$('[data-localproxy]', mountEl);
    if (lpEl && IR.translate.localProxyAvailable) {
      IR.translate.localProxyAvailable().then(ok => {
        lpEl.className = 'api-status ' + (ok ? 'ok' : '');
        lpEl.textContent = ok
          ? '本地转发：可用 ✓ 官方接口（有道/腾讯/阿里/火山/DeepL/微软/Libre）可直接使用'
          : '本地转发：不可用 —— 网页版请双击 web/start-server.bat 启动（桌面版自带转发，无需设置）';
      });
    }

    /* 点词自动翻译开关 */
    IR.$('[data-auto-trans]', mountEl).addEventListener('change', e => {
      s.reader = s.reader || {};
      s.reader.autoTranslate = e.target.checked;
      IR.settings.save();
      IR.toast(e.target.checked ? '点词将自动翻译' : '已关闭点词自动翻译', 'ok');
    });

    /* 代理访问（桌面版生效；网页版走系统代理） */
    const proxyStatusEl = () => IR.$('[data-proxy-status]', mountEl);
    IR.$('[data-proxy-save]', mountEl).addEventListener('click', () => {
      s.api.proxy = {
        on: IR.$('[data-proxy-on]', mountEl).checked,
        url: IR.$('[data-proxy-url]', mountEl).value.trim()
      };
      IR.settings.save();
      const ok = filled.proxy(s.api.proxy);
      setBadge('proxy', ok);
      const el = proxyStatusEl();
      el.className = 'api-status';
      el.textContent = ok ? '已保存 ✓ · ' + s.api.proxy.url : '已保存（未启用）';
      IR.toast('代理设置已保存', 'ok');
    });
    IR.$('[data-proxy-test]', mountEl).addEventListener('click', async () => {
      const el = proxyStatusEl();
      const isDesktop = !!(window.chrome && window.chrome.webview) || !!(IR.shell && IR.shell.isNative);
      el.className = 'api-status';
      el.textContent = '测试中…';
      try {
        const r = await IR.translate.google('hello');
        el.className = 'api-status ok';
        el.textContent = '连接成功 ✓ hello → ' + r.text;
      } catch (err) {
        el.className = 'api-status err';
        el.textContent = '失败：' + err.message +
          (isDesktop ? '（检查代理是否已启动、端口是否填对，改完记得先点「保存」）'
                     : '（网页版请开启加速软件的「系统代理」或 TUN 模式）');
      }
    });

    IR.$('[data-engine]', mountEl).addEventListener('change', e => {
      s.api.engine = e.target.value;
      IR.settings.save();
    });

    /* ---------- 大模型：导入 / 编辑弹窗 / 当前模型切换 ---------- */
    const aiSelEl = IR.$('[data-ai-active]', mountEl);
    const aiListEl = IR.$('[data-ai-list]', mountEl);
    const syncAiUI = () => {
      if (aiSelEl) aiSelEl.innerHTML = aiSelectHtml();
      if (aiListEl) aiListEl.innerHTML = aiListHtml();
    };
    const openAiDialog = existing => {
      const m = existing || {
        name: '', provider: aiProviders[0].id, protocol: aiProviders[0].protocol || 'openai',
        baseUrl: aiProviders[0].baseUrl || '', apiKey: '', model: '',
        contextWindow: aiProviders[0].contextWindow || 128000, strategy: 'engaging', strategies: ['engaging']
      };
      const provOpts = aiProviders.map(p => `<option value="${p.id}"${p.id === m.provider ? ' selected' : ''}>${IR.esc(p.name)}</option>`).join('');
      const protoOpts = aiProtocols.map(p => `<option value="${p.id}"${p.id === m.protocol ? ' selected' : ''}>${IR.esc(p.name)}</option>`).join('');
      const ctxPresets = (IR.ai && IR.ai.CONTEXT_PRESETS) || [8192, 16384, 32768, 65536, 128000, 200000, 1000000];
      const ctxOpts = ctxPresets.map(n => `<option value="${n}">${n >= 1000000 ? (n / 1000000) + 'M' : (n / 1024) + 'K'}</option>`).join('');
      const initProv = aiProviders.find(p => p.id === m.provider) || aiProviders[0];
      IR.modal.open(`
        <div class="llm-dialog">
          <h3 style="margin-top:0">${existing ? '编辑大模型' : '导入大模型'}</h3>
          <p class="settings-note" style="margin-top:.2rem">服务商、调用协议、上下文窗口和创作策略都已内置预设；创作策略可单选或多选，也可点开查看、编辑或新建；填好显示名称、Base URL、API Key 与模型名即可。模型名右侧的 ⟳ 可自动获取模型列表。</p>
          <div class="bd-row"><span>显示名称</span><input class="input" data-ai-f="name" value="${IR.esc(m.name || '')}" placeholder="例如：DeepSeek 主力模型" style="flex:1"></div>
          <div class="bd-row"><span>服务商</span><select class="input" data-ai-f="provider" style="flex:1">${provOpts}</select></div>
          <div class="settings-note" data-ai-prov-hint style="margin:-.1rem 0 .45rem 5.3rem">${IR.esc(initProv.hint || '')}</div>
          <div class="bd-row"><span>调用协议</span><select class="input" data-ai-f="protocol" style="flex:1">${protoOpts}</select></div>
          <div class="bd-row"><span>Base URL</span><input class="input" data-ai-f="baseUrl" value="${IR.esc(m.baseUrl || '')}" placeholder="https://api.openai.com/v1" style="flex:1"></div>
          <div class="bd-row"><span>API Key</span><div class="pw-box"><input class="input" type="password" data-ai-f="apiKey" value="${IR.esc(m.apiKey || '')}" placeholder="sk-…"><button type="button" class="btn btn-sm pw-eye" data-ai-eye>显示</button></div></div>
          <div class="bd-row" style="align-items:flex-start"><span style="padding-top:.4rem">模型</span>
            <div class="model-field">
              <div class="model-box">
                <input class="input" data-ai-f="model" list="aiModelList" value="${IR.esc(m.model || '')}" placeholder="点右侧 ⟳ 获取，或手动填写模型名">
                <button type="button" class="btn model-refresh" data-ai-refresh title="获取模型列表" aria-label="获取模型列表">⟳</button>
              </div>
              <datalist id="aiModelList"></datalist>
              <select class="input select-sm model-pick" data-ai-model-pick hidden></select>
              <div class="api-status" data-ai-model-status>模型输入框右侧 ⟳ 可自动获取列表</div>
            </div>
          </div>
          <div class="bd-row"><span>上下文窗口</span><input class="input" type="number" min="1024" step="1024" data-ai-f="contextWindow" list="aiCtxList" value="${Number(m.contextWindow || 128000)}" style="width:150px"><span class="settings-note" style="margin:0">tokens（预设：8K / 16K / 32K / 64K / 128K / 200K / 1M）</span></div>
          <datalist id="aiCtxList">${ctxOpts}</datalist>
          <div class="bd-row" style="align-items:flex-start"><span style="padding-top:.4rem">创作策略</span>
            <div class="strat-field">
              <div class="strat-chips" data-ai-strategy-chips></div>
              <div class="strat-tools">
                <span class="settings-note" data-ai-strategy-hint></span>
                <button type="button" class="btn btn-sm" data-ai-strategy-manage>查看 / 编辑策略</button>
              </div>
              <div class="strat-panel" data-ai-strategy-panel hidden>
                <div class="strat-panel-head"><b>创作策略（点开可查看、编辑或新建）</b><button type="button" class="btn btn-sm" data-strat-new>+ 新建策略</button></div>
                <div data-ai-strategy-list></div>
              </div>
            </div>
          </div>
          <div class="api-status" data-ai-test-status></div>
          <div class="modal-foot">
            <button class="btn btn-sm" data-ai-test>测试连接</button>
            <button class="btn btn-primary" data-ai-save>保存</button>
            <button class="btn btn-ghost" data-ai-cancel>取消</button>
          </div>
        </div>`, box => {
        const field = f => IR.$(`[data-ai-f="${f}"]`, box);
        const val = f => (field(f) ? field(f).value.trim() : '');
        let selectedStrategies = (IR.ai && IR.ai.strategyIds) ? IR.ai.strategyIds(m) : [m.strategy || 'engaging'];
        let editingStratId = null;
        const getStratList = () => ((IR.ai && IR.ai.strategies) ? IR.ai.strategies() : aiStrategies);
        const stratChipsEl = IR.$('[data-ai-strategy-chips]', box);
        const stratPanelEl = IR.$('[data-ai-strategy-panel]', box);
        const stratListEl = IR.$('[data-ai-strategy-list]', box);
        const stratHintEl = IR.$('[data-ai-strategy-hint]', box);
        const renderStratChips = () => {
          const list = getStratList();
          const valid = list.map(s => s.id);
          selectedStrategies = selectedStrategies.filter(id => valid.indexOf(id) >= 0);
          if (!selectedStrategies.length) selectedStrategies = [valid[0] || 'engaging'];
          stratChipsEl.innerHTML = list.map(s => {
            const on = selectedStrategies.indexOf(s.id) >= 0;
            return `<button type="button" class="strat-chip${on ? ' on' : ''}" data-ai-strategy-chip="${IR.esc(s.id)}" aria-pressed="${on ? 'true' : 'false'}" title="${IR.esc(s.desc || '')}">${on ? '✓ ' : ''}${IR.esc(s.name)}</button>`;
          }).join('');
        };
        const updateStratHint = () => {
          const list = getStratList();
          const sel = list.filter(s => selectedStrategies.indexOf(s.id) >= 0);
          if (stratHintEl) stratHintEl.textContent = `已选 ${sel.length} 项：${sel.map(s => s.name).join('、')}（可单选，也可多选）`;
        };
        const syncStratPicks = () => {
          box.querySelectorAll('[data-strat-pick]').forEach(b => {
            const on = selectedStrategies.indexOf(b.dataset.stratPick) >= 0;
            b.classList.toggle('on', on);
            b.textContent = on ? '已选' : '选中';
          });
        };
        const renderStratList = () => {
          if (!stratListEl) return;
          const list = getStratList();
          if (editingStratId === null) {
            stratListEl.innerHTML = list.map(s => {
              const on = selectedStrategies.indexOf(s.id) >= 0;
              return `<div class="strat-item${on ? ' on' : ''}">
                <div class="strat-item-main"><b>${IR.esc(s.name)}</b><span class="strat-tag">${s.builtin ? '内置' : '自定义'}</span><p>${IR.esc(s.desc || '（暂无说明）')}</p></div>
                <div class="strat-item-act">
                  <button type="button" class="btn btn-sm${on ? ' strat-picked' : ''}" data-strat-pick="${IR.esc(s.id)}">${on ? '已选' : '选中'}</button>
                  <button type="button" class="btn btn-sm" data-strat-edit="${IR.esc(s.id)}">查看 / 编辑</button>
                </div>
              </div>`;
            }).join('');
            return;
          }
          const isNew = editingStratId === '';
          const s = isNew ? { id: '', name: '', desc: '', prompt: '' } : (list.find(x => x.id === editingStratId) || list[0]);
          if (!s) { editingStratId = null; renderStratList(); return; }
          const def = !isNew && IR.ai && IR.ai.STRATEGIES ? IR.ai.STRATEGIES.find(x => x.id === editingStratId) : null;
          const edited = !!def && (s.name !== def.name || s.desc !== def.desc || s.prompt !== def.prompt);
          stratListEl.innerHTML = `<div class="strat-edit">
            <div class="strat-edit-title"><b>${isNew ? '新建策略' : '编辑策略'}</b><span class="strat-tag">${isNew ? '自定义' : (def ? '内置' : '自定义')}</span></div>
            <label class="strat-label">策略名称<input class="input" data-strat-f="name" value="${IR.esc(s.name)}" placeholder="例如：悬疑慢热 · 强追读"></label>
            <label class="strat-label">一句话说明<input class="input" data-strat-f="desc" value="${IR.esc(s.desc || '')}" placeholder="显示在模型卡片和策略标签上"></label>
            <label class="strat-label">提示词（拼接到 AI 找书 / AI 生成书 / AI 翻译）<textarea class="input strat-textarea" data-strat-f="prompt" rows="5" placeholder="描述你希望 AI 怎么写、怎么选书、怎么翻译">${IR.esc(s.prompt || '')}</textarea></label>
            <div class="strat-edit-foot">
              <button type="button" class="btn btn-sm btn-primary" data-strat-save>保存策略</button>
              ${def && edited ? '<button type="button" class="btn btn-sm" data-strat-reset>恢复默认</button>' : ''}
              ${!isNew && !def ? '<button type="button" class="btn btn-sm btn-danger" data-strat-del>删除策略</button>' : ''}
              <button type="button" class="btn btn-sm btn-ghost" data-strat-back>返回列表</button>
            </div>
          </div>`;
        };
        const renderAllStratUI = () => { renderStratChips(); updateStratHint(); renderStratList(); };
        const toggleStrategy = id => {
          if (selectedStrategies.indexOf(id) >= 0) {
            if (selectedStrategies.length === 1) { IR.toast('至少保留一个创作策略', 'err'); return; }
            selectedStrategies = selectedStrategies.filter(x => x !== id);
          } else selectedStrategies.push(id);
          renderStratChips(); updateStratHint(); syncStratPicks();
        };
        renderAllStratUI();
        stratChipsEl.addEventListener('click', e => {
          const b = e.target.closest('[data-ai-strategy-chip]');
          if (b) toggleStrategy(b.dataset.aiStrategyChip);
        });
        const manageBtn = IR.$('[data-ai-strategy-manage]', box);
        if (manageBtn) manageBtn.addEventListener('click', () => {
          if (!stratPanelEl) return;
          stratPanelEl.hidden = !stratPanelEl.hidden;
          if (!stratPanelEl.hidden) { editingStratId = null; renderStratList(); }
        });
        const newStratBtn = IR.$('[data-strat-new]', box);
        if (newStratBtn) newStratBtn.addEventListener('click', () => {
          editingStratId = '';
          renderStratList();
          const inp = IR.$('[data-strat-f="name"]', box);
          if (inp) inp.focus();
        });
        if (stratListEl) stratListEl.addEventListener('click', e => {
          const editBtn = e.target.closest('[data-strat-edit]');
          const pickBtn = e.target.closest('[data-strat-pick]');
          const backBtn = e.target.closest('[data-strat-back]');
          const saveBtn = e.target.closest('[data-strat-save]');
          const resetBtn = e.target.closest('[data-strat-reset]');
          const delBtn = e.target.closest('[data-strat-del]');
          if (editBtn) { editingStratId = editBtn.dataset.stratEdit; renderStratList(); return; }
          if (pickBtn) { toggleStrategy(pickBtn.dataset.stratPick); const item = pickBtn.closest('.strat-item'); if (item) item.classList.toggle('on', selectedStrategies.indexOf(pickBtn.dataset.stratPick) >= 0); return; }
          if (backBtn) { editingStratId = null; renderStratList(); return; }
          if (saveBtn) {
            const name = (IR.$('[data-strat-f="name"]', box).value || '').trim();
            const desc = (IR.$('[data-strat-f="desc"]', box).value || '').trim();
            const prompt = (IR.$('[data-strat-f="prompt"]', box).value || '').trim();
            if (!name) return IR.toast('请填写策略名称', 'err');
            if (!prompt) return IR.toast('请填写策略提示词', 'err');
            const isNew = editingStratId === '';
            if (!IR.ai) return IR.toast('AI 模块未加载', 'err');
            if (isNew) {
              const item = IR.ai.addStrategy({ name, desc, prompt });
              selectedStrategies.push(item.id);
              IR.toast('已新建策略并选中', 'ok');
            } else {
              IR.ai.saveStrategy(editingStratId, { name, desc, prompt });
              IR.toast('策略已保存', 'ok');
            }
            editingStratId = null;
            renderAllStratUI();
            return;
          }
          if (resetBtn && editingStratId) {
            IR.ai.resetStrategy(editingStratId);
            IR.toast('已恢复默认内容', 'ok');
            renderAllStratUI();
            return;
          }
          if (delBtn && editingStratId) {
            const st = getStratList().find(x => x.id === editingStratId);
            if (!st || !confirm('删除自定义策略「' + st.name + '」？')) return;
            IR.ai.removeStrategy(editingStratId);
            selectedStrategies = selectedStrategies.filter(x => x !== editingStratId);
            if (!selectedStrategies.length) selectedStrategies = ['engaging'];
            editingStratId = null;
            renderAllStratUI();
            IR.toast('策略已删除', 'ok');
          }
        });
        const collectForm = () => ({
          name: val('name'), provider: val('provider'), protocol: val('protocol'), baseUrl: val('baseUrl'),
          apiKey: val('apiKey'), model: val('model'),
          contextWindow: parseInt(val('contextWindow'), 10) || 128000,
          strategy: selectedStrategies[0] || 'engaging', strategies: selectedStrategies.slice()
        });
        const setModelStatus = (cls, text) => {
          const el = IR.$('[data-ai-model-status]', box);
          if (el) { el.className = 'api-status' + (cls ? ' ' + cls : ''); el.textContent = text; }
        };
        const setTestStatus = (cls, text) => {
          const el = IR.$('[data-ai-test-status]', box);
          if (el) { el.className = 'api-status' + (cls ? ' ' + cls : ''); el.textContent = text; }
        };
        const provHint = IR.$('[data-ai-prov-hint]', box);
        field('provider').addEventListener('change', () => {
          const p = aiProviders.find(x => x.id === field('provider').value) || aiProviders[0];
          if (provHint) provHint.textContent = p.hint || '';
          if (p.protocol) field('protocol').value = p.protocol;
          if (p.baseUrl) field('baseUrl').value = p.baseUrl;
          if (p.contextWindow) field('contextWindow').value = p.contextWindow;
          setModelStatus('', '模型输入框右侧 ⟳ 可自动获取列表');
        });
                IR.$('[data-ai-eye]', box).addEventListener('click', () => {
          const inp = field('apiKey');
          const show = inp.type === 'password';
          inp.type = show ? 'text' : 'password';
          IR.$('[data-ai-eye]', box).textContent = show ? '隐藏' : '显示';
        });
        const refreshBtn = IR.$('[data-ai-refresh]', box);
        refreshBtn.addEventListener('click', async () => {
          const f = collectForm();
          if (!f.baseUrl) return IR.toast('先填写 Base URL', 'err');
          if (!IR.ai) return IR.toast('AI 模块未加载', 'err');
          refreshBtn.disabled = true;
          refreshBtn.textContent = '…';
          setModelStatus('', '正在获取模型列表…');
          try {
            const list = await IR.ai.listModels(f);
            const dl = IR.$('#aiModelList', box);
            if (dl) dl.innerHTML = list.map(id => `<option value="${IR.esc(id)}"></option>`).join('');
            const sel = IR.$('[data-ai-model-pick]', box);
            if (sel) {
              sel.innerHTML = '<option value="">从获取到的列表选择模型…</option>' +
                list.map(id => `<option value="${IR.esc(id)}">${IR.esc(id)}</option>`).join('');
              sel.hidden = false;
              const inp = field('model');
              if (!inp.value.trim() && list.length) inp.value = list[0];
              sel.value = list.indexOf(inp.value.trim()) >= 0 ? inp.value.trim() : '';
            }
            setModelStatus('ok', `已获取 ${list.length} 个模型，可在下拉里选择，或直接保留当前输入`);
          } catch (err) {
            setModelStatus('err', err.message || String(err));
          } finally {
            refreshBtn.disabled = false;
            refreshBtn.textContent = '⟳';
          }
        });
        const modelPick = IR.$('[data-ai-model-pick]', box);
        if (modelPick) modelPick.addEventListener('change', () => {
          if (modelPick.value) field('model').value = modelPick.value;
        });
        const testBtn = IR.$('[data-ai-test]', box);
        testBtn.addEventListener('click', async () => {
          const f = collectForm();
          if (!f.baseUrl || !f.model) return IR.toast('先填写 Base URL 和模型名', 'err');
          if (!IR.ai) return IR.toast('AI 模块未加载', 'err');
          testBtn.disabled = true;
          setTestStatus('', '测试连接中…');
          try {
            const r = await IR.ai.test(f);
            setTestStatus('ok', '连接成功 ✓ 模型回复：' + String(r.reply || '').slice(0, 60));
          } catch (err) {
            setTestStatus('err', '测试失败：' + (err.message || err));
          } finally { testBtn.disabled = false; }
        });
        IR.$('[data-ai-cancel]', box).addEventListener('click', () => IR.modal.close());
        IR.$('[data-ai-save]', box).addEventListener('click', () => {
          const f = collectForm();
          if (!f.baseUrl) return IR.toast('请填写 Base URL', 'err');
          if (!f.model) return IR.toast('请填写模型名（可点右侧 ⟳ 获取）', 'err');
          if (!f.name) f.name = f.model;
          if (!IR.ai) return IR.toast('AI 模块未加载', 'err');
          if (existing) IR.ai.update(existing.id, f); else IR.ai.add(f);
          IR.modal.close();
          syncAiUI();
          IR.toast(existing ? '大模型配置已更新' : '大模型已导入', 'ok');
        });
      });
    };
    if (IR.$('[data-ai-add]', mountEl)) IR.$('[data-ai-add]', mountEl).addEventListener('click', () => openAiDialog(null));
    if (aiSelEl) aiSelEl.addEventListener('change', () => {
      if (!aiSelEl.value || !IR.ai) return;
      IR.ai.setActive(aiSelEl.value);
      syncAiUI();
      if (IR.toast) IR.toast('已切换当前大模型：' + (IR.ai.active() ? IR.ai.label(IR.ai.active()) : ''), 'ok');
    });
    if (aiListEl) aiListEl.addEventListener('click', e => {
      const activeBtn = e.target.closest('[data-ai-set-active]');
      const editBtn = e.target.closest('[data-ai-edit]');
      const delBtn = e.target.closest('[data-ai-del]');
      if (!IR.ai) return;
      if (activeBtn) {
        IR.ai.setActive(activeBtn.dataset.aiSetActive);
        syncAiUI();
        IR.toast('已设为当前大模型', 'ok');
      } else if (editBtn) {
        const model = IR.ai.get(editBtn.dataset.aiEdit);
        if (model) openAiDialog(model);
      } else if (delBtn) {
        const model = IR.ai.get(delBtn.dataset.aiDel);
        if (!model) return;
        if (!confirm('删除大模型「' + (model.name || model.model) + '」？')) return;
        IR.ai.remove(model.id);
        syncAiUI();
        IR.toast('已删除', 'ok');
      }
    });

    /* ---------- 存储与存档 ---------- */
    const storeStatus = (cls, text) => {
      const el = IR.$('[data-store-status]', mountEl);
      if (el) { el.className = 'api-status' + (cls ? ' ' + cls : ''); el.textContent = text; }
    };
    IR.filestore.probe().then(ok => {
      if (!ok) { storeStatus('err', '存档：不可用 —— 请用桌面版，或双击 web/start-server.bat 启动网页版'); return; }
      storeStatus('ok', '存档：可用 ✓ 目录 ' + (IR.filestore.root || '(默认)'));
    });
    IR.$('[data-store-save]', mountEl).addEventListener('click', async () => {
      s.storageDir = IR.$('[data-store-dir]', mountEl).value.trim();
      IR.settings.save();
      IR.filestore.ready = null;                 /* 路径变了，重新探测 */
      await IR.filestore.probe();
      if (IR.filestore.ready) {
        storeStatus('ok', '已保存 ✓ 目录 ' + IR.filestore.root);
        IR.toast('存档路径已更新', 'ok');
      } else {
        storeStatus('err', '存档不可用：请用桌面版或 start-server 启动');
      }
    });
    IR.$('[data-store-open]', mountEl).addEventListener('click', () => IR.filestore.openFolder());
    IR.$('[data-store-now]', mountEl).addEventListener('click', async () => {
      const ok = await IR.filestore.probe();
      if (!ok) { storeStatus('err', '存档不可用：请用桌面版或 start-server 启动'); return; }
      const r = await IR.filestore.saveAll();
      storeStatus('ok', `已存档 ✓ 设置 ${r.settings ? '√' : '×'} · 生词 ${IR.vocab.cache.length} 条 · 书籍 ${r.books} 本`);
      IR.toast('已写入存档目录', 'ok');
    });
    IR.$('[data-store-merge]', mountEl).addEventListener('click', async () => {
      const ok = await IR.filestore.probe();
      if (!ok) { storeStatus('err', '存档不可用：请用桌面版或 start-server 启动'); return; }
      const mv = await IR.filestore.mergeVocab();
      if (!mv || !mv.ok) {
        const why = { 'no-file': '存档目录里还没有 vocab.json', 'bad-json': 'vocab.json 解析失败', 'no-store': '存档不可用' }[(mv && mv.reason) || ''] || '未知原因';
        storeStatus('err', '合并失败：' + why);
        IR.toast('合并失败：' + why, 'err');
        return;
      }
      const n = mv.added + mv.updated;
      storeStatus('ok', `词库已合并 ✓ 从磁盘并入 ${n} 条（新增 ${mv.added} / 更新 ${mv.updated}）· 写回磁盘 ${mv.pushed} 条 · 合计 ${mv.total} 条`);
      IR.toast(n || mv.pushed ? '词库已与存档一致' : '已经一致，无需合并', 'ok');
      if (n) setTimeout(() => location.reload(), 900);
    });
    IR.$('[data-store-restore]', mountEl).addEventListener('click', async () => {
      const ok = await IR.filestore.probe();
      if (!ok) { storeStatus('err', '存档不可用：请用桌面版或 start-server 启动'); return; }
      if (!confirm('从存档恢复会以磁盘文件覆盖本机当前数据（生词 / 书籍 / 设置），继续？')) return;
      const r = await IR.filestore.saveAll();     /* 先保证磁盘是最新的 */
      void r;
      await IR.filestore.restore();
      IR.toast('已按存档刷新，正在重新加载…', 'ok');
      setTimeout(() => location.reload(), 700);
    });
    IR.$('[data-store-reveal]', mountEl).addEventListener('click', async () => {
      const ok = await IR.filestore.probe();
      const dir = (ok && IR.filestore.root) || '(默认：' + ((IR.shell && IR.shell.storeDefaultLabel) || '我的文档\\InkLadder') + ')';
      IR.modal.open(`
        <h3 style="margin-top:0">存档说明</h3>
        <p style="font-size:.86rem;line-height:1.8">目录：<code>${IR.esc(dir)}</code></p>
        <ul style="font-size:.86rem;line-height:1.9">
          <li><code>vocab.csv</code> —— 生词/在学/已学全量表格（Excel、WPS 可直接打开编辑）</li>
          <li><code>vocab.json</code> —— 同上，供程序无损读回</li>
          <li><code>books/&lt;书名&gt;.json</code> —— 每本已导入书籍的正文与阅读进度</li>
          <li><code>settings.json</code> —— 全部设置 + 翻译接口 Key（换端复制这个文件即可）</li>
        </ul>
        <p style="font-size:.86rem;line-height:1.8"><b>三端共用一个 vocab.json</b>：桌面版、网页版、以及
        「墨阶」浏览器扩展都读写这个文件。扩展里绑定同一个存档目录后，任一端改的词，另一端重开或点
        「并入磁盘词库」即生效——不需要额外同步服务。</p>
        <p style="font-size:.82rem;color:var(--text-3)">自动存档时机：点词标记状态、批量操作、导入书籍、修改设置时；
        另外程序退出前会补存一次。</p>
        <div class="modal-foot"><button class="btn" onclick="IR.modal.close()">知道了</button>
        <button class="btn btn-ghost" onclick="IR.filestore.openFolder()">打开文件夹</button></div>`);
    });

    /* ---------- 数据与配置 ---------- */
    IR.$('[data-act="export"]', mountEl).addEventListener('click', () => IR.exportBackup());
    const bkInput = IR.$('[data-bk-file]', mountEl);
    IR.$('[data-act="import-bk"]', mountEl).addEventListener('click', () => bkInput.click());
    bkInput.addEventListener('change', () => {
      if (bkInput.files[0]) IR.importBackup(bkInput.files[0]);
      bkInput.value = '';
    });
    IR.$('[data-act="export-config"]', mountEl).addEventListener('click', () => IR.exportConfig());
    const cfgInput = IR.$('[data-cfg-file]', mountEl);
    IR.$('[data-act="import-config"]', mountEl).addEventListener('click', () => cfgInput.click());
    cfgInput.addEventListener('change', () => {
      if (cfgInput.files[0]) IR.importConfig(cfgInput.files[0]);
      cfgInput.value = '';
    });

    /* ---------- GitHub 关于区：版本号 + 检测更新（读最新 Release 对比） ---------- */
    const ghCheck = IR.$('[data-gh-check]', mountEl);
    if (ghCheck) {
      const curVer = IR.APP_VERSION || '0.5.0';
      const ghStatus = IR.$('[data-gh-status]', mountEl);
      const parseVer = v => String(v || '').replace(/^v/i, '').split(/[^\d]+/).filter(Boolean).map(Number);
      const cmpVer = (a, b) => {
        const x = parseVer(a), y = parseVer(b);
        for (let i = 0; i < Math.max(3, x.length, y.length); i++) {
          if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1;
        }
        return 0;
      };
      ghCheck.addEventListener('click', async () => {
        if (ghCheck.disabled) return;
        const oldLabel = ghCheck.textContent;
        ghCheck.disabled = true;
        ghCheck.textContent = '检测中…';
        ghStatus.className = 'gh-status';
        ghStatus.textContent = '';
        const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const tm = ctl ? setTimeout(() => ctl.abort(), 12000) : null;
        try {
          const api = 'https://api.github.com/repos/nailao946/inkread-english-vocabulary-reader/releases/latest';
          const opts = { headers: { Accept: 'application/vnd.github+json' }, signal: ctl ? ctl.signal : undefined };
          let r;
          try {
            r = IR.translate && IR.translate.apiFetch
              ? await IR.translate.apiFetch(api, opts)
              : await fetch(api, opts);
          } catch (e1) {
            r = await fetch(api, opts);
          }
          if (!r || !r.ok) throw new Error('GitHub 返回 HTTP ' + (r ? r.status : '错误'));
          const rel = await r.json();
          const latest = String((rel && (rel.tag_name || rel.name)) || '').trim();
          if (!latest) throw new Error('Release 未返回版本号');
          if (cmpVer(latest, curVer) > 0) {
            const link = (rel && rel.html_url) || ((IR.GITHUB_REPO || '') + '/releases');
            ghStatus.className = 'gh-status ok';
            ghStatus.innerHTML = `发现新版本 <b>${IR.esc(latest)}</b> · <a href="${IR.esc(link)}" target="_blank" rel="noopener">查看更新 ↗</a>`;
            IR.toast('发现新版本 ' + latest, 'ok');
          } else {
            ghStatus.className = 'gh-status ok';
            ghStatus.textContent = cmpVer(latest, curVer) === 0
              ? '已是最新版本'
              : `已是最新版本（当前 v${curVer} 高于线上 ${latest}）`;
            IR.toast('当前已是最新版本 v' + curVer, 'ok');
          }
        } catch (err) {
          const msg = err && err.name === 'AbortError' ? '请求超时' : ((err && err.message) || String(err));
          ghStatus.className = 'gh-status err';
          ghStatus.textContent = '检测失败：' + msg;
          IR.toast('检测更新失败：' + msg, 'err');
        } finally {
          if (tm) clearTimeout(tm);
          ghCheck.disabled = false;
          ghCheck.textContent = oldLabel;
        }
      });
    }

    /* ---------- GitHub 反馈：复制 QQ 群号 ---------- */
    const ghCopyQq = IR.$('[data-gh-copy-qq]', mountEl);
    if (ghCopyQq) {
      const qq = (IR.$('[data-gh-qq]', mountEl) && IR.$('[data-gh-qq]', mountEl).textContent.trim()) || '1125450213';
      ghCopyQq.addEventListener('click', async () => {
        const oldLabel = ghCopyQq.textContent;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(qq);
          } else {
            const ta = document.createElement('textarea');
            ta.value = qq;
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            if (!ok) throw new Error('copy failed');
          }
          ghCopyQq.textContent = '已复制 ✓';
          IR.toast('已复制 QQ 群号 ' + qq, 'ok');
          setTimeout(() => { ghCopyQq.textContent = oldLabel; }, 1800);
        } catch (e) {
          IR.toast('复制失败，请手动记下群号 ' + qq, 'err');
        }
      });
    }

    /* 左侧悬浮 tab 栏（点击跳分区 + 滚动高亮） */
    this._bindSettingTabs(mountEl);
  },

  /* ---------- 左侧悬浮 tab 栏：点击平滑滚到对应分区；滚动时高亮当前所在分区 ----------
     mount 可能被反复调用（恢复默认色后重挂），先解绑旧的 scroll 监听再挂新的，避免重复累积 */
  _bindSettingTabs(mountEl) {
    const tabs = IR.$$('.settings-tabs button', mountEl);
    if (!tabs.length) return;
    tabs.forEach(b => b.addEventListener('click', () => {
      const sec = IR.$(`.settings-body [data-sec="${b.dataset.tab}"]`, mountEl);
      if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    const sync = () => {
      const pageEl = document.querySelector('#page-settings');
      if (pageEl && pageEl.classList && !pageEl.classList.contains('active')) return;   /* 设置页没开着不用同步 */
      const secs = IR.$$('.settings-body .settings-section', mountEl);
      if (!secs.length) return;
      let cur = 0;
      /* 已经滚到页面最底时直接高亮最后一个分区——最后一个分区下方内容往往不足一屏，
         它永远到不了顶部阈值，不特殊处理的话滚到底最后一个 tab 永远不亮 */
      const doc = document.documentElement;
      const atBottom = (window.scrollY || doc.scrollTop || 0) + window.innerHeight >= doc.scrollHeight - 4;
      if (atBottom) cur = secs.length - 1;
      else secs.forEach((sec, i) => { if (sec.getBoundingClientRect().top <= 120) cur = i; });
      tabs.forEach((b, i) => b.classList.toggle('active', i === cur));
      /* 手机窄屏 tab 条是横向滚动的：让当前高亮的 tab 自动滚进可视范围（只滚 tab 条自身，不带动页面） */
      const strip = tabs[0].parentElement;
      if (strip && strip.scrollWidth > strip.clientWidth + 2) {
        const ab = tabs[cur].getBoundingClientRect(), sr = strip.getBoundingClientRect();
        if (ab.left < sr.left + 4 || ab.right > sr.right - 4) {
          strip.scrollLeft += (ab.left + ab.width / 2) - (sr.left + sr.width / 2);
        }
      }
    };
    if (this._tabOff && typeof window.removeEventListener === 'function') window.removeEventListener('scroll', this._tabOff);
    this._tabOff = IR.debounce(sync, 120);
    if (typeof window.addEventListener === 'function') window.addEventListener('scroll', this._tabOff, { passive: true });
    sync();
  }
};
