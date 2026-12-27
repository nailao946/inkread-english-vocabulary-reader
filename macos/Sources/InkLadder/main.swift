import AppKit
import Darwin

// 向已关闭的连接写数据时不要触发 SIGPIPE 杀死进程
signal(SIGPIPE, SIG_IGN)

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()