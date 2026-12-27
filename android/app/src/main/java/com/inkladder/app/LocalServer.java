package com.inkladder.app;

import android.content.Context;
import android.net.Uri;
import android.os.Environment;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.SSLSocketFactory;

/**
 * 内置本地服务（Android 版）—— 与 wpf/LocalServer.cs 同一套端点与语义：
 *   静态前端：assets/web/**（由 Gradle 任务 syncWebAssets 从仓库 web/ 同步）
 *   翻译 / AI 转发：/__proxy?url=...（不限制域名，仅校验 http/https；支持 x-ink-proxy 代理头）
 *   磁盘存档：/__store/{ping,read,write,delete,list,open}
 *
 * 为什么用 127.0.0.1 的 HTTP 服务而不是 file:// 或 WebViewAssetLoader：
 *   1) 固定端口 → origin 稳定，localStorage / IndexedDB 跨重启保留（与桌面版 17890 一致）；
 *   2) Service Worker / Web Crypto / PDF Worker 都按标准 http 源行为工作；
 *   3) 前端一行不用改即可复用 web/ 的全部功能（/__proxy 绕开 CORS，/__store 落盘存档）。
 */
public final class LocalServer implements Closeable {
    private static final String TAG = "InkLadder";
    private static final int PREFERRED_PORT = 17890;
    private static final int MAX_HEADER = 64 * 1024;
    private static final int MAX_BODY = 128 * 1024 * 1024;
    private static final String CORS_HEADERS =
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, PATCH, HEAD, OPTIONS, MKCOL\r\n" +
            "Access-Control-Allow-Headers: authorization, content-type, x-ink-proxy, depth, destination\r\n" +
            "Access-Control-Max-Age: 600";
    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    public interface Host {
        void openFolder(String path);
        void log(String line);
    }

    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put(".html", "text/html; charset=utf-8");
        MIME.put(".js", "text/javascript; charset=utf-8");
        MIME.put(".mjs", "text/javascript; charset=utf-8");
        MIME.put(".css", "text/css; charset=utf-8");
        MIME.put(".json", "application/json; charset=utf-8");
        MIME.put(".txt", "text/plain; charset=utf-8");
        MIME.put(".xml", "application/xml; charset=utf-8");
        MIME.put(".png", "image/png");
        MIME.put(".jpg", "image/jpeg");
        MIME.put(".jpeg", "image/jpeg");
        MIME.put(".gif", "image/gif");
        MIME.put(".svg", "image/svg+xml");
        MIME.put(".webp", "image/webp");
        MIME.put(".ico", "image/x-icon");
        MIME.put(".woff", "font/woff");
        MIME.put(".woff2", "font/woff2");
        MIME.put(".ttf", "font/ttf");
        MIME.put(".pdf", "application/pdf");
        MIME.put(".epub", "application/epub+zip");
        MIME.put(".mobi", "application/octet-stream");
        MIME.put(".mp3", "audio/mpeg");
        MIME.put(".wasm", "application/wasm");
    }

    private final Context ctx;
    private final Host host;
    /* OAuth 网页登录回调暂存：外部浏览器 oauth-callback.html POST code，客户端轮询 GET 取回 */
    private static final Map<String, String> OAUTH_RESULTS = new ConcurrentHashMap<>();
    private ServerSocket listener;
    private final int port;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private volatile boolean closed = false;

    public LocalServer(Context ctx, Host host) throws IOException {
        this.ctx = ctx.getApplicationContext();
        this.host = host;
        ServerSocket ss = null;
        for (int p = PREFERRED_PORT; p < PREFERRED_PORT + 20 && ss == null; p++) {
            try {
                ServerSocket s = new ServerSocket();
                s.setReuseAddress(true);
                s.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), p), 64);
                ss = s;
            } catch (IOException ignored) { /* 端口占用，试下一个 */ }
        }
        if (ss == null) {
            ss = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
        }
        this.listener = ss;
        this.port = ss.getLocalPort();
        Thread accept = new Thread(this::acceptLoop, "ink-accept");
        accept.setDaemon(true);
        accept.start();
        log("本地服务已启动: http://127.0.0.1:" + port);
    }

    public int getPort() { return port; }

    private static void log(String s) { try { Log.i(TAG, s); } catch (Throwable ignored) {} }

    private void acceptLoop() {
        while (!closed) {
            try {
                Socket c = listener.accept();
                pool.execute(() -> handle(c));
            } catch (IOException e) {
                if (!closed) log("accept 结束: " + e.getMessage());
                break;
            }
        }
    }

    private static final class Req {
        String method = "GET";
        String path = "/";
        String query = "";
        final Map<String, String> headers = new LinkedHashMap<>();   /* 小写键 */
        byte[] body = new byte[0];
    }

    private void handle(Socket client) {
        try (Socket c = client) {
            c.setSoTimeout(60000);
            c.setTcpNoDelay(true);
            InputStream in = new BufferedInputStream(c.getInputStream(), 8192);
            OutputStream out = c.getOutputStream();
            Req req = readRequest(in);
            if (req == null) return;
            if (req.path.startsWith("/__proxy")) handleProxy(out, req);
            else if (req.path.startsWith("/__store")) handleStore(out, req);
            else if (req.path.startsWith("/__oauth")) handleOAuth(out, req);
            else serveStatic(out, req);
        } catch (Throwable e) {
            /* 连接异常（对端提前关闭等）：忽略；只在调试输出留痕 */
            log("handle 异常: " + e);
        }
    }

    /* ---------- 请求解析（极简 HTTP/1.1，每连接一个请求后关闭） ---------- */
    private static Req readRequest(InputStream in) throws IOException {
        ByteArrayOutputStream head = new ByteArrayOutputStream(1024);
        int state = 0, b;
        while (true) {
            b = in.read();
            if (b < 0) return null;
            head.write(b);
            if (state == 0 && b == '\r') state = 1;
            else if (state == 1 && b == '\n') state = 2;
            else if (state == 2 && b == '\r') state = 3;
            else if (state == 3 && b == '\n') break;
            else state = (b == '\r') ? 1 : 0;
            if (head.size() > MAX_HEADER) return null;
        }
        String text = new String(head.toByteArray(), StandardCharsets.UTF_8);
        String[] lines = text.split("\r\n");
        if (lines.length == 0) return null;
        String[] parts = lines[0].split(" ");
        if (parts.length < 2) return null;

        Req req = new Req();
        req.method = parts[0].toUpperCase(Locale.ROOT);
        String target = parts[1];
        int q = target.indexOf('?');
        req.path = q < 0 ? target : target.substring(0, q);
        req.query = q < 0 ? "" : target.substring(q + 1);

        for (int i = 1; i < lines.length; i++) {
            String line = lines[i];
            int c = line.indexOf(':');
            if (c <= 0) continue;
            req.headers.put(line.substring(0, c).trim().toLowerCase(Locale.ROOT), line.substring(c + 1).trim());
        }

        String cl = req.headers.get("content-length");
        if (cl != null) {
            try {
                int len = Integer.parseInt(cl.trim());
                if (len > 0 && len <= MAX_BODY) {
                    byte[] body = new byte[len];
                    int read = 0;
                    while (read < len) {
                        int n = in.read(body, read, len - read);
                        if (n <= 0) break;
                        read += n;
                    }
                    req.body = read < len ? java.util.Arrays.copyOf(body, read) : body;
                }
            } catch (NumberFormatException ignored) { /* 非法长度按空体处理 */ }
        }
        return req;
    }

    /* ---------- 响应 ---------- */
    private static void writeResponse(OutputStream out, int status, String reason, String contentType,
                                      byte[] body, String extraHeaders) throws IOException {
        writeResponse(out, status, reason, contentType, body, extraHeaders, false);
    }

    private static void writeResponse(OutputStream out, int status, String reason, String contentType,
                                      byte[] body, String extraHeaders, boolean headOnly) throws IOException {
        if (body == null) body = new byte[0];
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
        sb.append("Content-Type: ").append(contentType).append("\r\n");
        sb.append("Content-Length: ").append(body.length).append("\r\n");
        sb.append("Connection: close\r\n");
        if (extraHeaders != null && !extraHeaders.isEmpty()) sb.append(extraHeaders).append("\r\n");
        sb.append("\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        if (!headOnly && body.length > 0) out.write(body);
        out.flush();
    }

    private static void json(OutputStream out, int status, String json) throws IOException {
        writeResponse(out, status, "OK", "application/json; charset=utf-8",
                json.getBytes(StandardCharsets.UTF_8),
                "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *");
    }

    private static String jsonStr(String s) {
        if (s == null) return "\"\"";
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) sb.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        return sb.append('"').toString();
    }

    private static String jsonArray(List<String> items) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < items.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append(jsonStr(items.get(i)));
        }
        return sb.append(']').toString();
    }

    private static String getQuery(String query, String key) {
        if (query == null) return null;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            if (!pair.substring(0, eq).equalsIgnoreCase(key)) continue;
            try {
                return URLDecoder.decode(pair.substring(eq + 1).replace("+", "%2B"), "UTF-8");
            } catch (Exception e) {
                return pair.substring(eq + 1);
            }
        }
        return null;
    }

    private static byte[] readAll(InputStream is) throws IOException {
        if (is == null) return null;
        ByteArrayOutputStream bos = new ByteArrayOutputStream(8192);
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        return bos.toByteArray();
    }

    /* ---------- OAuth 网页登录回调暂存（/__oauth） ---------- */
    private void handleOAuth(OutputStream out, Req req) throws IOException {
        if ("OPTIONS".equals(req.method)) {
            writeResponse(out, 204, "No Content", "text/plain; charset=utf-8",
                    new byte[0], CORS_HEADERS);
            return;
        }
        if ("POST".equals(req.method)) {
            String raw = new String(req.body, StandardCharsets.UTF_8);
            Matcher m = Pattern.compile("\"state\"\\s*:\\s*\"([^\"]+)\"").matcher(raw);
            if (!m.find() || m.group(1).trim().isEmpty()) {
                json(out, 400, "{\"ok\":false,\"error\":\"缺少 state\"}");
                return;
            }
            String state = m.group(1);
            if (OAUTH_RESULTS.size() > 32) {
                int n = 0;
                for (String k : OAUTH_RESULTS.keySet()) {
                    if (n++ >= 16) break;
                    OAUTH_RESULTS.remove(k);
                }
            }
            OAUTH_RESULTS.put(state, raw);
            json(out, 200, "{\"ok\":true}");
            return;
        }
        String state = getQuery(req.query, "state");
        String stored = (state != null && !state.trim().isEmpty()) ? OAUTH_RESULTS.get(state.trim()) : null;
        if (stored != null) {
            writeResponse(out, 200, "OK", "application/json; charset=utf-8",
                    stored.getBytes(StandardCharsets.UTF_8), CORS_HEADERS);
            return;
        }
        writeResponse(out, 200, "OK", "application/json; charset=utf-8",
                "{\"pending\":true}".getBytes(StandardCharsets.UTF_8), CORS_HEADERS);
    }

    /* ---------- 静态文件（APK assets/web/**） ---------- */
    private void serveStatic(OutputStream out, Req req) throws IOException {
        if (!"GET".equals(req.method) && !"HEAD".equals(req.method)) {
            writeResponse(out, 405, "Method Not Allowed", "text/plain; charset=utf-8",
                    "405".getBytes(StandardCharsets.UTF_8), null);
            return;
        }
        String rel = Uri.decode(req.path);
        if (rel == null || rel.isEmpty() || rel.equals("/")) rel = "/index.html";
        rel = rel.replace('\\', '/');
        while (rel.startsWith("/")) rel = rel.substring(1);

        if (rel.contains("..")) {
            writeResponse(out, 404, "Not Found", "text/plain; charset=utf-8",
                    "404".getBytes(StandardCharsets.UTF_8), null);
            return;
        }

        byte[] body = null;
        try (InputStream is = ctx.getAssets().open("web/" + rel)) {
            body = readAll(is);
        } catch (IOException ignored) { /* 不存在 → 404 */ }

        if (body == null) {
            writeResponse(out, 404, "Not Found", "text/plain; charset=utf-8",
                    ("404 Not Found: " + rel).getBytes(StandardCharsets.UTF_8), null);
            return;
        }

        String ext = "";
        int dot = rel.lastIndexOf('.');
        if (dot >= 0) ext = rel.substring(dot).toLowerCase(Locale.ROOT);
        String ct = MIME.get(ext);
        if (ct == null) ct = "application/octet-stream";
        writeResponse(out, 200, "OK", ct, body,
                "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *", "HEAD".equals(req.method));
    }

    /* ---------- 磁盘存档（/__store/*） ---------- */
    private File defaultStoreRoot() {
        File base = ctx.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
        if (base == null) base = ctx.getFilesDir();
        File neu = new File(base, "InkLadder");
        File old = new File(base, "InkRead");
        if (!neu.exists() && old.exists()) {
            if (!old.renameTo(neu)) return old;
        }
        return neu;
    }

    private File resolveRoot(String rootArg) throws IOException {
        File dir;
        if (rootArg == null || rootArg.trim().isEmpty()) dir = defaultStoreRoot();
        else dir = new File(rootArg.trim().replace("\"", ""));
        dir = dir.getCanonicalFile();
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("目录不可创建: " + dir.getAbsolutePath());
        if (!dir.isDirectory() || !dir.canWrite()) throw new IOException("目录不可写: " + dir.getAbsolutePath());
        return dir;
    }

    private static String safeRelPath(String rel) {
        if (rel == null || rel.isEmpty()) return null;
        String r = Uri.decode(rel);
        if (r == null) return null;
        r = r.replace('\\', '/');
        while (r.startsWith("/")) r = r.substring(1);
        if (r.isEmpty() || r.contains("..")) return null;
        if (r.length() > 1 && r.charAt(1) == ':') return null;
        return r;
    }

    private void handleStore(OutputStream out, Req req) throws IOException {
        String action = req.path.length() > "/__store".length()
                ? req.path.substring("/__store".length()).replaceAll("^/+|/+$", "").toLowerCase(Locale.ROOT) : "";
        String rootArg = getQuery(req.query, "root");
        File root;
        try {
            root = resolveRoot(rootArg);
        } catch (Exception e) {
            json(out, 400, "{\"ok\":false,\"error\":" + jsonStr("存档目录不可用: " + e.getMessage()) + "}");
            return;
        }

        switch (action) {
            case "ping":
                json(out, 200, "{\"store\":1,\"root\":" + jsonStr(root.getAbsolutePath()) + "}");
                return;

            case "open":
                if (host != null) host.openFolder(root.getAbsolutePath());
                json(out, 200, "{\"ok\":true,\"root\":" + jsonStr(root.getAbsolutePath()) + "}");
                return;

            case "read": {
                String rel = safeRelPath(getQuery(req.query, "path"));
                if (rel == null) { json(out, 400, "{\"ok\":false,\"error\":\"path 非法\"}"); return; }
                File full = new File(root, rel);
                if (!full.isFile()) { json(out, 404, "{\"ok\":false,\"error\":\"文件不存在\"}"); return; }
                byte[] body = readFile(full);
                writeResponse(out, 200, "OK", "application/json; charset=utf-8", body,
                        "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *");
                return;
            }

            case "write": {
                String rel = safeRelPath(getQuery(req.query, "path"));
                if (rel == null) { json(out, 400, "{\"ok\":false,\"error\":\"path 非法\"}"); return; }
                File full = new File(root, rel);
                File parent = full.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                try (FileOutputStream fos = new FileOutputStream(full)) {
                    fos.write(req.body == null ? new byte[0] : req.body);
                }
                json(out, 200, "{\"ok\":true,\"file\":" + jsonStr(full.getAbsolutePath()) + ",\"bytes\":" +
                        (req.body == null ? 0 : req.body.length) + "}");
                return;
            }

            case "delete": {
                String rel = safeRelPath(getQuery(req.query, "path"));
                if (rel == null) { json(out, 400, "{\"ok\":false,\"error\":\"path 非法\"}"); return; }
                File full = new File(root, rel);
                boolean deleted = full.isFile() && full.delete();
                json(out, 200, "{\"ok\":true,\"deleted\":" + (deleted ? "true" : "false") + "}");
                return;
            }

            case "list": {
                String rel = safeRelPath(getQuery(req.query, "path"));
                if (rel == null) { json(out, 400, "{\"ok\":false,\"error\":\"path 非法\"}"); return; }
                File dir = new File(root, rel);
                if (!dir.isDirectory()) { json(out, 200, "{\"ok\":true,\"files\":[]}"); return; }
                List<String> names = new ArrayList<>();
                File[] files = dir.listFiles();
                if (files != null) for (File f : files) if (f.isFile()) names.add(f.getName());
                json(out, 200, "{\"ok\":true,\"files\":" + jsonArray(names) + "}");
                return;
            }

            default:
                json(out, 404, "{\"ok\":false,\"error\":\"未知的存档操作\"}");
        }
    }

    private static byte[] readFile(File f) throws IOException {
        try (InputStream is = new java.io.FileInputStream(f)) { return readAll(is); }
    }

    /* ---------- 翻译 / AI 转发（/__proxy?url=...，与 wpf/LocalServer.cs 等价） ---------- */
    private static boolean skipHeader(String k) {
        k = k.toLowerCase(Locale.ROOT);
        return k.equals("host") || k.equals("content-length") || k.equals("content-type")
                || k.equals("connection") || k.equals("accept-encoding") || k.equals("origin")
                || k.equals("referer") || k.equals("accept") || k.equals("accept-language")
                || k.startsWith("sec-") || k.startsWith("x-ink");
    }

    private static Proxy makeProxy(String proxyUrl) {
        if (proxyUrl == null || proxyUrl.trim().isEmpty()) return null;
        try {
            String t = proxyUrl.trim();
            if (!t.contains("://")) t = "http://" + t;
            URL u = new URL(t);
            String p = u.getProtocol().toLowerCase(Locale.ROOT);
            int port = u.getPort() > 0 ? u.getPort() : (u.getDefaultPort() > 0 ? u.getDefaultPort() : 8080);
            if (p.startsWith("socks")) {
                return new Proxy(Proxy.Type.SOCKS, InetSocketAddress.createUnresolved(u.getHost(), port));
            }
            return new Proxy(Proxy.Type.HTTP, InetSocketAddress.createUnresolved(u.getHost(), port));
        } catch (Exception e) {
            return null;
        }
    }

    private void handleProxy(OutputStream out, Req req) throws IOException {
        if ("OPTIONS".equals(req.method)) {
            writeResponse(out, 204, "No Content", "text/plain; charset=utf-8", new byte[0], CORS_HEADERS);
            return;
        }
        if (req.query.toLowerCase(Locale.ROOT).contains("ping=1")) {
            writeResponse(out, 200, "OK", "application/json; charset=utf-8",
                    "{\"inkproxy\":1}".getBytes(StandardCharsets.UTF_8), CORS_HEADERS);
            return;
        }
        String target = getQuery(req.query, "url");
        URL url = null;
        try {
            if (target != null && !target.isEmpty()) {
                URL t = new URL(target);
                String sc = t.getProtocol().toLowerCase(Locale.ROOT);
                if (sc.equals("http") || sc.equals("https")) url = t;
            }
        } catch (Exception ignored) { url = null; }
        if (url == null) {
            writeResponse(out, 403, "Forbidden", "application/json; charset=utf-8",
                    "{\"error\":\"url 缺失或格式非法（仅支持 http/https）\"}".getBytes(StandardCharsets.UTF_8), CORS_HEADERS);
            return;
        }

        String proxyUrl = req.headers.get("x-ink-proxy");
        Proxy proxy = makeProxy(proxyUrl);

        try {
            String method = req.method == null ? "GET" : req.method.toUpperCase(Locale.ROOT);
            byte[] body = (req.body != null && req.body.length > 0 && !"GET".equals(method) && !"HEAD".equals(method)) ? req.body : null;
            String contentType = req.headers.get("content-type");

            /* HttpURLConnection 只支持标准方法，WebDAV 的 MKCOL 等走手写 HTTP 小通道 */
            if (!isHttpUrlConnectionMethod(method)) {
                if (proxy != null) {
                    /* 走代理时不方便开 CONNECT 隧道：回 501，让前端跳过建目录、直接 PUT（目录存在即可用） */
                    writeResponse(out, 501, "Not Implemented", "application/json; charset=utf-8",
                            "{\"error\":\"当前网络代理下无法自动创建远程目录，请先在网盘里新建文件夹\"}".getBytes(StandardCharsets.UTF_8), CORS_HEADERS);
                    return;
                }
                rawProxyRequest(out, url, method, body, contentType, req.headers);
                return;
            }

            HttpURLConnection conn = null;
            for (int hop = 0; hop < 6; hop++) {
                conn = (proxy != null) ? (HttpURLConnection) url.openConnection(proxy) : (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(25000);
                conn.setUseCaches(false);
                conn.setRequestMethod(method);
                boolean hasUa = false;
                for (Map.Entry<String, String> e : req.headers.entrySet()) {
                    String k = e.getKey();
                    if (skipHeader(k)) continue;
                    if (k.equals("user-agent")) hasUa = true;
                    conn.setRequestProperty(k, e.getValue());
                }
                if (!hasUa) conn.setRequestProperty("User-Agent", DEFAULT_UA);
                /* HttpURLConnection 默认会带 text/html 的 Accept，统一成浏览器 fetch 的 * / * */
                conn.setRequestProperty("Accept", "*/*");
                if (body != null) {
                    conn.setDoOutput(true);
                    if (contentType != null) conn.setRequestProperty("Content-Type", contentType);
                    conn.setFixedLengthStreamingMode(body.length);
                    try (OutputStream os = conn.getOutputStream()) { os.write(body); }
                }
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) break;
                    URL next = new URL(url, loc);
                    String nsc = next.getProtocol().toLowerCase(Locale.ROOT);
                    if (!nsc.equals("http") && !nsc.equals("https")) break;
                    if ((code == 301 || code == 302 || code == 303) && !"GET".equals(method) && !"HEAD".equals(method)) {
                        method = "GET";
                        body = null;
                    }
                    url = next;
                    continue;
                }

                String respCt = conn.getContentType();
                byte[] respBody = null;
                if (code != 204 && code != 205) {
                    InputStream is = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    respBody = readAll(is);
                }
                if (respBody != null && respBody.length > 0 && respCt != null
                        && respCt.toLowerCase(Locale.ROOT).contains("text/html")
                        && url.getHost() != null && url.getHost().toLowerCase(Locale.ROOT).equals("dictionary.cambridge.org")) {
                    respBody = prepareEmbeddedPage(new String(respBody, StandardCharsets.UTF_8), url.getHost())
                            .getBytes(StandardCharsets.UTF_8);
                    respCt = "text/html; charset=utf-8";
                }
                conn.disconnect();
                writeResponse(out, code, "OK",
                        (respCt == null || respCt.isEmpty()) ? "application/json; charset=utf-8" : respCt,
                        respBody, CORS_HEADERS);
                return;
            }
            if (conn != null) conn.disconnect();
            /* 重定向异常：不写响应直接断开（与 WPF 壳一致，前端 fetch 会得到网络错误） */
        } catch (Throwable e) {
            log("转发失败: " + url + " → " + e);
            /* 不写响应直接关闭连接（与前端的错误提示约定一致） */
        }
    }

    private static boolean isHttpUrlConnectionMethod(String m) {
        return "GET".equals(m) || "POST".equals(m) || "HEAD".equals(m) || "OPTIONS".equals(m)
                || "PUT".equals(m) || "DELETE".equals(m) || "TRACE".equals(m);
    }

    /* 原生不支持的方法（如 WebDAV MKCOL）：用普通 / TLS Socket 直接发 HTTP/1.1，读完即以 Connection: close 关闭 */
    private void rawProxyRequest(OutputStream out, URL url, String method, byte[] body,
                                 String contentType, Map<String, String> headers) throws IOException {
        String scheme = url.getProtocol().toLowerCase(Locale.ROOT);
        String host = url.getHost();
        int port = url.getPort() > 0 ? url.getPort() : ("https".equals(scheme) ? 443 : 80);
        String path = url.getFile();
        if (path == null || path.isEmpty()) path = "/";
        boolean defaultPort = ("https".equals(scheme) && port == 443) || ("http".equals(scheme) && port == 80);
        StringBuilder sb = new StringBuilder();
        sb.append(method).append(' ').append(path).append(" HTTP/1.1\r\n");
        sb.append("Host: ").append(host).append(defaultPort ? "" : (":" + port)).append("\r\n");
        sb.append("Connection: close\r\n");
        boolean hasUa = false;
        if (headers != null) {
            for (Map.Entry<String, String> e : headers.entrySet()) {
                String k = e.getKey();
                String lk = k.toLowerCase(Locale.ROOT);
                if (skipHeader(k) || "content-type".equals(lk)) continue;
                if ("user-agent".equals(lk)) hasUa = true;
                sb.append(k).append(": ").append(e.getValue()).append("\r\n");
            }
        }
        if (!hasUa) sb.append("User-Agent: ").append(DEFAULT_UA).append("\r\n");
        sb.append("Accept: */*\r\n");
        if (body != null && body.length > 0) {
            if (contentType != null && !contentType.isEmpty()) sb.append("Content-Type: ").append(contentType).append("\r\n");
            sb.append("Content-Length: ").append(body.length).append("\r\n");
        } else if ("PUT".equals(method) || "POST".equals(method) || "MKCOL".equals(method)) {
            sb.append("Content-Length: 0\r\n");
        }
        sb.append("\r\n");

        Socket sock = new Socket();
        int status = 502;
        String respCt = "application/json; charset=utf-8";
        byte[] respBody = new byte[0];
        try {
            sock.connect(new InetSocketAddress(host, port), 15000);
            sock.setSoTimeout(25000);
            Socket io = "https".equals(scheme)
                    ? ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(sock, host, port, true)
                    : sock;
            OutputStream os = io.getOutputStream();
            os.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            if (body != null && body.length > 0) os.write(body);
            os.flush();
            byte[] raw = readAll(io.getInputStream());
            if (raw == null) raw = new byte[0];
            int sep = -1;
            for (int i = 0; i + 3 < raw.length; i++) {
                if (raw[i] == '\r' && raw[i + 1] == '\n' && raw[i + 2] == '\r' && raw[i + 3] == '\n') { sep = i; break; }
            }
            String headTxt = new String(raw, 0, sep >= 0 ? sep : raw.length, StandardCharsets.ISO_8859_1);
            String[] lines = headTxt.split("\r\n");
            if (lines.length > 0) {
                String[] ps = lines[0].split(" ");
                if (ps.length >= 2) {
                    try { status = Integer.parseInt(ps[1].trim()); } catch (Exception ignored) { }
                }
            }
            for (int i = 1; i < lines.length; i++) {
                int c = lines[i].indexOf(':');
                if (c <= 0) continue;
                if ("content-type".equals(lines[i].substring(0, c).trim().toLowerCase(Locale.ROOT))) {
                    respCt = lines[i].substring(c + 1).trim();
                }
            }
            if (sep >= 0 && raw.length > sep + 4 && status != 204 && status != 205) {
                byte[] b = new byte[raw.length - sep - 4];
                System.arraycopy(raw, sep + 4, b, 0, b.length);
                respBody = b;
            }
        } finally {
            try { sock.close(); } catch (Exception ignored) { }
        }
        writeResponse(out, status, "OK", respCt, respBody, CORS_HEADERS);
    }

    /* ---------- 内嵌第三方页面预处理（剑桥词典小窗；与 wpf/LocalServer.cs / web/tools/serve.py 等价） ---------- */
    private static final Pattern ROOT_ATTR_RE = Pattern.compile("(?i)\\b(href|src)\\s*=\\s*([\"'])(/[^\"']*)");
    private static final Pattern ROOT_URL_RE = Pattern.compile("(?i)url\\(\\s*([\"']?)/(?!/)");
    private static final Pattern AD_ATTR_RE = Pattern.compile("(?i)\\b(src|href)\\s*=\\s*([\"'])(https?://[^\"']*)\\2");
    private static final Pattern HEAD_RE = Pattern.compile("(?i)<head\\b[^>]*>");
    private static final String[] AD_HOSTS = { "html-load.com", "polarbyte.com" };

    private static String rewriteRootRelative(String html, String host) {
        String b = "https://" + host;
        Matcher m = ROOT_ATTR_RE.matcher(html);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String rep = m.group(3).startsWith("//") ? m.group(0)
                    : m.group(1) + "=" + m.group(2) + b + m.group(3) + m.group(2);
            m.appendReplacement(sb, Matcher.quoteReplacement(rep));
        }
        m.appendTail(sb);
        html = sb.toString();
        m = ROOT_URL_RE.matcher(html);
        sb = new StringBuffer();
        while (m.find()) {
            m.appendReplacement(sb, Matcher.quoteReplacement("url(" + m.group(1) + b + "/"));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static boolean isAdHost(String urlStr) {
        try {
            String h = new URL(urlStr).getHost().toLowerCase(Locale.ROOT);
            for (String b : AD_HOSTS) if (h.equals(b) || h.endsWith("." + b)) return true;
        } catch (Exception ignored) {}
        return false;
    }

    private static String stripAdDetect(String html) {
        Matcher m = AD_ATTR_RE.matcher(html);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String urlStr = m.group(3);
            String rep = isAdHost(urlStr)
                    ? "data-inkread-blocked=" + m.group(2) + urlStr + m.group(2)
                    : m.group(0);
            m.appendReplacement(sb, Matcher.quoteReplacement(rep));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static final String AD_DEFUSER_JS =
            "(function(){\n" +
            "function shimStorage(name){try{void window[name];return;}catch(e){}\n" +
            "try{var m={};var api={getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null;},\n" +
            "setItem:function(k,v){m[String(k)]=String(v);},removeItem:function(k){delete m[String(k)];},\n" +
            "clear:function(){m={};},key:function(i){return Object.keys(m)[i]||null;}};\n" +
            "Object.defineProperty(api,'length',{get:function(){return Object.keys(m).length;}});\n" +
            "Object.defineProperty(window,name,{get:function(){return api;},configurable:true});}catch(e){}}\n" +
            "shimStorage('localStorage');shimStorage('sessionStorage');\n" +
            "try{void document.cookie;}catch(e){try{Object.defineProperty(document,'cookie',{get:function(){return '';},set:function(){},configurable:true});}catch(e2){}}\n" +
            "var WALL_TEXT=/允许广告|本站依靠广告收入|允许我们显示广告|allow ads on|ad block|adblock detected|广告拦截/i;\n" +
            "function isWall(el){var t=(el.innerText||'').trim();if(!t||t.length>600||!WALL_TEXT.test(t))return false;\n" +
            "var cs=window.getComputedStyle?getComputedStyle(el):null;var pos=cs?cs.position:'';var z=cs?parseInt(cs.zIndex||'0',10):0;\n" +
            "var r=el.getBoundingClientRect();var covers=r.width*r.height>innerWidth*innerHeight*0.25;\n" +
            "return covers||((pos==='fixed'||pos==='absolute')&&z>=50);}\n" +
            "function sweep(){var list=document.querySelectorAll('div,section,aside,dialog,main');\n" +
            "for(var i=0;i<list.length;i++){if(isWall(list[i])){try{list[i].remove();}catch(e){list[i].style.display='none';}\n" +
            "try{if(document.body&&(document.body.style.overflow==='hidden'||document.body.style.overflowY==='hidden')){document.body.style.overflow='';document.body.style.overflowY='';}\n" +
            "if(document.documentElement&&document.documentElement.style.overflow==='hidden'){document.documentElement.style.overflow='';}}catch(e){}}}}\n" +
            "var n=0;var iv=setInterval(function(){sweep();if(++n>40)clearInterval(iv);},1000);\n" +
            "try{document.addEventListener('DOMContentLoaded',sweep);}catch(e){}sweep();})();";

    private static String prepareEmbeddedPage(String html, String host) {
        String out = stripAdDetect(rewriteRootRelative(html, host));
        String block = "<script data-inkread=\"defuser\">" + AD_DEFUSER_JS + "</script>";
        Matcher m = HEAD_RE.matcher(out);
        if (m.find()) return out.substring(0, m.end()) + block + out.substring(m.end());
        return block + out;
    }

    @Override
    public void close() {
        closed = true;
        try { if (listener != null) listener.close(); } catch (Exception ignored) {}
        pool.shutdownNow();
    }
}