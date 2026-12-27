import AppKit
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var server: LocalServer!
    private let bridge = NativeBridge()
    private let bg = NSColor(red: 0x2C / 255.0, green: 0x2C / 255.0, blue: 0x2A / 255.0, alpha: 1.0)

    // MARK: - 启动

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named: .darkAqua)
        buildMenu()

        let fm = FileManager.default
        let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Documents")
        let storeRoot = docs.appendingPathComponent("InkLadder")
        let legacy = docs.appendingPathComponent("InkRead")
        if !fm.fileExists(atPath: storeRoot.path), fm.fileExists(atPath: legacy.path) {
            try? fm.moveItem(at: legacy, to: storeRoot)
        }
        try? fm.createDirectory(at: storeRoot, withIntermediateDirectories: true)

        guard let resURL = Bundle.main.resourceURL else {
            fatalError("缺少应用资源目录")
        }
        let webRoot = resURL.appendingPathComponent("web")

        do {
            server = try LocalServer(webRoot: webRoot, defaultStoreRoot: storeRoot, onOpenFolder: { path in
                DispatchQueue.main.async {
                    NSWorkspace.shared.open(URL(fileURLWithPath: path))
                }
            }, log: { line in
                NSLog("[InkLadder] %@", line)
            })
        } catch {
            let alert = NSAlert()
            alert.messageText = "墨阶 InkLadder 启动失败"
            alert.informativeText = error.localizedDescription
            alert.runModal()
            NSApp.terminate(nil)
            return
        }

        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()   // localStorage / IndexedDB 持久化
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let ucc = config.userContentController
        ucc.addUserScript(WKUserScript(source: NativeBridge.bootstrapScript(),
                                       injectionTime: .atDocumentStart,
                                       forMainFrameOnly: true))
        ucc.add(bridge, name: "inkNative")

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        if #available(macOS 12.0, *) {
            webView.underPageBackgroundColor = bg
        }
        bridge.webView = webView

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "墨阶 InkLadder"
        window.minSize = NSSize(width: 900, height: 600)
        window.backgroundColor = bg
        window.isReleasedWhenClosed = false
        window.contentView = webView
        window.center()
        _ = window.setFrameAutosaveName("InkLadderMainWindow")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        let url = URL(string: "http://127.0.0.1:\(server.port)/index.html")!
        webView.load(URLRequest(url: url))
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        server?.close()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window?.makeKeyAndOrderFront(nil) }
        return true
    }

    // MARK: - 菜单（含「编辑」菜单，否则 WKWebView 里 ⌘C/⌘V 不生效）

    private func buildMenu() {
        let main = NSMenu()

        // 应用菜单
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appItem.submenu = appMenu
        appMenu.addItem(withTitle: "关于 墨阶 InkLadder",
                        action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏 墨阶 InkLadder",
                        action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "隐藏其他",
                                         action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "显示全部",
                        action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出 墨阶 InkLadder",
                        action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        // 编辑菜单
        let editItem = NSMenuItem()
        main.addItem(editItem)
        let editMenu = NSMenu(title: "编辑")
        editItem.submenu = editMenu
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        // 显示菜单
        let viewItem = NSMenuItem()
        main.addItem(viewItem)
        let viewMenu = NSMenu(title: "显示")
        viewItem.submenu = viewMenu
        viewMenu.addItem(withTitle: "重新载入", action: #selector(reloadPage), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "放大", action: #selector(zoomIn), keyEquivalent: "+")
        viewMenu.addItem(withTitle: "缩小", action: #selector(zoomOut), keyEquivalent: "-")
        viewMenu.addItem(withTitle: "实际大小", action: #selector(resetZoom), keyEquivalent: "0")
        viewMenu.addItem(.separator())
        let full = viewMenu.addItem(withTitle: "进入/退出全屏幕",
                                    action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        full.keyEquivalentModifierMask = [.command, .control]

        // 窗口菜单
        let winItem = NSMenuItem()
        main.addItem(winItem)
        let winMenu = NSMenu(title: "窗口")
        winItem.submenu = winMenu
        winMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        winMenu.addItem(.separator())
        winMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = winMenu

        NSApp.mainMenu = main
    }

    @objc private func reloadPage() { webView?.reload() }

    @objc private func zoomIn() {
        guard let w = webView else { return }
        w.pageZoom = min(3.0, w.pageZoom + 0.1)
    }

    @objc private func zoomOut() {
        guard let w = webView else { return }
        w.pageZoom = max(0.5, w.pageZoom - 0.1)
    }

    @objc private func resetZoom() { webView?.pageZoom = 1.0 }

    // MARK: - 导航：外链走系统浏览器，本地源留在 WebView

    private func isLocalURL(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased(), let p = server?.port else { return false }
        return (host == "127.0.0.1" || host == "localhost") && url.port == Int(p)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 preferences: WKWebpagePreferences,
                 decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        if let u = navigationAction.request.url {
            let scheme = u.scheme?.lowercased() ?? ""
            let passthrough = (scheme == "about" || scheme == "data" || scheme == "blob" || scheme == "javascript")
            if !passthrough && !isLocalURL(u) {
                if scheme == "http" || scheme == "https" {
                    NSWorkspace.shared.open(u)
                }
                decisionHandler(.cancel, preferences)
                return
            }
        }
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download, preferences)
        } else {
            decisionHandler(.allow, preferences)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = bridge
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = bridge
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { [weak webView] in
            webView?.evaluateJavaScript(
                "(function(){var d=document.documentElement;return JSON.stringify({boot:d.dataset.boot||'',stage:d.dataset.stage||''," +
                "store:!!(window.IR&&IR.filestore&&IR.filestore.ready),platform:(window.IR&&IR.shell&&IR.shell.platform)||''});})()"
            ) { result, _ in
                NSLog("[InkLadder] 启动自检: %@", String(describing: result ?? ""))
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        NSLog("[InkLadder] 导航失败: %@", error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        NSLog("[InkLadder] 导航失败(provisional): %@", error.localizedDescription)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // MARK: - WKUIDelegate：外链新窗口、JS 弹窗、文件选择

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = navigationAction.request.url,
           let sc = u.scheme?.lowercased(), sc == "http" || sc == "https" {
            NSWorkspace.shared.open(u)
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = "墨阶 InkLadder"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        if let w = window, w.isVisible {
            alert.beginSheetModal(for: w) { _ in completionHandler() }
        } else {
            alert.runModal()
            completionHandler()
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "墨阶 InkLadder"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        if let w = window, w.isVisible {
            alert.beginSheetModal(for: w) { resp in
                completionHandler(resp == .alertFirstButtonReturn)
            }
        } else {
            completionHandler(alert.runModal() == .alertFirstButtonReturn)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = "墨阶 InkLadder"
        alert.informativeText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        if let w = window, w.isVisible {
            alert.beginSheetModal(for: w) { resp in
                completionHandler(resp == .alertFirstButtonReturn ? field.stringValue : nil)
            }
        } else {
            let resp = alert.runModal()
            completionHandler(resp == .alertFirstButtonReturn ? field.stringValue : nil)
        }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.canCreateDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        if let w = window, w.isVisible {
            panel.beginSheetModal(for: w) { resp in
                completionHandler(resp == .OK ? panel.urls : nil)
            }
        } else {
            completionHandler(panel.runModal() == .OK ? panel.urls : nil)
        }
    }
}