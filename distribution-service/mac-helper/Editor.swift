import AppKit
import ApplicationServices
import Carbon.HIToolbox
import os

enum ChromeAccess {
    static let bundleID = "com.google.Chrome"

    static func editorConfiguration() -> NSWorkspace.OpenConfiguration {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = false
        return configuration
    }

    static func options(prompt: Bool) -> [String: Any] {
        var options: [String: Any] = [:]
        if #available(macOS 27.3, *) {
            // 旧 SDK 没有 kAXTrustedCheckOptionTargetBundleIdentifier 声明，用系统常量的实际值。
            options["AXTrustedCheckOptionTargetBundleIdentifier"] = bundleID
        }
        if prompt { options[kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String] = true }
        return options
    }

    static func allowed(prompt: Bool = false) -> Bool {
        AXIsProcessTrustedWithOptions(options(prompt: prompt) as CFDictionary)
    }
}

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

    var staticText: String { text.isEmpty ? label : text }

    func draftRow() -> [AXUIElement] {
        var values: [AXUIElement] = []
        _ = first({ node in
            if node.role == "AXStaticText" && !node.staticText.isEmpty { values.append(node) }
            return values.count > 2
        }, depth: 5)
        return values
    }
}

private struct Fields {
    let title, body: AXUIElement

    init?(_ document: AXUIElement, _ draft: Draft, verifying: Bool = false) {
        guard let title = document.first({ node in
            if draft.platform == .weixin, ["AXTextArea", "AXTextField"].contains(node.role),
               node.attribute("AXDOMIdentifier") as? String == "title" { return true }
            return draft.matchesTitle(role: node.role, label: node.label, value: node.text, verifying: verifying)
        }) else { return nil }
        var foundTitle = false
        guard let body = document.first({ node in
            if CFEqual(node, title) { foundTitle = true; return false }
            guard foundTitle, node.role == "AXTextArea", !node.label.contains("摘要") else { return false }
            if draft.platform == .weixin {
                let id = node.attribute("AXDOMIdentifier") as? String ?? ""
                return !["author", "js_description"].contains(id) && !node.label.contains("作者")
            }
            return true
        }) else { return nil }
        self.title = title
        self.body = body
    }
}

// 只对刚从文章管理页打开的编辑器操作。没有后台按键监听，不读取浏览器配置或网站存储。
final class Editor {
    private let log = Logger(subsystem: "top.hazenix.drafts", category: "editor")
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

    private func openEditor(_ url: URL, in chromeURL: URL, from source: AXUIElement) -> Bool {
        // 请求交给系统前再次确认用户仍停在原页，切走后不把 Chrome 拉回前台。
        guard let active = page(), CFEqual(source, active) else { return false }
        let semaphore = DispatchSemaphore(value: 0)
        var success = false
        NSWorkspace.shared.open([url], withApplicationAt: chromeURL, configuration: ChromeAccess.editorConfiguration()) { application, error in
            success = application?.processIdentifier == self.pid && error == nil
            semaphore.signal()
        }
        return semaphore.wait(timeout: .now() + 5) == .success && success
    }

    // 只发送给先前核对过的 Chrome 进程，不依赖菜单语言和菜单项是否已经展开。
    private func command(_ key: Int) -> Bool {
        guard let down = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(key), keyDown: true),
              let up = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(key), keyDown: false) else { return false }
        down.flags = .maskCommand
        up.flags = .maskCommand
        down.postToPid(pid)
        up.postToPid(pid)
        return true
    }

    private func paste(_ content: String, html: Bool, into field: AXUIElement, on document: AXUIElement, for draft: Draft) -> Bool {
        func focused() -> Bool {
            guard let focused = app?.element("AXFocusedUIElement"), let actual = current(draft),
                  CFEqual(document, actual), CFEqual(focused, field) else { return false }
            return true
        }
        guard let active = current(draft), CFEqual(document, active),
              AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success,
              wait(2, { focused() ? true : nil }) == true else {
            log.error("Editor field did not receive focus")
            return false
        }
        func hasSelection() -> Bool {
            (field.attribute("AXSelectedText") as? String)?.isEmpty == false
        }
        let original = field.text
        if !original.isEmpty {
            guard focused(), command(kVK_ANSI_A),
                  wait(2, { hasSelection() ? true : nil }) == true else {
                log.error("Could not select existing editor text")
                return false
            }
        }
        let selection = field.attribute("AXSelectedText") as? String
        if !original.isEmpty && selection?.isEmpty != false { return false }
        // 不读取原剪贴板。只有编辑器字段仍有焦点，且剪贴板未被其他进程改写时才粘贴。
        let board = NSPasteboard.general
        guard focused() else { return false }
        board.clearContents()
        guard board.setString(content, forType: html ? .html : .string) else { return false }
        let version = board.changeCount
        // 系统提示可能短暂抢走焦点。只在同一文档、原输入框和选区均未变化时粘贴。
        guard wait(2, { focused() ? true : nil }) == true,
              field.text == original, selection == field.attribute("AXSelectedText") as? String,
              focused(), version == board.changeCount, command(kVK_ANSI_V) else {
            log.error("Editor selection, focus or clipboard changed before paste")
            return false
        }
        // 派发按键不代表内容已插入，不能把仍被选中的旧正文当作本次保存结果。
        return wait(5, { !hasSelection() && !field.text.isEmpty ? true : nil }) == true
    }

    private func wait<T>(_ seconds: Int, _ check: () -> T?) -> T? {
        let deadline = Date().addingTimeInterval(Double(seconds))
        repeat {
            if let result = check() { return result }
            Thread.sleep(forTimeInterval: 0.45)
        } while Date() < deadline
        return nil
    }

    // 由微信后台的「文章」入口创建编辑页，登录参数仅在本机当前站点内使用。
    private func openWeixinArticle(_ draft: Draft, in chromeURL: URL) -> Bool {
        let target: (AXUIElement, AXUIElement)? = wait(20) {
            guard let home = page(), let url = home.url, draft.isWeixinHome(url),
                  let article = home.first({ node in
                      ["AXStaticText", "AXLink", "AXButton"].contains(node.role) && node.staticText == "文章"
                  }) else { return nil }
            return (home, article)
        }
        guard let (home, article) = target, let active = page(), CFEqual(home, active),
              let address = active.url, draft.isWeixinHome(address), article.press() else { return false }
        guard draft.remoteId != nil else { return true }
        let update: (AXUIElement, URL)? = wait(20) {
            guard let editor = page(), !CFEqual(home, editor), let url = editor.url,
                  let destination = draft.weixinUpdateURL(from: url) else { return nil }
            return (editor, destination)
        }
        guard let (blank, destination) = update else { return false }
        return openEditor(destination, in: chromeURL, from: blank)
    }

    // 新开一个只读回查页，避免在仍有未保存文字的编辑器里切换稿件。
    private func readAliyunDraft(_ draft: Draft, since start: Date, from original: AXUIElement, in chromeURL: URL) -> String? {
        guard draft.platform == .aliyun, draft.remoteId == nil, let address = original.url, draft.accepts(address),
              openEditor(draft.editor, in: chromeURL, from: original) else { return nil }
        let page: AXUIElement? = wait(15) {
            guard let page = current(draft), !CFEqual(original, page), page.url.flatMap(draft.id) == nil,
                  let inbox = page.first({ $0.role == "AXStaticText" && $0.staticText == "草稿箱" }),
                  let currentPage = current(draft), CFEqual(page, currentPage), inbox.press() else { return nil }
            return page
        }
        guard let page else { return nil }
        let selected: AXUIElement? = wait(8) {
            guard let active = current(draft), CFEqual(page, active),
                  let dialog = page.first({ $0.label == "草稿箱" && $0.role != "AXStaticText" }),
                  let list = dialog.first({ $0.role == "AXList" }) else { return nil }
            let rows = list.children.map { $0.draftRow() }
            guard let index = draft.savedDraftIndex(rows.map { $0.map(\.staticText) }, since: start, now: Date()) else { return nil }
            return rows[index][0]
        }
        guard let selected, let foreground = current(draft), CFEqual(page, foreground), selected.press() else { return nil }
        return wait(20) {
            guard let document = current(draft), let id = document.url.flatMap(draft.id),
                  let fields = Fields(document, draft, verifying: true), fields.title.text == draft.title,
                  draft.matchesSavedBody(draft.body, fields.body.text) else { return nil }
            return id
        }
    }

    func run(_ draft: Draft) -> Receipt {
        let failed = Receipt(draft, "failed")
        guard let browser = NSWorkspace.shared.frontmostApplication, browser.bundleIdentifier == ChromeAccess.bundleID,
              let chromeURL = browser.bundleURL else { return failed }
        pid = browser.processIdentifier
        app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app!, 1)
        // Chrome 首次开启无障碍树时，窗口可能先于网页节点出现。
        guard let start = wait(3, { page() }), let startURL = start.url else {
            log.error("Could not locate the foreground article page")
            return failed
        }
        let fromBatch = continuation.map {
            draft.canFollow($0.platform, secondsElapsed: ProcessInfo.processInfo.systemUptime - $0.finished,
                            samePage: CFEqual($0.page, start))
        } ?? false
        continuation = nil
        guard startURL.absoluteString == Request.origin + "/admin/articles" || fromBatch,
              openEditor(draft.editor, in: chromeURL, from: start) else { return failed }
        // 同一批从上一个平台的编辑器或登录提示页继续。切换标签后立即失效。
        // 不缓存登录页地址，其中可能带有临时的跳转参数。
        defer {
            if let last = page(), !CFEqual(start, last), let url = last.url,
               draft.accepts(url) || draft.isSignIn(url) {
                continuation = (last, draft.platform, ProcessInfo.processInfo.systemUptime)
            }
        }
        if draft.platform == .weixin && !openWeixinArticle(draft, in: chromeURL) {
            if let url = page()?.url, draft.isSignIn(url) { return Receipt(draft, "needs_auth") }
            log.error("Could not open the Weixin article editor")
            return failed
        }
        let baseline: (AXUIElement, Fields)? = wait(27) {
            guard let document = current(draft), let fields = Fields(document, draft) else { return nil }
            if draft.remoteId != nil && fields.title.text.isEmpty { return nil }
            if draft.platform == .weixin && draft.remoteId == nil && document.url.flatMap(draft.id) != nil { return nil }
            return (document, fields)
        }
        guard let (document, fields) = baseline else {
            if let url = page()?.url, draft.isSignIn(url) {
                return Receipt(draft, "needs_auth")
            }
            log.error("Timed out waiting for the foreground editor and its fields")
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
        let started = Date()
        if fields.title.text != draft.title {
            guard paste(draft.title, html: false, into: fields.title, on: document, for: draft),
                  wait(3, { fields.title.text == draft.title ? true : nil }) == true else {
                log.error("Could not confirm the title")
                return pending()
            }
        }
        // 标题变化可能让站点重建正文框，粘贴前重新定位。
        guard let refreshed = Fields(document, draft, verifying: true), refreshed.title.text == draft.title,
              paste(draft.body, html: draft.platform != .aliyun, into: refreshed.body, on: document, for: draft) else {
            log.error("Could not paste the body")
            return pending()
        }

        // 粘贴会重建正文控件。等同一页的标题和正文稳定后再读取，不能继续使用旧节点。
        Thread.sleep(forTimeInterval: 1.2)
        var failure = "window"
        let expected: String? = wait(10) {
            guard let active = page() else { return nil }
            guard let address = active.url, draft.accepts(address) else { failure = "editor URL"; return nil }
            guard CFEqual(document, active) else { failure = "document changed"; return nil }
            guard let fields = Fields(active, draft, verifying: true) else { failure = "fields"; return nil }
            guard fields.title.text == draft.title else { failure = "title"; return nil }
            let body = fields.body.text
            guard !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { failure = "empty body"; return nil }
            guard draft.platform != .aliyun || draft.matchesSavedBody(draft.body, body) else {
                failure = "Markdown length \(body.utf16.count), expected \(draft.body.utf16.count)"
                return nil
            }
            return body
        }
        guard let expected else {
            log.error("Could not read the foreground editor after paste: \(failure, privacy: .public)")
            return pending()
        }
        if draft.platform != .zhihu {
            guard let active = current(draft), CFEqual(document, active),
                  let save = active.first({ draft.matchesSave(role: $0.role, label: $0.label) }),
                  let foreground = current(draft), CFEqual(foreground, active), save.press() else {
                log.error("Could not confirm or save the draft")
                return pending()
            }
        }
        // 第一次保存会由网站分配 ID。重新打开草稿，核对正文及标题，避免将本地输入当作落库成功。
        guard let url: URL = wait(draft.platform == .aliyun ? 8 : 35, {
            guard let url = current(draft)?.url, draft.id(url) != nil else { return nil }
            return url
        }), let id = draft.id(url) else {
            if let id = readAliyunDraft(draft, since: started, from: document, in: chromeURL) {
                return Receipt(draft, "draft", id)
            }
            log.error("Could not verify a new draft ID in the editor or draft list")
            return Receipt(draft, "pending", draft.remoteId)
        }
        Thread.sleep(forTimeInterval: draft.platform == .zhihu ? 7 : 3)
        guard current(draft)?.url == url, openEditor(url, in: chromeURL, from: document) else {
            log.error("Could not reopen the saved editor")
            return Receipt(draft, "pending", id)
        }
        let verified: Bool? = wait(30) {
            guard let reloaded = current(draft), let address = reloaded.url, draft.id(address) == id, !CFEqual(reloaded, document),
                  let result = Fields(reloaded, draft, verifying: true), result.title.text == draft.title,
                  draft.matchesSavedBody(expected, result.body.text) else { return nil }
            return true
        }
        if verified != true { log.error("Draft readback did not match") }
        return Receipt(draft, verified == true ? "draft" : "pending", id)
    }
}
