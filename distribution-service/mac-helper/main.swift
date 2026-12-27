import AppKit

final class App: NSObject, NSApplicationDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let status = NSMenuItem(title: "", action: nil, keyEquivalent: "")
    var server: Listener?
    var failed = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        item.button?.title = "稿"
        let menu = NSMenu()
        menu.addItem(status)
        menu.addItem(withTitle: "打开 Chrome 控制权限设置", action: #selector(settings), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "退出 Hazenix Drafts", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.menu = menu
        do {
            server = try Listener()
            server?.onError = { DispatchQueue.main.async { self.failed = true; self.refresh() } }
            server?.start()
        } catch { failed = true }
        // 用当前进程的签名申请权限。定时刷新和网页探测只读状态，不触发系统提示。
        if !failed { _ = ChromeAccess.allowed(prompt: true) }
        refresh()
        Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { _ in self.refresh() }
    }

    func refresh() {
        status.title = failed ? "本机端口不可用" : (ChromeAccess.allowed() ? "博客草稿助手已就绪" : "等待 Mac 允许助手控制 Chrome")
        item.button?.toolTip = status.title
    }

    @objc func settings() {
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
