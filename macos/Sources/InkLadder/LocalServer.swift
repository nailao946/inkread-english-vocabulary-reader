import Foundation
import Darwin
import CFNetwork

/// 内置本地服务（macOS 版）—— 与 wpf/LocalServer.cs、android/.../LocalServer.java 同一套端点与语义：
///   静态前端：Bundle 内 Resources/web/**（build.sh 从仓库 web/ 同步）
///   翻译 / AI 转发：/__proxy?url=...（不限制域名，仅校验 http/https；支持 x-ink-proxy 代理头）
///   磁盘存档：/__store/{ping,read,write,delete,list,open}（默认 ~/Documents/InkLadder）
///
/// 固定 127.0.0.1:17890 起端口 → origin 稳定，localStorage / IndexedDB 跨重启保留。
final class LocalServer {
    typealias OpenFolderHandler = (String) -> Void

    private struct Req {
        var method = "GET"
        var path = "/"
        var query = ""
        var headers: [String: String] = [:]     // 小写键
        var body = Data()
    }

    private struct Response {
        var status: Int
        var contentType: String
        var body: Data
        var headers: String = ""
    }

    private let webRoot: URL
    private let defaultStoreRoot: URL
    private let onOpenFolder: OpenFolderHandler
    private let log: (String) -> Void
    private let queue = DispatchQueue(label: "com.inkladder.server", attributes: .concurrent)
    private var listenFd: Int32 = -1
    private(set) var port: UInt16 = 0
    private var stopped = false
    private let oauthLock = NSLock()
    private var oauthResults: [String: String] = [:]

    private static let preferredPort: UInt16 = 17890
    private static let corsHeaders =
        "Access-Control-Allow-Origin: *\r\n" +
        "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, PATCH, HEAD, OPTIONS, MKCOL\r\n" +
        "Access-Control-Allow-Headers: authorization, content-type, x-ink-proxy, depth, destination\r\n" +
        "Access-Control-Max-Age: 600"
    private static let defaultUA =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

    init(webRoot: URL, defaultStoreRoot: URL,
         onOpenFolder: @escaping OpenFolderHandler,
         log: @escaping (String) -> Void) throws {
        self.webRoot = webRoot
        self.defaultStoreRoot = defaultStoreRoot
        self.onOpenFolder = onOpenFolder
        self.log = log

        var boundFd: Int32 = -1
        var boundPort: UInt16 = 0
        for p in LocalServer.preferredPort..<(LocalServer.preferredPort + 20) {
            if let fd = LocalServer.bindLoopback(port: p) {
                boundFd = fd
                boundPort = p
                break
            }
        }
        if boundFd < 0, let fd = LocalServer.bindLoopback(port: 0) {
            boundFd = fd
            var addr = sockaddr_in()
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            let rc = withUnsafeMutablePointer(to: &addr) { p in
                p.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) }
            }
            if rc == 0 { boundPort = UInt16(bigEndian: addr.sin_port) }
        }
        guard boundFd >= 0 else {
            throw NSError(domain: "InkLadder", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: "无法绑定 127.0.0.1 本地端口"])
        }
        self.listenFd = boundFd
        self.port = boundPort

        queue.async { [weak self] in self?.acceptLoop() }
        log("本地服务已启动: http://127.0.0.1:\(port)")
    }

    func close() {
        stopped = true
        if listenFd >= 0 {
            Darwin.close(listenFd)
            listenFd = -1
        }
    }

    // MARK: - 监听与连接

    private static func bindLoopback(port: UInt16) -> Int32? {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        if fd < 0 { return nil }
        var on: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let rc = withUnsafePointer(to: &addr) { p in
            p.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        if rc != 0 { Darwin.close(fd); return nil }
        if listen(fd, 64) != 0 { Darwin.close(fd); return nil }
        return fd
    }

    private func acceptLoop() {
        while !stopped {
            var addr = sockaddr_in()
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            let cfd = withUnsafeMutablePointer(to: &addr) { p in
                p.withMemoryRebound(to: sockaddr.self, capacity: 1) { accept(listenFd, $0, &len) }
            }
            if cfd < 0 {
                if errno == EINTR { continue }
                break
            }
            queue.async { [weak self] in self?.handle(fd: cfd) }
        }
    }

    private func handle(fd: Int32) {
        defer { Darwin.close(fd) }
        var tv = timeval(tv_sec: 60, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        var on: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))

        guard let req = readRequest(fd: fd) else { return }
        if req.path.hasPrefix("/__proxy") {
            if let res = handleProxy(req) {
                writeResponse(fd: fd, res, headOnly: req.method == "HEAD")
            }
            /* 转发失败返回 nil：不写响应直接断开（与 WPF / Android 壳一致） */
        } else if req.path.hasPrefix("/__store") {
            writeResponse(fd: fd, handleStore(req), headOnly: req.method == "HEAD")
        } else if req.path.hasPrefix("/__oauth") {
            writeResponse(fd: fd, handleOAuth(req), headOnly: req.method == "HEAD")
        } else {
            writeResponse(fd: fd, serveStatic(req), headOnly: req.method == "HEAD")
        }
    }

    private func recvSome(_ fd: Int32, _ buf: inout [UInt8]) -> Int {
        var tmp = [UInt8](repeating: 0, count: 16384)
        let n = recv(fd, &tmp, tmp.count, 0)
        if n > 0 { buf.append(contentsOf: tmp[0..<n]) }
        return n
    }

    private func readRequest(fd: Int32) -> Req? {
        var buf: [UInt8] = []
        var headerEnd = -1
        while headerEnd < 0 {
            if buf.count > 64 * 1024 { return nil }
            if recvSome(fd, &buf) <= 0 { return nil }
            headerEnd = LocalServer.findHeaderEnd(buf)
        }
        let head = String(decoding: buf[0..<headerEnd], as: UTF8.self)
        let lines = head.components(separatedBy: "\r\n")
        guard let first = lines.first else { return nil }
        let parts = first.split(separator: " ")
        guard parts.count >= 2 else { return nil }

        var req = Req()
        req.method = String(parts[0]).uppercased()
        let target = String(parts[1])
        if let q = target.firstIndex(of: "?") {
            req.path = String(target[..<q])
            req.query = String(target[target.index(after: q)...])
        } else {
            req.path = target
        }

        for line in lines.dropFirst() {
            guard let c = line.firstIndex(of: ":") else { continue }
            let k = String(line[..<c]).trimmingCharacters(in: .whitespaces).lowercased()
            let v = String(line[line.index(after: c)...]).trimmingCharacters(in: .whitespaces)
            req.headers[k] = v
        }

        var cl = 0
        if let s = req.headers["content-length"], let n = Int(s) {
            cl = min(max(n, 0), 128 * 1024 * 1024)
        }
        let bodyStart = headerEnd + 4
        while buf.count < bodyStart + cl {
            if recvSome(fd, &buf) <= 0 { break }
        }
        if cl > 0 && buf.count > bodyStart {
            req.body = Data(buf[bodyStart..<min(buf.count, bodyStart + cl)])
        }
        return req
    }

    private static func findHeaderEnd(_ buf: [UInt8]) -> Int {
        if buf.count < 4 { return -1 }
        var i = 0
        while i + 3 < buf.count {
            if buf[i] == 13 && buf[i + 1] == 10 && buf[i + 2] == 13 && buf[i + 3] == 10 { return i }
            i += 1
        }
        return -1
    }

    // MARK: - 响应写出

    private static func reason(_ status: Int) -> String {
        switch status {
        case 200: return "OK"
        case 204: return "No Content"
        case 400: return "Bad Request"
        case 403: return "Forbidden"
        case 404: return "Not Found"
        case 405: return "Method Not Allowed"
        default: return status >= 500 ? "Bad Gateway" : "OK"
        }
    }

    private func writeResponse(fd: Int32, _ res: Response, headOnly: Bool) {
        var head = "HTTP/1.1 \(res.status) \(LocalServer.reason(res.status))\r\n"
        head += "Content-Type: \(res.contentType)\r\n"
        head += "Content-Length: \(res.body.count)\r\n"
        head += "Connection: close\r\n"
        if !res.headers.isEmpty { head += res.headers + "\r\n" }
        head += "\r\n"
        sendAll(fd, Array(head.utf8))
        if !headOnly && !res.body.isEmpty { sendAll(fd, [UInt8](res.body)) }
    }

    private func sendAll(_ fd: Int32, _ bytes: [UInt8]) {
        bytes.withUnsafeBytes { raw in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return }
            var off = 0
            while off < bytes.count {
                let n = send(fd, base + off, bytes.count - off, 0)
                if n <= 0 { break }
                off += n
            }
        }
    }

    private func jsonResponse(_ obj: [String: Any], status: Int = 200, cors: Bool = false) -> Response {
        let data = (try? JSONSerialization.data(withJSONObject: obj, options: [])) ?? Data("{}".utf8)
        let headers = "Cache-Control: no-store\r\n" + (cors ? "Access-Control-Allow-Origin: *" : "")
        return Response(status: status, contentType: "application/json; charset=utf-8", body: data, headers: headers)
    }

    // MARK: - 静态文件（Bundle Resources/web）

    private static let mimeMap: [String: String] = [
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".txt": "text/plain; charset=utf-8",
        ".xml": "application/xml; charset=utf-8",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".svg": "image/svg+xml",
        ".webp": "image/webp",
        ".ico": "image/x-icon",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
        ".ttf": "font/ttf",
        ".pdf": "application/pdf",
        ".epub": "application/epub+zip",
        ".mobi": "application/octet-stream",
        ".mp3": "audio/mpeg",
        ".wasm": "application/wasm"
    ]

    private func serveStatic(_ req: Req) -> Response {
        guard req.method == "GET" || req.method == "HEAD" else {
            return Response(status: 405, contentType: "text/plain; charset=utf-8", body: Data("405".utf8))
        }
        var rel = req.path.removingPercentEncoding ?? req.path
        if rel.isEmpty || rel == "/" { rel = "/index.html" }
        rel = rel.replacingOccurrences(of: "\\", with: "/")
        while rel.hasPrefix("/") { rel.removeFirst() }
        if rel.isEmpty || rel.contains("..") {
            return Response(status: 404, contentType: "text/plain; charset=utf-8", body: Data("404".utf8))
        }
        let fileURL = webRoot.appendingPathComponent(rel)
        guard let data = try? Data(contentsOf: fileURL) else {
            return Response(status: 404, contentType: "text/plain; charset=utf-8",
                            body: Data("404 Not Found: \(rel)".utf8))
        }
        let ext = (rel as NSString).pathExtension.lowercased()
        let ct = LocalServer.mimeMap["." + ext] ?? "application/octet-stream"
        return Response(status: 200, contentType: ct, body: data,
                        headers: "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *")
    }

    // MARK: - 磁盘存档（/__store/*）

    private func resolveRoot(_ rootArg: String?) throws -> URL {
        let fm = FileManager.default
        let dir: URL
        if let a = rootArg?.trimmingCharacters(in: .whitespacesAndNewlines), !a.isEmpty {
            var p = a.replacingOccurrences(of: "\"", with: "")
            if p.hasPrefix("~") { p = (p as NSString).expandingTildeInPath }
            dir = URL(fileURLWithPath: p).standardizedFileURL
        } else {
            dir = defaultStoreRoot
        }
        var isDir: ObjCBool = false
        if !fm.fileExists(atPath: dir.path, isDirectory: &isDir) {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        var check: ObjCBool = false
        guard fm.fileExists(atPath: dir.path, isDirectory: &check), check.boolValue,
              fm.isWritableFile(atPath: dir.path) else {
            throw NSError(domain: "InkLadder", code: 2,
                          userInfo: [NSLocalizedDescriptionKey: "目录不可写: \(dir.path)"])
        }
        return dir
    }

    private static func safeRelPath(_ rel: String?) -> String? {
        guard var r = rel?.removingPercentEncoding, !r.isEmpty else { return nil }
        r = r.replacingOccurrences(of: "\\", with: "/")
        while r.hasPrefix("/") { r.removeFirst() }
        if r.isEmpty || r.contains("..") { return nil }
        let chars = Array(r)
        if chars.count > 1 && chars[1] == ":" { return nil }
        return r
    }

    private func handleStore(_ req: Req) -> Response {
        var action = String(req.path.dropFirst("/__store".count))
        action = action.trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
        let rootArg = LocalServer.queryParam(req.query, "root")
        let root: URL
        do { root = try resolveRoot(rootArg) }
        catch {
            return jsonResponse(["ok": false, "error": "存档目录不可用: \(error.localizedDescription)"], status: 400, cors: true)
        }
        let fm = FileManager.default

        switch action {
        case "ping":
            return jsonResponse(["store": 1, "root": root.path], cors: true)

        case "open":
            onOpenFolder(root.path)
            return jsonResponse(["ok": true, "root": root.path], cors: true)

        case "read":
            guard let rel = LocalServer.safeRelPath(LocalServer.queryParam(req.query, "path")) else {
                return jsonResponse(["ok": false, "error": "path 非法"], status: 400, cors: true)
            }
            let full = root.appendingPathComponent(rel)
            guard let data = try? Data(contentsOf: full) else {
                return jsonResponse(["ok": false, "error": "文件不存在"], status: 404, cors: true)
            }
            return Response(status: 200, contentType: "application/json; charset=utf-8", body: data,
                            headers: "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *")

        case "write":
            guard let rel = LocalServer.safeRelPath(LocalServer.queryParam(req.query, "path")) else {
                return jsonResponse(["ok": false, "error": "path 非法"], status: 400, cors: true)
            }
            let full = root.appendingPathComponent(rel)
            do {
                try fm.createDirectory(at: full.deletingLastPathComponent(), withIntermediateDirectories: true)
                try req.body.write(to: full, options: .atomic)
            } catch {
                return jsonResponse(["ok": false, "error": "写入失败: \(error.localizedDescription)"], status: 500, cors: true)
            }
            return jsonResponse(["ok": true, "file": full.path, "bytes": req.body.count], cors: true)

        case "delete":
            guard let rel = LocalServer.safeRelPath(LocalServer.queryParam(req.query, "path")) else {
                return jsonResponse(["ok": false, "error": "path 非法"], status: 400, cors: true)
            }
            let full = root.appendingPathComponent(rel)
            var deleted = false
            if fm.fileExists(atPath: full.path) {
                deleted = (try? fm.removeItem(at: full)) != nil
            }
            return jsonResponse(["ok": true, "deleted": deleted], cors: true)

        case "list":
            guard let rel = LocalServer.safeRelPath(LocalServer.queryParam(req.query, "path")) else {
                return jsonResponse(["ok": false, "error": "path 非法"], status: 400, cors: true)
            }
            let dir = root.appendingPathComponent(rel)
            var names: [String] = []
            if let items = try? fm.contentsOfDirectory(atPath: dir.path) {
                for n in items {
                    var isDir: ObjCBool = false
                    if fm.fileExists(atPath: dir.appendingPathComponent(n).path, isDirectory: &isDir), !isDir.boolValue {
                        names.append(n)
                    }
                }
            }
            return jsonResponse(["ok": true, "files": names], cors: true)

        default:
            return jsonResponse(["ok": false, "error": "未知的存档操作"], status: 404, cors: true)
        }
    }

    // MARK: - OAuth 网页登录回调暂存（/__oauth）

    private func handleOAuth(_ req: Req) -> Response {
        if req.method == "OPTIONS" {
            return Response(status: 204, contentType: "text/plain; charset=utf-8", body: Data(),
                            headers: LocalServer.corsHeaders)
        }
        if req.method == "POST" {
            guard let raw = String(data: req.body, encoding: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: req.body, options: []),
                  let dict = obj as? [String: Any],
                  let state = (dict["state"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !state.isEmpty else {
                return jsonResponse(["ok": false, "error": "回调数据格式错误或缺少 state"], status: 400, cors: true)
            }
            oauthLock.lock()
            if oauthResults.count > 32 {
                for k in Array(oauthResults.keys.prefix(16)) { oauthResults.removeValue(forKey: k) }
            }
            oauthResults[state] = raw
            oauthLock.unlock()
            return jsonResponse(["ok": true], cors: true)
        }
        let state = (LocalServer.queryParam(req.query, "state") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        var stored: String?
        if !state.isEmpty {
            oauthLock.lock()
            stored = oauthResults[state]
            oauthLock.unlock()
        }
        if let raw = stored, let data = raw.data(using: .utf8) {
            return Response(status: 200, contentType: "application/json; charset=utf-8", body: data,
                            headers: LocalServer.corsHeaders)
        }
        return Response(status: 200, contentType: "application/json; charset=utf-8",
                        body: Data("{\"pending\":true}".utf8), headers: LocalServer.corsHeaders)
    }

    // MARK: - 翻译 / AI 转发（/__proxy?url=...）

    private static func queryParam(_ query: String, _ key: String) -> String? {
        for pair in query.split(separator: "&", omittingEmptySubsequences: true) {
            let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            if parts.count == 2 && parts[0].lowercased() == key.lowercased() {
                let raw = String(parts[1]).replacingOccurrences(of: "+", with: " ")
                return raw.removingPercentEncoding ?? raw
            }
        }
        return nil
    }

    private static func skipHeader(_ k: String) -> Bool {
        return k == "host" || k == "content-length" || k == "content-type" || k == "connection"
            || k == "accept-encoding" || k == "origin" || k == "referer" || k == "accept"
            || k == "accept-language" || k.hasPrefix("sec-") || k.hasPrefix("x-ink")
    }

    private static func proxyDictionary(_ raw: String) -> [AnyHashable: Any]? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        if !s.contains("://") { s = "http://" + s }
        guard let u = URL(string: s), let host = u.host, !host.isEmpty else { return nil }
        let scheme = (u.scheme ?? "http").lowercased()
        let port = u.port ?? (scheme.hasPrefix("socks") ? 1080 : 8080)
        var d: [AnyHashable: Any] = [:]
        if scheme.hasPrefix("socks") {
            d[kCFNetworkProxiesSOCKSEnable as String] = 1
            d[kCFNetworkProxiesSOCKSProxy as String] = host
            d[kCFNetworkProxiesSOCKSPort as String] = port
        } else {
            d[kCFNetworkProxiesHTTPEnable as String] = 1
            d[kCFNetworkProxiesHTTPProxy as String] = host
            d[kCFNetworkProxiesHTTPPort as String] = port
            d[kCFNetworkProxiesHTTPSEnable as String] = 1
            d[kCFNetworkProxiesHTTPSProxy as String] = host
            d[kCFNetworkProxiesHTTPSPort as String] = port
        }
        return d
    }

    private func handleProxy(_ req: Req) -> Response? {
        if req.method == "OPTIONS" {
            return Response(status: 204, contentType: "text/plain; charset=utf-8", body: Data(),
                            headers: LocalServer.corsHeaders)
        }
        if req.query.lowercased().contains("ping=1") {
            return Response(status: 200, contentType: "application/json; charset=utf-8",
                            body: Data("{\"inkproxy\":1}".utf8), headers: LocalServer.corsHeaders)
        }
        guard let target = LocalServer.queryParam(req.query, "url"),
              let url = URL(string: target), let scheme = url.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"), url.host != nil else {
            return jsonResponse(["error": "url 缺失或格式非法（仅支持 http/https）"], status: 403, cors: true)
        }

        var request = URLRequest(url: url)
        request.httpMethod = req.method
        request.timeoutInterval = 25
        request.cachePolicy = .reloadIgnoringLocalCacheData
        var hasUA = false
        for (k, v) in req.headers where !LocalServer.skipHeader(k) {
            if k == "user-agent" { hasUA = true }
            request.setValue(v, forHTTPHeaderField: k)
        }
        if !hasUA { request.setValue(LocalServer.defaultUA, forHTTPHeaderField: "User-Agent") }
        if !req.body.isEmpty && req.method != "GET" && req.method != "HEAD" {
            request.httpBody = req.body
            if let ct = req.headers["content-type"] {
                request.setValue(ct, forHTTPHeaderField: "Content-Type")
            }
        }

        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 25
        config.timeoutIntervalForResource = 60
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpShouldSetCookies = true
        if let px = req.headers["x-ink-proxy"], let dict = LocalServer.proxyDictionary(px) {
            config.connectionProxyDictionary = dict
        }
        let session = URLSession(configuration: config)

        let sem = DispatchSemaphore(value: 0)
        var resultData: Data?
        var resultResp: HTTPURLResponse?
        var resultErr: Error?
        let task = session.dataTask(with: request) { data, resp, err in
            resultData = data
            resultResp = resp as? HTTPURLResponse
            resultErr = err
            sem.signal()
        }
        task.resume()
        let waited = sem.wait(timeout: .now() + 45)
        if waited == .timedOut { task.cancel() }
        session.finishTasksAndInvalidate()

        if waited == .timedOut || resultErr != nil || resultResp == nil {
            log("转发失败: \(url.absoluteString) → \(resultErr?.localizedDescription ?? "timeout")")
            return nil
        }

        let resp = resultResp!
        var body = resultData ?? Data()
        var ct = resp.value(forHTTPHeaderField: "Content-Type") ?? "application/json; charset=utf-8"
        if let host = url.host?.lowercased(), host == "dictionary.cambridge.org",
           ct.lowercased().contains("text/html"), !body.isEmpty,
           let html = String(data: body, encoding: .utf8) {
            let out = LocalServer.prepareEmbeddedPage(html, host: host)
            body = Data(out.utf8)
            ct = "text/html; charset=utf-8"
        }
        return Response(status: resp.statusCode, contentType: ct, body: body, headers: LocalServer.corsHeaders)
    }

    // MARK: - 内嵌第三方页面预处理（剑桥词典小窗；与 WPF / Android 等价）

    private static let rootAttrRE = try! NSRegularExpression(pattern: #"(?i)\b(href|src)\s*=\s*(["'])(/[^"']*)"#)
    private static let rootUrlRE = try! NSRegularExpression(pattern: #"(?i)url\(\s*(["']?)/(?!/)"#)
    private static let adAttrRE = try! NSRegularExpression(pattern: #"(?i)\b(src|href)\s*=\s*(["'])(https?://[^"']*)\2"#)
    private static let headRE = try! NSRegularExpression(pattern: #"(?i)<head\b[^>]*>"#)
    private static let adHosts = ["html-load.com", "polarbyte.com"]

    private static let adDefuserJS = #"""
    (function(){
    function shimStorage(name){try{void window[name];return;}catch(e){}
    try{var m={};var api={getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null;},
    setItem:function(k,v){m[String(k)]=String(v);},removeItem:function(k){delete m[String(k)];},
    clear:function(){m={};},key:function(i){return Object.keys(m)[i]||null;}};
    Object.defineProperty(api,'length',{get:function(){return Object.keys(m).length;}});
    Object.defineProperty(window,name,{get:function(){return api;},configurable:true});}catch(e){}}
    shimStorage('localStorage');shimStorage('sessionStorage');
    try{void document.cookie;}catch(e){try{Object.defineProperty(document,'cookie',{get:function(){return '';},set:function(){},configurable:true});}catch(e2){}}
    var WALL_TEXT=/允许广告|本站依靠广告收入|允许我们显示广告|allow ads on|ad block|adblock detected|广告拦截/i;
    function isWall(el){var t=(el.innerText||'').trim();if(!t||t.length>600||!WALL_TEXT.test(t))return false;
    var cs=window.getComputedStyle?getComputedStyle(el):null;var pos=cs?cs.position:'';var z=cs?parseInt(cs.zIndex||'0',10):0;
    var r=el.getBoundingClientRect();var covers=r.width*r.height>innerWidth*innerHeight*0.25;
    return covers||((pos==='fixed'||pos==='absolute')&&z>=50);}
    function sweep(){var list=document.querySelectorAll('div,section,aside,dialog,main');
    for(var i=0;i<list.length;i++){if(isWall(list[i])){try{list[i].remove();}catch(e){list[i].style.display='none';}
    try{if(document.body&&(document.body.style.overflow==='hidden'||document.body.style.overflowY==='hidden')){document.body.style.overflow='';document.body.style.overflowY='';}
    if(document.documentElement&&document.documentElement.style.overflow==='hidden'){document.documentElement.style.overflow='';}}catch(e){}}}}
    var n=0;var iv=setInterval(function(){sweep();if(++n>40)clearInterval(iv);},1000);
    try{document.addEventListener('DOMContentLoaded',sweep);}catch(e){}sweep();})();
    """#

    private static func replaceMatches(_ re: NSRegularExpression, in text: String,
                                       transform: (NSTextCheckingResult, NSString) -> String?) -> String {
        let ns = text as NSString
        let matches = re.matches(in: text, range: NSRange(location: 0, length: ns.length))
        let out = NSMutableString(string: text)
        for m in matches.reversed() {
            if let rep = transform(m, ns) { out.replaceCharacters(in: m.range, with: rep) }
        }
        return out as String
    }

    private static func isAdHost(_ urlStr: String) -> Bool {
        guard let h = URL(string: urlStr)?.host?.lowercased() else { return false }
        for b in adHosts {
            if h == b || h.hasSuffix("." + b) { return true }
        }
        return false
    }

    static func prepareEmbeddedPage(_ html: String, host: String) -> String {
        let base = "https://" + host
        var out = replaceMatches(rootAttrRE, in: html) { m, ns in
            let g1 = ns.substring(with: m.range(at: 1))
            let g2 = ns.substring(with: m.range(at: 2))
            let g3 = ns.substring(with: m.range(at: 3))
            if g3.hasPrefix("//") { return nil }
            return "\(g1)=\(g2)\(base)\(g3)\(g2)"
        }
        out = replaceMatches(rootUrlRE, in: out) { m, ns in
            let g1 = ns.substring(with: m.range(at: 1))
            return "url(\(g1)\(base)/"
        }
        out = replaceMatches(adAttrRE, in: out) { m, ns in
            let g2 = ns.substring(with: m.range(at: 2))
            let g3 = ns.substring(with: m.range(at: 3))
            if isAdHost(g3) { return "data-inkread-blocked=\(g2)\(g3)\(g2)" }
            return nil
        }
        let block = "<script data-inkread=\"defuser\">\(adDefuserJS)</script>"
        let ns = out as NSString
        if let m = headRE.firstMatch(in: out, range: NSRange(location: 0, length: ns.length)) {
            let idx = String.Index(utf16Offset: m.range.location + m.range.length, in: out)
            out.insert(contentsOf: block, at: idx)
        } else {
            out = block + out
        }
        return out
    }
}