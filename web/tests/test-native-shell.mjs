/* 原生壳适配层测试（Node 模拟 Android / macOS 宿主注入的 window.InkLadderNative）
   覆盖：平台识别、原生 TTS 垫片（speak/onend/cancel/pause/resume/voices）、原生保存回执、
   外链打开、Android 返回键逐级收起、普通浏览器不接管。 */
import fs from 'fs';
import vm from 'vm';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const src = fs.readFileSync(new URL('../js/native-shell.js', import.meta.url), 'utf8');

const results = [];
const check = (name, cond, extra) => results.push((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra !== undefined ? ' | ' + String(extra).slice(0, 140) : ''));

function makeEnv(setup) {
  const win = {};
  win.window = win;
  win.document = { documentElement: { dataset: {} }, querySelector: () => null };
  win.IR = {};
  win.setInterval = () => 0;
  win.clearInterval = () => {};
  win.setTimeout = setTimeout;
  win.clearTimeout = clearTimeout;
  win.TextEncoder = TextEncoder;
  win.TextDecoder = TextDecoder;
  win.btoa = s => Buffer.from(s, 'binary').toString('base64');
  win.atob = s => Buffer.from(s, 'base64').toString('binary');
  if (setup) setup(win);
  vm.runInContext(src, vm.createContext(win));
  return win;
}

/* ---------- 1. 普通浏览器：完全空操作 ---------- */
{
  const w = makeEnv();
  check('浏览器：platform=web', w.IR.shell.platform === 'web' && w.IR.shell.isNative === false && w.IR.shell.canSave === false);
  check('浏览器：不安装 speechSynthesis 垫片', !('speechSynthesis' in w));
}

/* ---------- 2. Android 宿主 ---------- */
{
  const calls = { speak: [], cancel: 0, pause: 0, resume: 0, save: [], external: [], toast: [] };
  let modalClosed = 0, backClicked = 0;
  const w = makeEnv(win => {
    win.InkLadderNative = {
      platform() { return 'android'; },
      ttsVoices() { return JSON.stringify([{ voiceURI: 'v-en', name: 'English US', lang: 'en-US' }]); },
      ttsSpeak(id, text, rate, voice) { calls.speak.push({ id, text, rate, voice }); },
      ttsCancel() { calls.cancel++; },
      ttsPause() { calls.pause++; },
      ttsResume() { calls.resume++; },
      saveFile(name, mime, b64) { calls.save.push({ name, mime, b64 }); return JSON.stringify({ ok: true, path: '/sdcard/Download/' + name }); },
      openExternal(u) { calls.external.push(u); },
      openStoreFolder() {},
      toast(t) { calls.toast.push(t); }
    };
  });
  const S = w.IR.shell;
  check('Android：platform/isNative/canSave', S.platform === 'android' && S.isNative === true && S.canSave === true);
  check('Android：存档默认路径提示含 InkLadder', /InkLadder/.test(S.storePlaceholder) && /Android/.test(S.ttsNote));

  check('Android：speechSynthesis 垫片已安装', !!w.speechSynthesis && typeof w.SpeechSynthesisUtterance === 'function');
  const voices = w.speechSynthesis.getVoices();
  check('Android：原生音色列表可读', voices.length === 1 && voices[0].voiceURI === 'v-en' && voices[0].lang === 'en-US');

  let ended = 0, errs = 0;
  const u = new w.SpeechSynthesisUtterance('hello world');
  u.rate = 0.8; u.voice = { voiceURI: 'v-en' };
  u.onend = () => { ended++; };
  u.onerror = () => { errs++; };
  w.speechSynthesis.speak(u);
  check('Android：speak 下发原生 ttsSpeak（文本/语速/音色）',
    calls.speak.length === 1 && calls.speak[0].text === 'hello world' && calls.speak[0].rate === 0.8 && calls.speak[0].voice === 'v-en' && /^n\d+$/.test(calls.speak[0].id));
  const id1 = calls.speak[0].id;
  w.__inkNativeTTSOnEvent('other-id', 'end');
  check('Android：不匹配的 id 不触发 onend', ended === 0);
  w.__inkNativeTTSOnEvent(id1, 'end');
  check('Android：原生结束事件 → utterance.onend', ended === 1 && errs === 0);
  w.speechSynthesis.speak(new w.SpeechSynthesisUtterance('second'));
  const id2 = calls.speak[1].id;
  w.__inkNativeTTSOnEvent(id2, 'error');
  check('Android：原生错误事件不影响后续（onerror 无回调时不抛）', calls.speak.length === 2);
  w.speechSynthesis.cancel(); w.speechSynthesis.pause(); w.speechSynthesis.resume();
  check('Android：cancel/pause/resume 透传', calls.cancel >= 2 && calls.pause === 1 && calls.resume === 1);

  const r1 = await S.saveBytes('备份.json', 'application/json', new TextEncoder().encode('{"中文":1}'));
  check('Android：saveBytes 走原生并返回路径', r1.ok === true && r1.path.indexOf('备份.json') >= 0 && calls.save[0].mime === 'application/json');
  check('Android：saveBytes 内容 base64 无损', Buffer.from(calls.save[0].b64, 'base64').toString('utf8') === '{"中文":1}');
  const r2 = await S.saveText('cfg.json', 'application/json', '{"a":1}');
  check('Android：saveText 编码正确', r2.ok === true && Buffer.from(calls.save[1].b64, 'base64').toString('utf8') === '{"a":1}');

  S.openExternal('https://example.com'); S.toast('已保存');
  check('Android：外链/提示透传', calls.external[0] === 'https://example.com' && calls.toast[0] === '已保存');

  /* 返回键逐级收起 */
  const els = {};
  w.IR.$ = sel => els[sel] || null;
  w.IR.modal = { close() { modalClosed++; } };
  els['#modalMask'] = { hidden: false };
  check('Android：返回键先关模态框', w.__inkNativeBack() === true && modalClosed === 1);
  els['#modalMask'] = { hidden: true };
  els['#readingView'] = { hidden: false };
  els['#btnBackShelf'] = { click() { backClicked++; } };
  check('Android：返回键在阅读器里回书架', w.__inkNativeBack() === true && backClicked === 1 && modalClosed === 1);
  els['#readingView'] = { hidden: true };
  els['#wordPopup'] = { hidden: false };
  let popClosed = 0;
  w.IR.reader = { _closePopup() { popClosed++; } };
  check('Android：返回键关闭词卡', w.__inkNativeBack() === true && popClosed === 1);
  els['#wordPopup'] = { hidden: true };
  check('Android：无可收起时返回 false（交给系统退出）', w.__inkNativeBack() === false);
}

/* ---------- 3. macOS 宿主 ---------- */
{
  const posted = [];
  const w = makeEnv(win => {
    win.__inkNativeVoices = [{ voiceURI: 'com.apple.voice.compact.en-US.Samantha', name: 'Samantha', lang: 'en-US' }];
    win.InkLadderNative = { __mac: true, post(o) { posted.push(o); } };
  });
  const S = w.IR.shell;
  check('macOS：platform=mac', S.platform === 'mac' && S.isNative === true && S.canSave === true);
  check('macOS：存档提示为 文稿/InkLadder', S.storePlaceholder.indexOf('文稿/InkLadder') >= 0);

  const voices = w.speechSynthesis.getVoices();
  check('macOS：注入的语音列表可同步读', voices.length === 1 && voices[0].name === 'Samantha');

  let ended = 0;
  const u = new w.SpeechSynthesisUtterance('sentence one');
  u.rate = 1.1; u.voice = { voiceURI: 'com.apple.voice.compact.en-US.Samantha' };
  u.onend = () => { ended++; };
  w.speechSynthesis.speak(u);
  const sp = posted.find(x => x.op === 'ttsSpeak');
  check('macOS：speak → post ttsSpeak', !!sp && sp.text === 'sentence one' && sp.rate === 1.1 && sp.voiceURI === 'com.apple.voice.compact.en-US.Samantha');
  w.__inkNativeTTSOnEvent(sp.id, 'end');
  check('macOS：结束事件 → utterance.onend', ended === 1);
  w.speechSynthesis.cancel(); w.speechSynthesis.pause(); w.speechSynthesis.resume();
  check('macOS：cancel/pause/resume → post', ['ttsCancel', 'ttsPause', 'ttsResume'].every(op => posted.some(x => x.op === op)));

  const p = S.saveBytes('b.json', 'application/json', new TextEncoder().encode('abc'));
  const sv = posted.find(x => x.op === 'saveFile');
  check('macOS：saveBytes → post saveFile（含 id/base64）', !!sv && Buffer.from(sv.b64, 'base64').toString('utf8') === 'abc');
  w.__inkNativeSaveDone(sv.id, true, '/Users/me/Downloads/b.json');
  const r = await p;
  check('macOS：保存回执 resolve 路径', r.ok === true && r.path === '/Users/me/Downloads/b.json');

  const p2 = S.saveText('c.json', 'application/json', 'x');
  const sv2 = posted.filter(x => x.op === 'saveFile')[1];
  w.__inkNativeSaveDone(sv2.id, false, '磁盘已满');
  const r2 = await p2;
  check('macOS：保存失败回执 → {ok:false,error}', r2.ok === false && r2.error === '磁盘已满');
}

/* ---------- 4. 静态接线：index.html / sw.js / vocab.js / settings.js ---------- */
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const iBridge = html.indexOf('js/desktop-bridge.js');
const iShell = html.indexOf('js/native-shell.js');
const iUtil = html.indexOf('js/util.js');
check('index.html：native-shell.js 在 desktop-bridge.js 之后、util.js 之前', iBridge >= 0 && iShell > iBridge && iUtil > iShell);

const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
check('sw.js：预缓存含 native-shell.js 且版本已递增', sw.indexOf("./js/native-shell.js") >= 0 && /CACHE_VERSION = 'inkladder-v17'/.test(sw));

const vocab = fs.readFileSync(new URL('../js/vocab.js', import.meta.url), 'utf8');
check('vocab.js：导出 JSON 走 IR.shell.saveText', /IR\.downloadJson[\s\S]{0,300}IR\.shell\.saveText/.test(vocab));
check('vocab.js：导出 Excel 走 IR.shell.saveBytes', /async _saveBytes[\s\S]{0,700}IR\.shell\.saveBytes/.test(vocab) && /exportVocabExcel[\s\S]{0,500}_doExport/.test(vocab));

const settings = fs.readFileSync(new URL('../js/settings.js', import.meta.url), 'utf8');
check('settings.js：存档占位/打开存档目录接入 IR.shell', settings.indexOf('IR.shell.storePlaceholder') >= 0 && settings.indexOf('IR.shell.openStoreFolder') >= 0);

console.log(results.join('\n'));
const fails = results.filter(r => r.startsWith('FAIL')).length;
console.log(`TOTAL=${results.length} FAILS=${fails}`);
process.exit(fails ? 1 : 0);