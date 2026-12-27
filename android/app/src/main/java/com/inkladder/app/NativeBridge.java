package com.inkladder.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;
import java.util.Set;

/**
 * 注入到 WebView 的原生桥（window.InkLadderNative）—— 与 web/js/native-shell.js 的约定一致：
 *   platform / ttsVoices / ttsSpeak / ttsCancel / ttsPause / ttsResume
 *   saveFile(name, mime, b64) → JSON {ok, path|error}
 *   openExternal / openStoreFolder / toast
 * 说明：@JavascriptInterface 方法运行在 WebView 的 JavaBridge 线程，TTS 与界面操作统一 post 到主线程；
 *       saveFile 做磁盘 I/O 可直接在桥线程执行。
 */
public final class NativeBridge {
    private static final String TAG = "InkLadder";

    private final MainActivity activity;
    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());

    /* ---------- TTS 状态（仅主线程读写；currentId 会被 TTS 回调线程读，故 volatile） ---------- */
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private volatile String voicesJson = "[]";
    private volatile String currentId = null;
    private String lastText = null, lastVoice = null;
    private float lastRate = 1f;
    private String pendingId = null, pendingText = null, pendingVoice = null;
    private float pendingRate = 1f;
    private String pausedId = null, pausedText = null, pausedVoice = null;
    private float pausedRate = 1f;

    public NativeBridge(MainActivity activity) {
        this.activity = activity;
        this.ctx = activity.getApplicationContext();
        try {
            tts = new TextToSpeech(ctx, status -> {
                if (status == TextToSpeech.SUCCESS && tts != null) {
                    ttsReady = true;
                    try { tts.setLanguage(Locale.US); } catch (Exception ignored) {}
                    refreshVoices();
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String utteranceId) { emit(utteranceId, "start"); }
                        @Override public void onDone(String utteranceId) {
                            if (utteranceId != null && utteranceId.equals(currentId)) {
                                currentId = null;
                                emit(utteranceId, "end");
                            }
                        }
                        @Override public void onError(String utteranceId) { onTtsError(utteranceId); }
                        @Override public void onError(String utteranceId, int errorCode) { onTtsError(utteranceId); }
                        @Override public void onStop(String utteranceId, boolean interrupted) { /* 暂停/取消：不发事件 */ }
                    });
                    if (pendingText != null) {
                        String id = pendingId, text = pendingText, voice = pendingVoice;
                        float rate = pendingRate;
                        pendingId = pendingText = pendingVoice = null;
                        speakInternal(id, text, rate, voice);
                    }
                } else {
                    Log.w(TAG, "TextToSpeech 初始化失败: " + status);
                }
            });
        } catch (Throwable e) {
            Log.w(TAG, "TextToSpeech 不可用: " + e);
            tts = null;
        }
    }

    private void onTtsError(String utteranceId) {
        if (utteranceId != null && utteranceId.equals(currentId)) {
            currentId = null;
            emit(utteranceId, "error");
        }
    }

    private void emit(String id, String type) {
        if (id == null) return;
        String js = "window.__inkNativeTTSOnEvent&&window.__inkNativeTTSOnEvent(" +
                JSONObject.quote(id) + "," + JSONObject.quote(type) + ")";
        activity.evalJs(js);
    }

    private void refreshVoices() {
        if (tts == null || !ttsReady) return;
        try {
            Set<Voice> vs = tts.getVoices();
            JSONArray arr = new JSONArray();
            if (vs != null) {
                for (Voice v : vs) {
                    try {
                        JSONObject o = new JSONObject();
                        o.put("voiceURI", v.getName());
                        o.put("name", v.getName());
                        Locale l = v.getLocale();
                        o.put("lang", l != null ? l.toLanguageTag() : "");
                        arr.put(o);
                    } catch (Exception ignored) {}
                }
            }
            voicesJson = arr.toString();
        } catch (Throwable e) {
            voicesJson = "[]";
        }
    }

    /* ---------- window.InkLadderNative ---------- */

    @JavascriptInterface
    public String platform() { return "android"; }

    @JavascriptInterface
    public String ttsVoices() { return voicesJson; }

    @JavascriptInterface
    public void ttsSpeak(final String id, final String text, final double rate, final String voiceURI) {
        main.post(() -> {
            if (!ttsReady) {
                pendingId = id; pendingText = text; pendingRate = (float) rate; pendingVoice = voiceURI;
                return;
            }
            speakInternal(id, text, (float) rate, voiceURI);
        });
    }

    private void speakInternal(String id, String text, float rate, String voiceURI) {
        if (tts == null || text == null) return;
        pausedId = pausedText = pausedVoice = null;
        try { tts.stop(); } catch (Exception ignored) {}
        currentId = id;
        lastText = text; lastRate = rate; lastVoice = voiceURI;
        Voice chosen = null;
        if (voiceURI != null && !voiceURI.isEmpty()) {
            try {
                Set<Voice> vs = tts.getVoices();
                if (vs != null) for (Voice v : vs) {
                    if (voiceURI.equals(v.getName())) { chosen = v; break; }
                }
            } catch (Exception ignored) {}
        }
        boolean ok = false;
        if (chosen != null) {
            try { ok = tts.setVoice(chosen) == TextToSpeech.SUCCESS; } catch (Exception ignored) {}
        }
        if (!ok) {
            try { tts.setLanguage(Locale.US); } catch (Exception ignored) {}
        }
        float r = Math.max(0.1f, Math.min(rate <= 0 ? 1f : rate, 4.0f));
        tts.setSpeechRate(r);
        int res = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id);
        if (res == TextToSpeech.ERROR) {
            currentId = null;
            emit(id, "error");
        }
    }

    @JavascriptInterface
    public void ttsCancel() {
        main.post(() -> {
            pendingId = pendingText = pendingVoice = null;
            pausedId = pausedText = pausedVoice = null;
            currentId = null;
            if (tts != null) { try { tts.stop(); } catch (Exception ignored) {} }
        });
    }

    @JavascriptInterface
    public void ttsPause() {
        main.post(() -> {
            if (!ttsReady || tts == null || currentId == null) return;
            /* Android TextToSpeech 没有真正的 pause：记住当前句，stop 后在 resume 时整句重读 */
            pausedId = currentId; pausedText = lastText; pausedRate = lastRate; pausedVoice = lastVoice;
            currentId = null;
            try { tts.stop(); } catch (Exception ignored) {}
        });
    }

    @JavascriptInterface
    public void ttsResume() {
        main.post(() -> {
            if (!ttsReady || tts == null || pausedText == null) return;
            String id = pausedId, text = pausedText, voice = pausedVoice;
            float rate = pausedRate;
            pausedId = pausedText = pausedVoice = null;
            speakInternal(id, text, rate, voice);
        });
    }

    /* ---------- 导出文件保存：Android 10+ 写系统「下载/InkLadder」，更早写应用外部下载目录 ---------- */
    private static String sanitizeName(String name) {
        String s = name == null ? "" : name;
        int slash = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        if (slash >= 0) s = s.substring(slash + 1);
        s = s.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        return s.isEmpty() ? "download" : s;
    }

    private static File uniqueFile(File dir, String name) {
        File f = new File(dir, name);
        if (!f.exists()) return f;
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i < 1000; i++) {
            File c = new File(dir, base + " (" + i + ")" + ext);
            if (!c.exists()) return c;
        }
        return f;
    }

    @JavascriptInterface
    public String saveFile(String name, String mime, String b64) {
        try {
            String clean = sanitizeName(name);
            byte[] data = Base64.decode(b64 == null ? "" : b64, Base64.DEFAULT);
            String m = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
            String where;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentResolver cr = ctx.getContentResolver();
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Downloads.DISPLAY_NAME, clean);
                cv.put(MediaStore.Downloads.MIME_TYPE, m);
                cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/InkLadder");
                cv.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) throw new IOException("无法创建下载文件（MediaStore 返回空）");
                try (OutputStream os = cr.openOutputStream(uri)) {
                    if (os == null) throw new IOException("无法打开下载文件输出流");
                    os.write(data);
                }
                cv.clear();
                cv.put(MediaStore.Downloads.IS_PENDING, 0);
                cr.update(uri, cv, null, null);
                where = Environment.DIRECTORY_DOWNLOADS + "/InkLadder/" + clean;
            } else {
                File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) dir = new File(ctx.getFilesDir(), "Downloads");
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建下载目录: " + dir);
                File f = uniqueFile(dir, clean);
                try (FileOutputStream fos = new FileOutputStream(f)) { fos.write(data); }
                where = f.getAbsolutePath();
            }
            return "{\"ok\":true,\"path\":" + JSONObject.quote(where) + "}";
        } catch (Throwable e) {
            return "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
        }
    }

    @JavascriptInterface
    public void openExternal(final String url) {
        main.post(() -> {
            try {
                String u = url == null ? "" : url.trim();
                if (!(u.startsWith("http://") || u.startsWith("https://"))) return;
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(u));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
            } catch (Exception e) {
                showToast("无法打开链接：" + e.getMessage());
            }
        });
    }

    @JavascriptInterface
    public void openStoreFolder(final String path) {
        main.post(() -> {
            String p = path == null ? "" : path;
            try {
                File dir = new File(p);
                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", dir);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "resource/folder");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
                showToast("存档目录：" + p);
            } catch (Exception e) {
                /* 没有支持 resource/folder 的文件管理器 / 路径不在可共享根内：把路径复制到剪贴板并提示 */
                try {
                    ClipboardManager cm = (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("InkLadder 存档目录", p));
                } catch (Exception ignored) {}
                showToast("存档目录（已复制路径）：" + p);
            }
        });
    }

    @JavascriptInterface
    public void toast(final String text) {
        main.post(() -> showToast(text));
    }

    private void showToast(String text) {
        try { Toast.makeText(ctx, text == null ? "" : text, Toast.LENGTH_SHORT).show(); } catch (Exception ignored) {}
    }

    public void shutdown() {
        main.post(() -> {
            currentId = null;
            if (tts != null) {
                try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {}
                tts = null;
            }
        });
    }
}