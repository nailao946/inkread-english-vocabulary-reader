import AppKit
import AVFoundation
import WebKit

/// 注入到 WKWebView 的原生桥（兼容 web/js/native-shell.js 的约定）：
///   注入脚本：window.__inkNativeVoices = [...]；window.InkLadderNative = { __mac, platform, post }
///   宿主接收：webkit.messageHandlers.inkNative.postMessage({op: ...})
///   宿主回调：window.__inkNativeTTSOnEvent(id, type) / window.__inkNativeSaveDone(reqId, ok, msg)
final class NativeBridge: NSObject, WKScriptMessageHandler, AVSpeechSynthesizerDelegate, WKDownloadDelegate {
    weak var webView: WKWebView?

    private let synth = AVSpeechSynthesizer()
    private var currentUtterance: AVSpeechUtterance?
    private var currentId: String?

    override init() {
        super.init()
        synth.delegate = self
    }

    // MARK: - 文档开始注入的引导脚本

    static func bootstrapScript() -> String {
        let voices: [[String: String]] = AVSpeechSynthesisVoice.speechVoices().map { v in
            ["voiceURI": v.identifier, "name": v.name, "lang": v.language]
        }
        let data = (try? JSONSerialization.data(withJSONObject: voices, options: [])) ?? Data("[]".utf8)
        let json = String(data: data, encoding: .utf8) ?? "[]"
        return """
        window.__inkNativeVoices = \(json);
        window.InkLadderNative = {
          __mac: true,
          platform: function () { return 'mac'; },
          post: function (o) { try { window.webkit.messageHandlers.inkNative.postMessage(o); } catch (e) {} }
        };
        """
    }

    private static func jsString(_ s: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [s], options: [])) ?? Data("[\"\"]".utf8)
        let str = String(data: data, encoding: .utf8) ?? "[\"\"]"
        return String(str.dropFirst().dropLast())
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else { return }
        switch op {
        case "ttsSpeak":
            speak(id: body["id"] as? String ?? "",
                  text: body["text"] as? String ?? "",
                  rate: (body["rate"] as? NSNumber)?.doubleValue ?? 1,
                  voiceURI: body["voiceURI"] as? String ?? "")
        case "ttsCancel":
            cancelSpeech()
        case "ttsPause":
            pauseSpeech()
        case "ttsResume":
            resumeSpeech()
        case "saveFile":
            saveFile(id: body["id"] as? String ?? "",
                     name: body["name"] as? String ?? "download",
                     b64: body["b64"] as? String ?? "")
        case "openExternal":
            if let s = body["url"] as? String, let u = URL(string: s),
               let sc = u.scheme?.lowercased(), sc == "http" || sc == "https" {
                NSWorkspace.shared.open(u)
            }
        case "openStoreFolder":
            if let p = body["path"] as? String, !p.isEmpty {
                NSWorkspace.shared.open(URL(fileURLWithPath: p))
            }
        default:
            break
        }
    }

    // MARK: - 系统 TTS（AVSpeechSynthesizer）

    private func emit(_ id: String?, _ type: String) {
        guard let id = id else { return }
        let js = "window.__inkNativeTTSOnEvent&&window.__inkNativeTTSOnEvent(\(NativeBridge.jsString(id)),\(NativeBridge.jsString(type)))"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func speak(id: String, text: String, rate: Double, voiceURI: String) {
        currentUtterance = nil
        currentId = nil
        if synth.isSpeaking || synth.isPaused { synth.stopSpeaking(at: .immediate) }

        let u = AVSpeechUtterance(string: text)
        if !voiceURI.isEmpty, let v = AVSpeechSynthesisVoice(identifier: voiceURI) {
            u.voice = v
        } else {
            u.voice = AVSpeechSynthesisVoice(language: "en-US")
        }
        let webRate = max(0.1, min(rate <= 0 ? 1.0 : rate, 3.0))
        let avRate = Float(webRate) * AVSpeechUtteranceDefaultSpeechRate
        u.rate = min(max(avRate, AVSpeechUtteranceMinimumSpeechRate), AVSpeechUtteranceMaximumSpeechRate)
        currentUtterance = u
        currentId = id
        synth.speak(u)
    }

    private func cancelSpeech() {
        currentUtterance = nil
        currentId = nil
        if synth.isSpeaking || synth.isPaused { synth.stopSpeaking(at: .immediate) }
    }

    private func pauseSpeech() {
        if synth.isSpeaking && !synth.isPaused { _ = synth.pauseSpeaking(at: .word) }
    }

    private func resumeSpeech() {
        if synth.isPaused { _ = synth.continueSpeaking() }
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        guard let cur = currentUtterance, cur === utterance else { return }
        emit(currentId, "start")
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        guard let cur = currentUtterance, cur === utterance else { return }
        let id = currentId
        currentUtterance = nil
        currentId = nil
        emit(id, "end")
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        /* 主动取消 / 替换 / 暂停：不发事件 */
    }

    // MARK: - 导出文件保存（系统「下载」目录，重名自动加 (1)）

    private static func sanitizeName(_ name: String) -> String {
        var s = name
        if let r = s.range(of: "/", options: .backwards) { s = String(s[r.upperBound...]) }
        s = s.replacingOccurrences(of: ":", with: "_")
            .replacingOccurrences(of: "\\", with: "_")
        s = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return s.isEmpty ? "download" : s
    }

    private static func uniqueURL(in dir: URL, name: String) -> URL {
        let fm = FileManager.default
        let url = dir.appendingPathComponent(name)
        if !fm.fileExists(atPath: url.path) { return url }
        let ext = url.pathExtension
        let base = url.deletingPathExtension().lastPathComponent
        for i in 1..<1000 {
            let suffix = ext.isEmpty ? "" : ".\(ext)"
            let cand = dir.appendingPathComponent("\(base) (\(i))\(suffix)")
            if !fm.fileExists(atPath: cand.path) { return cand }
        }
        return url
    }

    private static func downloadsDir() -> URL {
        let fm = FileManager.default
        let dir = fm.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Downloads")
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func saveFile(id: String, name: String, b64: String) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var ok = false
            var msg = ""
            if let data = Data(base64Encoded: b64, options: []) {
                let dir = NativeBridge.downloadsDir()
                let url = NativeBridge.uniqueURL(in: dir, name: NativeBridge.sanitizeName(name))
                do {
                    try data.write(to: url, options: .atomic)
                    ok = true
                    msg = "下载/\(url.lastPathComponent)"
                } catch {
                    msg = "写入失败：\(error.localizedDescription)"
                }
            } else {
                msg = "数据解码失败"
            }
            let js = "window.__inkNativeSaveDone&&window.__inkNativeSaveDone(\(NativeBridge.jsString(id)),\(ok ? "true" : "false"),\(NativeBridge.jsString(msg)))"
            DispatchQueue.main.async { self?.webView?.evaluateJavaScript(js, completionHandler: nil) }
        }
    }

    // MARK: - WKDownloadDelegate（<a download> / blob 兜底下载 → 系统「下载」目录）

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dir = NativeBridge.downloadsDir()
        let url = NativeBridge.uniqueURL(in: dir, name: NativeBridge.sanitizeName(suggestedFilename))
        completionHandler(url)
    }

    func downloadDidFinish(_ download: WKDownload) {}

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        NSLog("[InkLadder] 下载失败: %@", error.localizedDescription)
    }
}