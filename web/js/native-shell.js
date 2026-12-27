/* 墨阶 InkLadder — 原生壳适配层（Android WebView / macOS WKWebView）
   仅当宿主注入了 window.InkLadderNative 时生效；普通浏览器 / WPF 桌面壳（chrome.webview）/
   file:// 直开时自动空操作，不影响网页版与桌面版。

   与两端的字节级约定（结构不变，改动需同步 android/ 与 macos/）：
     公共：宿主 → JS 回调统一挂在 window 上
       window.__inkNativeTTSOnEvent(id, type)      type: 'start' | 'end' | 'error'
       window.__inkNativeSaveDone(reqId, ok, msg)  仅 macOS（异步保存回执）
     Android（WebView.addJavascriptInterface 注入同步对象）：
       window.InkLadderNative.platform()                     → 'android'
       window.InkLadderNative.ttsVoices()                    → JSON 字符串 [{voiceURI,name,lang}]
       window.InkLadderNative.ttsSpeak(id, text, rate, voiceURI)
       window.InkLadderNative.ttsCancel() / ttsPause() / ttsResume()
       window.InkLadderNative.saveFile(name, mime, b64)      → JSON 字符串 {ok,path?|error?}
       window.InkLadderNative.openExternal(url)
       window.InkLadderNative.openStoreFolder(path)
       window.InkLadderNative.toast(text)
     macOS（WKUserScript 注入）：
       window.__inkNativeVoices = [{voiceURI,name,lang}]     （文档开始即注入，可同步取）
       window.InkLadderNative = { __mac:true, post(obj) }    → webkit.messageHandlers.inkNative
         obj = {op:'ttsSpeak', id, text, rate, voiceURI} / {op:'ttsCancel'} / {op:'ttsPause'} / {op:'ttsResume'}
             / {op:'saveFile', id, name, mime, b64} / {op:'openExternal', url} / {op:'openStoreFolder', path}

   本文件提供 IR.shell（统一门面）：
     platform / isNative / canSave / storePlaceholder / storeDefaultLabel / ttsNote
     ttsVoices() / ttsSpeak() / ttsCancel() / ttsPause() / ttsResume()
     saveBytes(name, mime, Uint8Array) → Promise<{ok,path?,error?}>
     saveText(name, mime, string) / openExternal(url) / back()
   并在原生壳里用原生 TTS（Android TextToSpeech / macOS AVSpeechSynthesizer）垫上
   window.speechSynthesis + SpeechSynthesisUtterance，reading/点词的朗读代码不用改。 */
(function () {
  'use strict';
  window.IR = window.IR || {};

  var N = window.InkLadderNative;
  var platform = 'web';
  if (N) {
    if (N.__mac || typeof N.post === 'function') platform = 'mac';
    else if (typeof N.platform === 'function') platform = String(N.platform() || 'android');
    else if (typeof N.ttsSpeak === 'function') platform = 'android';
  }

  var seq = 0;
  var savePending = {};

  window.__inkNativeSaveDone = function (id, ok, msg) {
    var p = savePending[id];
    if (!p) return;
    delete savePending[id];
    p(ok ? { ok: true, path: msg || '' } : { ok: false, error: msg || '保存失败' });
  };

  function bytesToB64(u8) {
    var s = '', CHUNK = 0x8000;
    for (var i = 0; i < u8.length; i += CHUNK) s += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
    return btoa(s);
  }

  function textToBytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(str));
    var u = unescape(encodeURIComponent(String(str))), out = new Uint8Array(u.length);
    for (var i = 0; i < u.length; i++) out[i] = u.charCodeAt(i);
    return out;
  }

  var voicesCache = [];

  var shell = {
    platform: platform,
    isNative: platform !== 'web',
    canSave: platform !== 'web',
    storePlaceholder: '',
    storeDefaultLabel: '',
    ttsNote: '',

    ttsVoices: function () {
      try {
        if (platform === 'android') {
          var raw = N.ttsVoices();
          var list = raw ? JSON.parse(raw) : [];
          if (list && list.length) voicesCache = list;
          return list || [];
        }
        if (platform === 'mac') return (window.__inkNativeVoices || []).slice();
      } catch (e) { /* 忽略，返回缓存 */ }
      return voicesCache.slice();
    },
    ttsSpeak: function (id, text, rate, voiceURI) {
      if (platform === 'android') { try { N.ttsSpeak(String(id), String(text == null ? '' : text), Number(rate) || 1, String(voiceURI || '')); } catch (e) { /* 忽略 */ } }
      else if (platform === 'mac') { try { N.post({ op: 'ttsSpeak', id: String(id), text: String(text == null ? '' : text), rate: Number(rate) || 1, voiceURI: String(voiceURI || '') }); } catch (e) { /* 忽略 */ } }
    },
    ttsCancel: function () {
      if (platform === 'android') { try { N.ttsCancel(); } catch (e) { /* 忽略 */ } }
      else if (platform === 'mac') { try { N.post({ op: 'ttsCancel' }); } catch (e) { /* 忽略 */ } }
    },
    ttsPause: function () {
      if (platform === 'android') { try { N.ttsPause(); } catch (e) { /* 忽略 */ } }
      else if (platform === 'mac') { try { N.post({ op: 'ttsPause' }); } catch (e) { /* 忽略 */ } }
    },
    ttsResume: function () {
      if (platform === 'android') { try { N.ttsResume(); } catch (e) { /* 忽略 */ } }
      else if (platform === 'mac') { try { N.post({ op: 'ttsResume' }); } catch (e) { /* 忽略 */ } }
    },

    saveBytes: function (name, mime, bytes) {
      if (!shell.canSave) return Promise.resolve({ ok: false, error: '当前环境不支持原生保存' });
      var b64;
      try { b64 = bytesToB64(bytes); } catch (e) { return Promise.resolve({ ok: false, error: '编码失败：' + (e && e.message || e) }); }
      if (platform === 'android') {
        try { return Promise.resolve(JSON.parse(N.saveFile(String(name), String(mime || ''), b64))); }
        catch (e) { return Promise.resolve({ ok: false, error: String(e && e.message || e) }); }
      }
      var id = 'sv' + (++seq);
      return new Promise(function (resolve) {
        savePending[id] = resolve;
        try { N.post({ op: 'saveFile', id: id, name: String(name), mime: String(mime || ''), b64: b64 }); }
        catch (e) { delete savePending[id]; resolve({ ok: false, error: String(e && e.message || e) }); }
      });
    },
    saveText: function (name, mime, text) {
      return shell.saveBytes(name, mime, textToBytes(text));
    },
    openExternal: function (url) {
      url = String(url || '');
      if (!url) return;
      if (platform === 'android') { try { N.openExternal(url); } catch (e) { /* 忽略 */ } }
      else if (platform === 'mac') { try { N.post({ op: 'openExternal', url: url }); } catch (e) { /* 忽略 */ } }
      else { try { window.open(url, '_blank'); } catch (e) { /* 忽略 */ } }
    },
    openStoreFolder: function (path) {
      path = String(path || '');
      if (platform === 'android') { try { N.openStoreFolder(path); } catch (e) { /* 忽略 */ } }
      else if (platform === 'mac') { try { N.post({ op: 'openStoreFolder', path: path }); } catch (e) { /* 忽略 */ } }
    },
    toast: function (text) {
      if (platform === 'android') { try { N.toast(String(text || '')); return; } catch (e) { /* 忽略 */ } }
      if (platform === 'mac') { try { N.post({ op: 'toast', msg: String(text || '') }); return; } catch (e) { /* 忽略 */ } }
    },

    /* Android 硬件返回键：依次收起 弹窗 → 词卡 → 词典 → 目录 → 字体面板 → 阅读器 → 回到阅读标签。
       返回 true 表示已消费（WebView 留在原地），false 表示交给系统（退出界面）。 */
    back: function () {
      var q = (window.IR && IR.$) ? IR.$ : function (s) { return document.querySelector(s); };
      var modal = q('#modalMask');
      if (modal && !modal.hidden) { IR.modal.close(); return true; }
      var pop = q('#wordPopup');
      if (pop && !pop.hidden) { if (IR.reader && IR.reader._closePopup) IR.reader._closePopup(pop); else pop.hidden = true; return true; }
      var dp = q('#dictPanel');
      if (dp && !dp.hidden) { if (IR.reader && IR.reader.dict) IR.reader.dict.close(); else dp.hidden = true; return true; }
      var tocBody = q('#readingBody');
      if (tocBody && tocBody.classList.contains('toc-open')) { var tc = q('#btnTocClose'); if (tc) tc.click(); else tocBody.classList.remove('toc-open'); return true; }
      var fp = q('#fontPanel');
      if (fp && !fp.hidden) { var fb = q('#btnFont'); if (fb) fb.click(); else fp.hidden = true; return true; }
      var vp = q('#vocabHudPop');
      if (vp && !vp.hidden) { vp.hidden = true; var vb = q('#vocabHudBtn'); if (vb) vb.classList.remove('open'); return true; }
      var rv = q('#readingView');
      if (rv && !rv.hidden) { var bb = q('#btnBackShelf'); if (bb) bb.click(); return true; }
      var active = q('.nav-btn.active');
      if (active && active.dataset && active.dataset.page !== 'reader') { var rb = q('.nav-btn[data-page="reader"]'); if (rb) rb.click(); return true; }
      return false;
    }
  };

  if (platform === 'android') {
    shell.storePlaceholder = '留空 = 默认（应用文档目录 InkLadder）';
    shell.storeDefaultLabel = '应用文档目录 InkLadder';
    shell.ttsNote = '调用 Android 系统语音引擎（英文语音）。列表为空时，请在系统「设置 → 无障碍 → 文字转语音」中安装或启用英语语音数据。';
  } else if (platform === 'mac') {
    shell.storePlaceholder = '留空 = 默认（文稿/InkLadder）';
    shell.storeDefaultLabel = '文稿/InkLadder';
    shell.ttsNote = '调用 macOS 系统语音（如 Samantha、Daniel 等）。列表为空时，请在系统「设置 → 辅助功能 → 朗读内容 → 系统声音」添加英语语音。';
  }

  IR.shell = shell;

  /* Android 硬件返回键入口（宿主 evaluateJavascript 调用，返回 true 表示已消费） */
  window.__inkNativeBack = function () { try { return !!shell.back(); } catch (e) { return false; } };

  /* ---------- 原生 TTS 垫片（仅原生壳）：把 Web Speech API 落到系统语音引擎 ---------- */
  function installTTSShim() {
    if (platform === 'web') return;

    function Utterance(text) {
      this.text = text == null ? '' : String(text);
      this.lang = '';
      this.voice = null;
      this.rate = 1;
      this.pitch = 1;
      this.volume = 1;
      this.onstart = null;
      this.onend = null;
      this.onerror = null;
      this.onpause = null;
      this.onresume = null;
    }

    var cur = null, seq = 0;

    var synth = {
      speaking: false,
      pending: false,
      paused: false,
      onvoiceschanged: null,
      getVoices: function () { return shell.ttsVoices().slice(); },
      speak: function (u) {
        if (!u) return;
        cur = null;
        shell.ttsCancel();
        var id = 'n' + (++seq);
        cur = { id: id, u: u };
        shell.ttsSpeak(id, u.text, u.rate || 1, (u.voice && u.voice.voiceURI) || '');
      },
      cancel: function () { cur = null; shell.ttsCancel(); },
      pause: function () { shell.ttsPause(); },
      resume: function () { shell.ttsResume(); },
      _event: function (id, type) {
        if (!cur || cur.id !== id) return;
        var u = cur.u;
        if (type === 'end') {
          cur = null;
          if (typeof u.onend === 'function') { try { u.onend({ type: 'end', utterance: u }); } catch (e) { /* 忽略 */ } }
        } else if (type === 'error') {
          cur = null;
          if (typeof u.onerror === 'function') { try { u.onerror({ error: 'synthesis-failed', utterance: u }); } catch (e) { /* 忽略 */ } }
        } else if (type === 'start') {
          if (typeof u.onstart === 'function') { try { u.onstart({ type: 'start', utterance: u }); } catch (e) { /* 忽略 */ } }
        }
      }
    };

    window.__inkNativeTTSOnEvent = function (id, type) { synth._event(id, type); };

    try {
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: function () { return synth; } });
      Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, writable: true, value: Utterance });
    } catch (e) {
      try { window.speechSynthesis = synth; window.SpeechSynthesisUtterance = Utterance; } catch (e2) { /* 忽略 */ }
    }

    /* Android 的 TextToSpeech 引擎异步初始化：音色可能晚几百毫秒才就绪，轮询到后通知 IR.tts 重载 */
    if (platform === 'android') {
      var tries = 0;
      var iv = setInterval(function () {
        tries++;
        var v = shell.ttsVoices();
        if (v && v.length) {
          clearInterval(iv);
          if (typeof synth.onvoiceschanged === 'function') { try { synth.onvoiceschanged(); } catch (e) { /* 忽略 */ } }
        } else if (tries > 40) clearInterval(iv);
      }, 500);
    }
  }

  installTTSShim();

  /* Android DownloadListener 兜底：blob: 链接交回 JS 读出字节走原生保存 */
  window.__inkNativeDownloadBlob = function (url, name) {
    try {
      fetch(url).then(function (r) { return r.blob(); }).then(function (b) {
        var type = (b && b.type) || '';
        return b.arrayBuffer().then(function (ab) { return shell.saveBytes(name || 'download', type, new Uint8Array(ab)); });
      }).then(function (res) {
        if (res && !res.ok && IR.toast) IR.toast('保存失败：' + (res.error || ''), 'err');
      }).catch(function (e) { if (IR.toast) IR.toast('保存失败：' + (e && e.message || e), 'err'); });
    } catch (e) { /* 忽略 */ }
  };
})();