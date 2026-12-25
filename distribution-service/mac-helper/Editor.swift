import AppKit
import ApplicationServices

private extension AXUIElement {
    func attribute(_ key: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(self, key as CFString, &value) == .success else { return nil }
        return value
    }

    func element(_ key: String) -> AXUIElement? {
        guard let value = attribute(key), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }

    var role: String { attribute("AXRole") as? String ?? "" }
    var label: String {
        for key in ["AXPlaceholderValue", "AXTitle", "AXDescription"] {
            if let value = attribute(key) as? String, !value.isEmpty { return value }
        }
        return ""
    }
    var text: String { attribute("AXValue") as? String ?? "" }
    var url: URL? { attribute("AXURL") as? URL }
    var children: [AXUIElement] { attribute("AXChildren") as? [AXUIElement] ?? [] }

    func first(_ predicate: (AXUIElement) -> Bool, depth: Int = 24) -> AXUIElement? {
        if predicate(self) { return self }
        guard depth > 0, !["AXTextArea", "AXTextField", "AXStaticText", "AXImage"].contains(role) else { return nil }
        for child in children {
            if let match = child.first(predicate, depth: depth - 1) { return match }
        }
        return nil
    }

    func press() -> Bool { AXUIElementPerformAction(self, kAXPressAction as CFString) == .success }
}

private struct Fields {
    let title, body: AXUIElement

    init?(_ document: AXUIElement, _ draft: Draft, verifying: Bool = false) {
        guard let title = document.first({
            draft.matchesTitle(role: $0.role, label: $0.label, value: $0.text, verifying: verifying)
        }) else { return nil }
        var foundTitle = false
        guard let body = document.first({ node in
            if CFEqual(node, title) { foundTitle = true; return false }
            return foundTitle && node.role == "AXTextArea" && !node.label.contains("摘要")
        }) else { return nil }
        self.title = title
        self.body = body
    }
}

// 只对刚从文章管理页打开的编辑器操作。没有后台按键监听，不读取浏览器配置或网站存储。
final class Editor {
    private let chrome = "com.google.Chrome"
    private var continuation: (page: AXUIElement, platform: Platform, finished: TimeInterval)?
    private var app: AXUIElement?
    private var pid: pid_t = 0

    private func page() -> AXUIElement? {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              let window = app?.element("AXFocusedWindow") else { return nil }
        return window.first({ $0.role == "AXWebArea" })
    }

    private func current(_ draft: Draft) -> AXUIElement? {
        guard let document = page(), let url = document.url, draft.accepts(url) else { return nil }
        return document
    }

    private func openEditor(_ url: URL, in chromeURL: URL) -> Bool {
        let semaphore = DispatchSemaphore(value: 0)
        var success = false
        NSWorkspace.shared.open([url], withApplicationAt: chromeURL, configuration: .init()) { application, error in
            success = application?.processIdentifier == self.pid && error == nil
            semaphore.signal()
        }
        return semaphore.wait(timeout: .now() + 5) == .success && success
    }

    private func menuAction(_ labels: [String]) -> Bool {
        guard let menu = app?.element("AXMenuBar"),
              let edit = menu.children.first(where: { ["编辑", "編輯", "Edit"].contains($0.label) }),
              let item = edit.first({ $0.role == "AXMenuItem" && labels.contains($0.label) }, depth: 3)
        else { return false }
        return item.press()
    }

    private func paste(_ content: String, html: Bool, into field: AXUIElement, on document: AXUIElement, for draft: Draft) -> Bool {
        func focused() -> Bool {
            guard let focused = app?.element("AXFocusedUIElement"), let actual = current(draft),
                  CFEqual(document, actual), CFEqual(focused, field) else { return false }
            return true
        }
        guard AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success else { return false }
        Thread.sleep(forTimeInterval: 0.15)
        guard focused(), menuAction(["全选", "全選", "Select All"]) else { return false }
        // 不读取原剪贴板。只有编辑器字段仍有焦点，且剪贴板未被其他进程改写时才粘贴。
        let board = NSPasteboard.general
        board.clearContents()
        guard board.setString(content, forType: html ? .html : .string) else { return false }
        let version = board.changeCount
        guard focused(), version == board.changeCount, menuAction(["粘贴", "貼上", "Paste"]) else { return false }
        Thread.sleep(forTimeInterval: 0.4)
        return true
    }

    private func wait<T>(_ seconds: Int, _ check: () -> T?) -> T? {
        let deadline = Date().addingTimeInterval(Double(seconds))
        repeat {
            if let result = check() { return result }
            Thread.sleep(forTimeInterval: 0.45)
        } while Date() < deadline
        return nil
    }

    func run(_ draft: Draft) -> Receipt {
        let failed = Receipt(draft, "failed")
        guard let browser = NSWorkspace.shared.frontmostApplication, browser.bundleIdentifier == chrome,
              let chromeURL = browser.bundleURL else { return failed }
        pid = browser.processIdentifier
        app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app!, 1)
        guard let start = page(), let startURL = start.url else { return failed }
        let fromBatch = continuation.map {
            draft.canFollow($0.platform, secondsElapsed: ProcessInfo.processInfo.systemUptime - $0.finished,
                            samePage: CFEqual($0.page, start))
        } ?? false
        continuation = nil
        guard startURL.absoluteString == Request.origin + "/admin/articles" || fromBatch,
              openEditor(draft.editor, in: chromeURL) else { return failed }
        // 同批的第二个平台从第一个编辑器或其登录提示页继续。切换标签后立即失效。
        // 不缓存登录页地址，其中可能带有临时的跳转参数。
        defer {
            if let last = page(), !CFEqual(start, last), let url = last.url,
               draft.accepts(url) || draft.isSignIn(url) {
                continuation = (last, draft.platform, ProcessInfo.processInfo.systemUptime)
            }
        }
        let baseline: (AXUIElement, Fields)? = wait(27) {
            guard let document = current(draft), let fields = Fields(document, draft) else { return nil }
            if draft.remoteId != nil && fields.title.text.isEmpty { return nil }
            return (document, fields)
        }
        guard let (document, fields) = baseline else {
            if let url = page()?.url, draft.isSignIn(url) {
                return Receipt(draft, "needs_auth")
            }
            return failed
        }
        // 新建页如果恢复了旧的本地草稿，不能覆盖这份未关联的稿件。
        if draft.remoteId == nil && !(fields.title.text.isEmpty && fields.body.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
            return failed
        }
        func pending() -> Receipt {
            let id = current(draft)?.url.flatMap(draft.id) ?? draft.remoteId
            return Receipt(draft, "pending", id)
        }
        guard current(draft) != nil, paste(draft.title, html: false, into: fields.title, on: document, for: draft),
              fields.title.text == draft.title, current(draft) != nil,
              paste(draft.body, html: draft.platform == .zhihu, into: fields.body, on: document, for: draft) else { return pending() }

        Thread.sleep(forTimeInterval: 1.2)
        let expected = fields.body.text
        guard !expected.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let active = current(draft), CFEqual(document, active) else { return pending() }
        if draft.platform == .aliyun {
            guard expected == draft.body,
                  let save = active.first({ $0.role == "AXButton" && $0.label == "存为草稿" }),
                  current(draft) != nil, save.press() else { return pending() }
        }
        // 第一次保存会由网站分配 ID。重新打开草稿，核对正文及标题，避免将本地输入当作落库成功。
        guard let url: URL = wait(35, {
            guard let url = current(draft)?.url, draft.id(url) != nil else { return nil }
            return url
        }), let id = draft.id(url) else { return pending() }
        Thread.sleep(forTimeInterval: draft.platform == .zhihu ? 7 : 3)
        guard current(draft)?.url == url, openEditor(url, in: chromeURL) else { return Receipt(draft, "pending", id) }
        let verified: Bool? = wait(30) {
            guard let reloaded = page(), reloaded.url == url, !CFEqual(reloaded, document),
                  let result = Fields(reloaded, draft, verifying: true), result.title.text == draft.title,
                  result.body.text == expected else { return nil }
            return true
        }
        return Receipt(draft, verified == true ? "draft" : "pending", id)
    }
}
