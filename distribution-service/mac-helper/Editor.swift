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

    var domID: String { attribute("AXDOMIdentifier") as? String ?? "" }
    var role: String { attribute("AXRole") as? String ?? "" }
    var label: String {
        for key in ["AXPlaceholderValue", "AXTitle", "AXDescription"] {
            if let value = attribute(key) as? String, !value.isEmpty { return value }
        }
        return ""
    }
    var text: String { attribute("AXValue") as? String ?? "" }
    func text(in range: NSRange) -> String? {
        var span = CFRange(location: range.location, length: range.length)
        var value: CFTypeRef?
        guard let parameter = AXValueCreate(.cfRange, &span),
              AXUIElementCopyParameterizedAttributeValue(self, kAXStringForRangeParameterizedAttribute as CFString,
                                                        parameter, &value) == .success else { return nil }
        return value as? String
    }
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

    // 地址栏聚焦时没有网页祖先。并排网页或侧栏同时可见时，不能猜测目标文档。
    func onlyWebArea() -> AXUIElement? {
        var document: AXUIElement?
        var pending = [self]
        let deadline = ProcessInfo.processInfo.systemUptime + 1
        while let node = pending.popLast() {
            guard ProcessInfo.processInfo.systemUptime < deadline else { return nil }
            let role = node.role
            if role == "AXWebArea" {
                guard document == nil else { return nil }
                document = node
            } else if !["AXTextArea", "AXTextField", "AXStaticText", "AXImage"].contains(role) {
                pending.append(contentsOf: node.children)
            }
        }
        return document
    }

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

    func verifiedBody(_ draft: Draft, expected: String? = nil) -> String? {
        guard draft.hasTitle(title.text) else { return nil }
        let text = body.text
        if draft.platform == .aliyun {
            let length = body.attribute("AXNumberOfCharacters") as? Int
            return draft.matchesMarkdown(text, length: length, readRange: body.text(in:)) ? draft.body : nil
        }
        if let expected {
            guard draft.matchesSavedBody(expected, text) else { return nil }
        } else if !draft.matchesPastedText(text) { return nil }
        return text
    }

    init?(_ document: AXUIElement, _ draft: Draft, verifying: Bool = false) {
        // 新版公众号把无标签标题放在作者框前，正文单独放在 UEditor 中。
        if draft.platform == .weixin, let article = document.first({ $0.domID == "js_appmsg_editor" }) {
            var titles: [AXUIElement] = []
            let author = article.first { node in
                if node.role == "AXTextArea" { titles.append(node) }
                return node.domID == "author"
            }
            guard author != nil, let editor = article.first({ $0.domID == "ueditor_0" }) else { return nil }
            var bodies: [AXUIElement] = []
            _ = editor.first { node in
                if node.role == "AXTextArea" { bodies.append(node) }
                return bodies.count > 1
            }
            guard draft.acceptsFieldPair(titles: titles.map(\.label), bodies: bodies.map(\.label)),
                  !CFEqual(titles[0], bodies[0]) else { return nil }
            self.title = titles[0]
            self.body = bodies[0]
            return
        }
        if draft.platform == .zhihu || draft.platform == .x {
            var fields: [AXUIElement] = []
            var hasBodyHint = false
            _ = document.first({ node in
                let role = node.role
                if fields.count == 1 && role == "AXStaticText" {
                    if draft.platform == .x ? Draft.xBodyHints.contains(node.staticText) : node.staticText == "请输入正文" {
                        hasBodyHint = true
                    }
                }
                // Chrome 也可能把 DraftJS 的正文暴露为 AXTextField，不能将搜索框当成正文。
                let xBody = draft.platform == .x && role == "AXTextField" &&
                    (node.attribute("AXDOMClassList") as? [String])?.contains("public-DraftEditor-content") == true
                if role == "AXTextArea" || xBody || (role == "AXTextField" &&
                    draft.matchesTitle(role: role, label: node.label, value: node.text, verifying: verifying)) {
                    if draft.platform == .x && fields.count == 1 && Draft.xBodyHints.contains(node.label) { hasBodyHint = true }
                    fields.append(node)
                }
                return fields.count > 2
            }, depth: draft.platform == .x ? 40 : 24)
            guard let first = fields.first,
                  draft.acceptsFieldPair(titles: [first.label], bodies: fields.dropFirst().map(\.label)),
                  draft.matchesTitle(role: first.role, label: first.label, value: first.text, verifying: verifying) ||
                  (!verifying && draft.canUseBlankTitle(hasBodyHint: hasBodyHint, label: first.label, value: first.text))
            else { return nil }
            self.title = first
            self.body = fields[1]
            return
        }
        guard let title = document.first({ node in
            if draft.platform == .weixin, ["AXTextArea", "AXTextField"].contains(node.role),
               ["title", "js_title_place"].contains(node.domID) { return true }
            return draft.matchesTitle(role: node.role, label: node.label, value: node.text, verifying: verifying)
        }) else { return nil }
        var foundTitle = false
        var bodies: [AXUIElement] = []
        _ = document.first { node in
            if CFEqual(node, title) { foundTitle = true; return false }
            guard foundTitle, node.role == "AXTextArea", !node.label.contains("摘要") else { return false }
            if draft.platform == .weixin && (["author", "js_description", "digest"].contains(node.domID) ||
                                            node.label.contains("作者")) { return false }
            bodies.append(node)
            return draft.platform == .aliyun || bodies.count > 1
        }
        guard let body = bodies.first, draft.platform == .aliyun ||
              draft.acceptsFieldPair(titles: [title.label], bodies: bodies.map(\.label)) else { return nil }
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
        // 侧栏也可能是网页。沿当前焦点向上找最外层文档，避免误选侧栏或正文 iframe。
        var node = app?.element("AXFocusedUIElement")
        var document: AXUIElement?
        for _ in 0..<40 {
            guard let element = node, !CFEqual(element, window) else { break }
            if element.role == "AXWebArea" { document = element }
            node = element.element("AXParent")
        }
        guard let node, CFEqual(node, window) else { return nil }
        if document == nil { document = window.onlyWebArea() }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              let current = app?.element("AXFocusedWindow"), CFEqual(current, window) else { return nil }
        return document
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
    private func sendKey(_ key: Int, modifiers: CGEventFlags) -> Bool {
        guard let down = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(key), keyDown: true),
              let up = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(key), keyDown: false) else { return false }
        down.flags = modifiers
        up.flags = modifiers
        down.postToPid(pid)
        up.postToPid(pid)
        return true
    }

    private func saveDraft(_ button: AXUIElement, for draft: Draft, active: () -> Bool) -> Bool {
        guard draft.platform == .aliyun else { return button.press() }
        // 阿里云更新时 AXPress 会返回成功但保留旧正文。只对已聚焦的「存为草稿」按一次空格。
        guard button.attribute("AXEnabled") as? Bool == true, active(),
              AXUIElementSetAttributeValue(button, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success else { return false }
        Thread.sleep(forTimeInterval: 0.3)
        guard active(), let focused = app?.element("AXFocusedUIElement"), CFEqual(button, focused),
              draft.matchesSave(role: focused.role, label: focused.label), active() else { return false }
        return sendKey(kVK_Space, modifiers: [])
    }

    private func paste(_ content: String, into key: KeyPath<Fields, AXUIElement>, original: String,
                       on document: AXUIElement, for draft: Draft, active: () -> Bool, didPaste: () -> Void) -> Bool {
        func focused(_ field: AXUIElement) -> Bool {
            guard active(), let focused = app?.element("AXFocusedUIElement") else { return false }
            return CFEqual(focused, field)
        }
        // 打开编辑器时控件可能重建。仅在派发粘贴前重试聚焦，绝不重发粘贴。
        let field: AXUIElement? = wait(4) {
            guard active(), let fields = Fields(document, draft, verifying: key == \.body),
                  key == \.title || draft.hasTitle(fields.title.text) else { return nil }
            let candidate = fields[keyPath: key]
            guard candidate.text == original, active() else { return nil }
            if !focused(candidate) && active() {
                AXUIElementSetAttributeValue(candidate, kAXFocusedAttribute as CFString, kCFBooleanTrue)
            }
            return focused(candidate) ? candidate : nil
        }
        guard let field else {
            log.error("Editor field did not receive focus")
            return false
        }
        let replacing = draft.remoteId != nil && !draft.isBlankField(original)
        if replacing {
            guard focused(field), sendKey(kVK_ANSI_A, modifiers: .maskCommand),
                  wait(2, { (field.attribute("AXSelectedText") as? String)?.isEmpty == false ? true : nil }) == true else {
                log.error("Could not select existing editor text")
                return false
            }
        }
        let selection = field.attribute("AXSelectedText") as? String
        guard replacing == (selection?.isEmpty == false) else { return false }
        // 不读取原剪贴板。只有编辑器字段仍有焦点，且剪贴板未被其他进程改写时才粘贴。
        let board = NSPasteboard.general
        guard focused(field) else { return false }
        board.clearContents()
        let html = key == \.body && draft.platform != .aliyun
        guard board.setString(content, forType: html ? .html : .string) else { return false }
        // DraftJS 会同时检查 text/plain 和 text/html，粘贴后仍逐段核对内容。
        if html, draft.platform == .x, !board.setString(draft.renderedText(content), forType: .string) { return false }
        let version = board.changeCount
        // 系统提示可能短暂抢走焦点。只在同一文档、原输入框和选区均未变化时粘贴。
        guard wait(2, { focused(field) ? true : nil }) == true,
              field.text == original, selection == field.attribute("AXSelectedText") as? String,
              focused(field), version == board.changeCount, sendKey(kVK_ANSI_V, modifiers: .maskCommand) else {
            log.error("Editor selection, focus or clipboard changed before paste")
            return false
        }
        didPaste()
        // 派发按键不代表内容已插入，不能把仍被选中的旧正文当作本次保存结果。
        return wait(5, {
            guard active(), let updated = Fields(document, draft, verifying: true),
                  draft.hasTitle(updated.title.text) else { return nil }
            let result = updated[keyPath: key]
            guard (result.attribute("AXSelectedText") as? String)?.isEmpty != false, !result.text.isEmpty else { return nil }
            return true
        }) == true
    }

    private func wait<T>(_ seconds: Int, untilInterrupted interrupted: () -> Bool = { false }, _ check: () -> T?) -> T? {
        let deadline = Date().addingTimeInterval(Double(seconds))
        repeat {
            if let result = check() { return result }
            Thread.sleep(forTimeInterval: 0.45)
        } while Date() < deadline && !interrupted()
        return nil
    }

    private func openWeixinArticle(_ draft: Draft, in chromeURL: URL, from start: AXUIElement) -> Bool {
        let target: (AXUIElement, URL)? = wait(20) {
            guard let home = page(), !CFEqual(home, start), let address = home.url,
                  let editor = draft.weixinEditorURL(from: address) else { return nil }
            return (home, editor)
        }
        guard let (home, editor) = target, home.url.flatMap(draft.weixinEditorURL) == editor else { return false }
        return openEditor(editor, in: chromeURL, from: home)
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
            guard let document = current(draft), CFEqual(document, page), let id = document.url.flatMap(draft.id),
                  let fields = Fields(document, draft, verifying: true), fields.verifiedBody(draft) != nil,
                  let active = current(draft), CFEqual(active, document), active.url.flatMap(draft.id) == id else { return nil }
            continuation = (active, draft.platform, ProcessInfo.processInfo.systemUptime)
            return id
        }
    }

    func run(_ draft: Draft) -> Receipt {
        let interrupted = Receipt(draft, "failed", reason: .foreground)
        let previous = continuation
        continuation = nil
        guard let browser = NSWorkspace.shared.frontmostApplication, browser.bundleIdentifier == ChromeAccess.bundleID,
              let chromeURL = browser.bundleURL else {
            log.error("Chrome is not the foreground application")
            return interrupted
        }
        pid = browser.processIdentifier
        app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app!, 1)
        // Chrome 首次开启无障碍树时，窗口可能先于网页节点出现。
        let source: (AXUIElement, URL)? = wait(3) {
            guard let page = page(), let url = page.url else { return nil }
            return (page, url)
        }
        guard let (start, startURL) = source else {
            log.error("Could not locate the foreground article page")
            return interrupted
        }
        let fromBatch = previous.map {
            draft.canFollow($0.platform, secondsElapsed: ProcessInfo.processInfo.systemUptime - $0.finished,
                            samePage: CFEqual($0.page, start))
        } ?? false
        guard startURL.absoluteString == Request.origin + "/admin/articles" || fromBatch else {
            log.error("Foreground document is not the article manager or the previous editor")
            return interrupted
        }
        guard openEditor(draft.editor, in: chromeURL, from: start) else {
            log.error("Could not open editor in the originating Chrome instance")
            return interrupted
        }
        func unavailable() -> Receipt {
            guard let last = page() else { return interrupted }
            if !CFEqual(start, last), let url = last.url, draft.isSignIn(url) {
                return Receipt(draft, "needs_auth")
            }
            return Receipt(draft, "failed", reason: .editor)
        }
        if draft.platform == .weixin && !openWeixinArticle(draft, in: chromeURL, from: start) {
            log.error("Could not open the Weixin article editor")
            return unavailable()
        }
        // 一旦进入目标编辑页就锁定文档，不能在等控件时换到另一个同平台标签。
        var editor: AXUIElement?
        var target = EditorTarget(draft)
        if draft.platform == .x && draft.remoteId == nil {
            let list: AXUIElement? = wait(20) {
                guard let list = page(), !CFEqual(start, list), list.url == draft.editor else { return nil }
                return list
            }
            guard let list else { return unavailable() }
            var leftList = false
            let button: AXUIElement? = wait(12, untilInterrupted: { leftList }) {
                guard let active = page(), CFEqual(active, list), let url = active.url, url == draft.editor else {
                    leftList = true
                    return nil
                }
                return list.first({ node in
                    draft.canCreateX(at: url, role: node.role, label: node.label) &&
                        (node.role != "AXLink" || node.url == url) && node.attribute("AXEnabled") as? Bool == true
                }, depth: 40)
            }
            guard let button else { return unavailable() }
            guard let active = page(), CFEqual(active, list), let address = active.url,
                  target.startX(at: address, role: button.role, label: button.label) else { return interrupted }
            editor = list
            // 按下时 X 即可生成空稿，任何不确定结果都不再次点击。
            guard button.press() else { return target.pending(.editor) }
        }
        func active() -> Bool {
            guard let editor, !target.interrupted else { return false }
            let current = page()
            return target.observe(current?.url, sameDocument: current.map { CFEqual(editor, $0) } ?? false)
        }
        let baseline: Fields? = wait(27, untilInterrupted: { target.interrupted }) {
            if editor == nil, let candidate = current(draft), !CFEqual(start, candidate) { editor = candidate }
            guard let document = editor, active(), !target.creatingX || target.remoteId != nil,
                  let fields = Fields(document, draft) else { return nil }
            if draft.remoteId != nil && draft.isBlankTitle(fields.title.text) { return nil }
            return fields
        }
        guard let document = editor, let fields = baseline, active() else {
            if editor == nil { log.error("Did not reach a recognized editor address") }
            else if target.interrupted { log.error("Editor changed before input") }
            else { log.error("Editor fields unavailable") }
            // 登录重定向会替换整份文档。仅在尚未写入时按平台的登录地址判定。
            if let last = page(), !CFEqual(last, start), let url = last.url, draft.isSignIn(url) { return unavailable() }
            if target.creatingX {
                // 尚未确认空白编辑器，不关联可能由用户手动打开的其他草稿。
                return Receipt(draft, "pending", reason: target.interrupted ? .foreground : .editor)
            }
            return target.interrupted ? interrupted : unavailable()
        }
        // 新建页如果恢复了旧的本地草稿，不能覆盖这份未关联的稿件。
        let originalTitle = fields.title.text
        let originalBody = fields.body.text
        if draft.remoteId == nil && !draft.isBlankEditor(title: originalTitle, body: originalBody) {
            return Receipt(draft, "failed", reason: .existing)
        }
        let started = Date()
        func didPaste() { target.didPaste = true }
        if !draft.hasTitle(originalTitle) {
            guard paste(draft.title, into: \.title, original: originalTitle, on: document, for: draft,
                        active: active, didPaste: didPaste) else {
                log.error("Could not confirm the title")
                return target.pending(.title)
            }
        }
        guard paste(draft.body, into: \.body, original: originalBody, on: document, for: draft,
                    active: active, didPaste: didPaste) else {
            log.error("Could not paste the body")
            return target.pending(.body)
        }

        // 阿里云和 X 在正文失焦后提交变更，直接回查可能仍读到旧值。
        if draft.platform == .aliyun || draft.platform == .x {
            let blurred: Bool? = wait(5, untilInterrupted: { target.interrupted }) {
                guard active(), let current = Fields(document, draft, verifying: true),
                      current.verifiedBody(draft) != nil, active() else { return nil }
                AXUIElementSetAttributeValue(current.title, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                guard let focused = app?.element("AXFocusedUIElement"), CFEqual(focused, current.title) else { return nil }
                return true
            }
            guard blurred == true else {
                log.error("Could not finish editing the draft body")
                return target.pending(.body)
            }
        }
        // 粘贴会重建正文控件。等同一页的标题和正文稳定后再读取，不能继续使用旧节点。
        Thread.sleep(forTimeInterval: 1.2)
        let expected: String? = wait(10, untilInterrupted: { target.interrupted }) {
            guard active(), let fields = Fields(document, draft, verifying: true) else { return nil }
            return fields.verifiedBody(draft)
        }
        guard let expected else {
            log.error("Could not verify the foreground editor after paste")
            return target.pending(.body)
        }
        if draft.platform != .zhihu && draft.platform != .x {
            guard active(), let save = document.first({ draft.matchesSave(role: $0.role, label: $0.label) }),
                  active(), saveDraft(save, for: draft, active: active) else {
                log.error("Could not confirm or save the draft")
                return target.pending(.save)
            }
        }
        if draft.platform == .aliyun {
            let acknowledged: AXUIElement? = wait(5, untilInterrupted: { target.interrupted }) {
                guard active() else { return nil }
                return document.first { $0.role == "AXStaticText" && $0.staticText == "保存草稿成功" }
            }
            if acknowledged == nil { log.error("No Aliyun confirmation before draft readback") }
        }
        // 第一次保存会由网站分配 ID。重新打开草稿，核对正文及标题，避免将本地输入当作落库成功。
        guard let url: URL = wait(draft.platform == .aliyun ? 8 : 35, untilInterrupted: { target.interrupted }, {
            guard active(), let url = document.url, draft.id(url) != nil, draft.id(url) == target.remoteId else { return nil }
            return url
        }), let id = draft.id(url) else {
            if active(), let id = readAliyunDraft(draft, since: started, from: document, in: chromeURL) {
                return Receipt(draft, "draft", id)
            }
            log.error("Could not verify a new draft ID in the editor or draft list")
            return target.pending(.readback)
        }
        Thread.sleep(forTimeInterval: draft.platform == .weixin ? 3 : 7)
        guard active(), document.url == url, openEditor(url, in: chromeURL, from: document) else {
            log.error("Could not reopen the saved editor")
            return target.pending(.readback)
        }
        var previousRead: AXUIElement?
        func readBack(_ seconds: Int, from source: AXUIElement) -> AXUIElement? {
            wait(seconds) {
                guard let reloaded = current(draft), let address = reloaded.url, draft.id(address) == id,
                      !CFEqual(reloaded, document), !CFEqual(reloaded, source),
                      let result = Fields(reloaded, draft, verifying: true) else { return nil }
                if previousRead == nil { previousRead = reloaded }
                guard result.verifiedBody(draft, expected: expected) != nil,
                      let active = current(draft), CFEqual(active, reloaded), active.url.flatMap(draft.id) == id else { return nil }
                return reloaded
            }
        }
        let updatingAliyun = draft.platform == .aliyun && draft.remoteId != nil
        var verified = readBack(30, from: document)
        // 同号更新后首屏可能仍是旧稿。只再读一次，绝不重发保存。
        if verified == nil, updatingAliyun, let previousRead, let page = current(draft),
           CFEqual(page, previousRead), let address = page.url,
           let fields = Fields(page, draft, verifying: true), fields.title.text == draft.title,
           draft.canRecheckUpdate(at: address, previous: originalBody, loaded: fields.body.text),
           openEditor(draft.editor, in: chromeURL, from: page) {
            log.notice("Rechecking unchanged Aliyun draft")
            verified = readBack(18, from: page)
        }
        guard let verified else {
            log.error("Draft readback did not match")
            return target.pending(.readback)
        }
        continuation = (verified, draft.platform, ProcessInfo.processInfo.systemUptime)
        return Receipt(draft, "draft", id)
    }
}
