package com.inkladder.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Message;
import android.util.Log;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.DownloadListener;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.IOException;
import java.util.Locale;

/**
 * 墨阶 InkLadder — Android 壳（与 wpf/ 桌面壳、web/ 网页版共用同一套前端）。
 *  1) 启动内置 LocalServer（127.0.0.1:17890 起固定端口）→ 提供 assets/web 静态资源 + /__proxy + /__store；
 *  2) WebView 加载 http://127.0.0.1:端口/index.html（源稳定，localStorage / IndexedDB 跨重启保留）；
 *  3) 注入 window.InkLadderNative：系统 TTS、导出文件保存、打开外链、打开存档目录、返回键逐级收起。
 */
public class MainActivity extends Activity {
    private static final String TAG = "InkLadder";
    private static final int REQ_FILE = 1001;
    private static final int BG = 0xFF2C2C2A;
    private static final String DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    private WebView webView;
    private LocalServer server;
    private NativeBridge bridge;
    private ValueCallback<Uri[]> filePathCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        try {
            w.setStatusBarColor(BG);
            w.setNavigationBarColor(BG);
        } catch (Throwable ignored) {}

        bridge = new NativeBridge(this);

        try {
            server = new LocalServer(this, new LocalServer.Host() {
                @Override public void openFolder(String path) { bridge.openStoreFolder(path); }
                @Override public void log(String line) { Log.i(TAG, line); }
            });
        } catch (IOException e) {
            Log.e(TAG, "本地服务启动失败", e);
            Toast.makeText(this, "本地服务启动失败：" + e.getMessage(), Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        webView = new WebView(this);
        webView.setBackgroundColor(BG);
        webView.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        /* 让页面自带的 viewport meta（width=device-width）生效：布局宽度 = WebView 宽度（CSS px），
           窄屏/横屏下媒体查询与自适应布局才和桌面端浏览器一致 */
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setDatabaseEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(true);
        ws.setSupportMultipleWindows(true);
        ws.setJavaScriptCanOpenWindowsAutomatically(true);
        /* 固定桌面 Chrome UA：上游站点（如剑桥词典）返回桌面版页面，与桌面端一致；不影响页面自身 viewport/CSS */
        ws.setUserAgentString(DESKTOP_UA);

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            try { WebView.setWebContentsDebuggingEnabled(true); } catch (Throwable ignored) {}
        }

        webView.addJavascriptInterface(bridge, "InkLadderNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
                if (scheme.equals("about") || scheme.equals("data") || scheme.equals("blob") || scheme.equals("javascript")) return false;
                if (isLocal(uri)) return false;
                if (scheme.equals("http") || scheme.equals("https")) {
                    bridge.openExternal(uri.toString());
                    return true;
                }
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, uri);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                Log.i(TAG, "导航完成: " + url);
                view.postDelayed(() -> {
                    if (webView == null || isFinishing()) return;
                    view.evaluateJavascript(
                            "(function(){var d=document.documentElement;return JSON.stringify({boot:d.dataset.boot||'',stage:d.dataset.stage||''," +
                            "store:!!(window.IR&&IR.filestore&&IR.filestore.ready),platform:(window.IR&&IR.shell&&IR.shell.platform)||''});})()",
                            v -> Log.i(TAG, "启动自检: " + v));
                }, 3000);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.w(TAG, "WebView 渲染进程退出 didCrash=" + (detail != null && detail.didCrash()));
                try { recreate(); } catch (Exception ignored) {}
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    try { filePathCallback.onReceiveValue(null); } catch (Exception ignored) {}
                }
                filePathCallback = callback;
                try {
                    Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    startActivityForResult(Intent.createChooser(i, "选择文件"), REQ_FILE);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                /* window.open / target=_blank：不弹新窗口，转交系统浏览器打开 */
                final WebView temp = new WebView(MainActivity.this);
                try { temp.getSettings().setJavaScriptEnabled(false); } catch (Throwable ignored) {}
                temp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                        Uri u = request.getUrl();
                        if (u != null && u.getScheme() != null) {
                            String sc = u.getScheme().toLowerCase(Locale.ROOT);
                            if (sc.equals("http") || sc.equals("https")) bridge.openExternal(u.toString());
                        }
                        try { temp.destroy(); } catch (Exception ignored) {}
                        return true;
                    }
                });
                try {
                    WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                    transport.setWebView(temp);
                    resultMsg.sendToTarget();
                } catch (Exception e) {
                    try { temp.destroy(); } catch (Exception ignored) {}
                    return false;
                }
                return true;
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("墨阶 InkLadder")
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, (d, wh) -> result.confirm())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("墨阶 InkLadder")
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, (d, wh) -> result.confirm())
                        .setNegativeButton(android.R.string.cancel, (d, wh) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, final JsPromptResult result) {
                final EditText et = new EditText(MainActivity.this);
                et.setText(defaultValue == null ? "" : defaultValue);
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("墨阶 InkLadder")
                        .setMessage(message)
                        .setView(et)
                        .setPositiveButton(android.R.string.ok, (d, wh) -> result.confirm(et.getText().toString()))
                        .setNegativeButton(android.R.string.cancel, (d, wh) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                Log.d(TAG, "console: " + cm.message() + " @" + cm.sourceId() + ":" + cm.lineNumber());
                return true;
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url == null) return;
            if (url.startsWith("blob:")) {
                /* blob: 下载交给前端读出字节再走原生保存（导出 JSON/XLSX 本身已走 IR.shell 桥） */
                String js = "(function(){try{window.__inkNativeDownloadBlob&&window.__inkNativeDownloadBlob(" +
                        JSONObject.quote(url) + ",'download');}catch(e){}})()";
                webView.evaluateJavascript(js, null);
            } else if (url.startsWith("http://") || url.startsWith("https://")) {
                bridge.openExternal(url);
            }
        });

        setContentView(webView);
        webView.loadUrl("http://127.0.0.1:" + server.getPort() + "/index.html");
    }

    private boolean isLocal(Uri uri) {
        String host = uri.getHost();
        if (host == null) return false;
        boolean loop = host.equals("127.0.0.1") || host.equals("localhost");
        return loop && server != null && uri.getPort() == server.getPort();
    }

    /** 供 NativeBridge 调用：在主线程执行 JS（TTS 结束/错误事件回传）。 */
    public void evalJs(final String js) {
        runOnUiThread(() -> {
            if (webView != null) {
                try { webView.evaluateJavascript(js, null); } catch (Exception ignored) {}
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE) return;
        ValueCallback<Uri[]> cb = filePathCallback;
        filePathCallback = null;
        if (cb == null) return;
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                results = new Uri[n];
                for (int i = 0; i < n; i++) results[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                results = new Uri[] { data.getData() };
            }
        }
        cb.onReceiveValue(results);
    }

    @Override
    public void onBackPressed() {
        final WebView wv = webView;
        if (wv == null) {
            super.onBackPressed();
            return;
        }
        wv.evaluateJavascript(
                "(function(){try{return !!(window.__inkNativeBack&&window.__inkNativeBack());}catch(e){return false;}})()",
                value -> {
                    if (!"true".equals(value)) {
                        try { finish(); } catch (Exception ignored) {}
                    }
                });
    }

    @Override
    protected void onPause() {
        if (webView != null) { try { webView.onPause(); } catch (Exception ignored) {} }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) { try { webView.onResume(); } catch (Exception ignored) {} }
    }

    @Override
    protected void onDestroy() {
        if (filePathCallback != null) {
            try { filePathCallback.onReceiveValue(null); } catch (Exception ignored) {}
            filePathCallback = null;
        }
        if (webView != null) {
            try {
                webView.stopLoading();
                webView.loadUrl("about:blank");
                webView.destroy();
            } catch (Exception ignored) {}
            webView = null;
        }
        if (server != null) {
            try { server.close(); } catch (Exception ignored) {}
            server = null;
        }
        if (bridge != null) {
            bridge.shutdown();
            bridge = null;
        }
        super.onDestroy();
    }
}