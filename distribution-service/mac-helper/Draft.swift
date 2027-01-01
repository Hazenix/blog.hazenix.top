import Foundation

enum Platform: String, Codable, CaseIterable { case zhihu, aliyun, weixin, x }

struct HelperStatus: Encodable {
    let ready: Bool
    let helper = "hazenix-chrome-v1"
    let platforms = Platform.allCases
}

// 公众号登录和文章阅读共用域名，只有图文编辑页可以写入。
private struct WeixinEditor {
    let id: String?

    init?(_ url: URL) {
        guard url.absoluteString.hasPrefix("https://mp.weixin.qq.com/cgi-bin/appmsg?"),
              let address = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let items = address.queryItems else { return nil }
        func values(_ key: String) -> [String] {
            items.filter { $0.name == key }.map { $0.value ?? "" }
        }
        let template = values("t")
        let ids = values("appmsgid")
        guard values("action") == ["edit"], values("type") == ["77"],
              template == ["media/appmsg_edit"] || template == ["media/appmsg_edit_v2"],
              ids.isEmpty || (ids.count == 1 && Draft.validId(ids[0])) else { return nil }
        self.id = ids.first
    }
}

struct Draft: Codable {
    let taskId: UUID
    let platform: Platform
    let title: String
    let remoteId: String?
    let body: String

    static func validId(_ id: String) -> Bool {
        id.range(of: #"^[1-9][0-9]{0,29}\z"#, options: .regularExpression) != nil
    }

    private static let xArticles = "https://x.com/compose/articles"

    private func acceptsId(_ id: String) -> Bool {
        Self.validId(id) && (platform != .x || id.count <= 19)
    }

    var valid: Bool {
        let limit = switch platform { case .zhihu, .x: 100; case .aliyun: 255; case .weixin: 64 }
        return !title.isEmpty && !body.isEmpty && !title.contains(where: { $0.isNewline }) &&
            title.utf16.count <= limit && (remoteId.map(acceptsId) ?? true)
    }

    var editor: URL {
        switch platform {
        case .zhihu:
            return URL(string: "https://zhuanlan.zhihu.com" + (remoteId.map { "/p/\($0)/edit" } ?? "/write"))!
        case .aliyun:
            return URL(string: "https://developer.aliyun.com/article/new" + (remoteId.map { "?edit=\($0)" } ?? ""))!
        case .weixin:
            return URL(string: "https://mp.weixin.qq.com/")!
        case .x:
            return URL(string: Self.xArticles + (remoteId.map { "/edit/\($0)" } ?? ""))!
        }
    }

    // 首页「文章」是静态文字，AXPress 成功也可能不跳转。仅在同站编辑页沿用首页临时参数。
    func weixinEditorURL(from home: URL) -> URL? {
        guard platform == .weixin, home.absoluteString.hasPrefix("https://mp.weixin.qq.com/cgi-bin/home?"),
              let items = URLComponents(url: home, resolvingAgainstBaseURL: false)?.queryItems,
              remoteId.map(Self.validId) ?? true else { return nil }
        let tokens = items.filter { $0.name == "token" }
        guard tokens.count == 1, let token = tokens[0].value, Self.validId(token) else { return nil }
        let target = remoteId.map { "appmsgid=\($0)" } ?? "isNew=1"
        return URL(string: "https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&type=77&\(target)&token=\(token)&lang=zh_CN")
    }

    // 阿里云加载完成后会在新建和编辑地址上追加 #/，其他片段仍不允许。
    private func editorAddress(_ url: URL) -> String {
        let value = url.absoluteString
        return platform == .aliyun && value.hasSuffix("#/") ? String(value.dropLast(2)) : value
    }

    func id(_ url: URL) -> String? {
        let value = editorAddress(url)
        let prefix: String
        switch platform {
        case .zhihu: prefix = "https://zhuanlan.zhihu.com/p/"
        case .aliyun: prefix = "https://developer.aliyun.com/article/new?edit="
        case .x: prefix = Self.xArticles + "/edit/"
        case .weixin: return WeixinEditor(url)?.id
        }
        let suffix = platform == .zhihu ? "/edit" : ""
        guard value.hasPrefix(prefix), value.hasSuffix(suffix) else { return nil }
        let id = String(value.dropFirst(prefix.count).dropLast(suffix.count))
        return acceptsId(id) ? id : nil
    }

    // X 列表只能点一次新建。输入时必须已经进入带稿号的编辑页。
    func canCreateX(at url: URL, role: String, label: @autoclosure () -> String) -> Bool {
        guard platform == .x, remoteId == nil, url.absoluteString == Self.xArticles else { return false }
        return (role == "AXButton" && ["create", "Create", "撰写", "Write"].contains(label())) ||
            (role == "AXLink" && ["撰写", "Write"].contains(label()))
    }

    func accepts(_ url: URL) -> Bool {
        if platform == .x {
            guard let current = id(url) else { return false }
            return remoteId == nil || remoteId == current
        }
        if platform == .weixin {
            guard let page = WeixinEditor(url) else { return false }
            return remoteId == nil || page.id == remoteId
        }
        return editorAddress(url) == editor.absoluteString || (remoteId == nil && id(url) != nil)
    }

    // 输入来自禁用原始 HTML 的 MarkdownIt。
    func renderedText(_ html: String) -> String {
        html.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&amp;", with: "&")
    }

    private static let zhihuCaption = "添加图片注释，不超过 140 字（可选）"
    private static let zhihuLinkBreak = "\u{200b}\n"

    func matchesPastedText(_ actual: String) -> Bool {
        func visible(_ value: String) -> [Substring] {
            value.replacingOccurrences(of: "\u{fffc}", with: "").split(whereSeparator: \.isWhitespace)
        }
        let expected = visible(renderedText(body))
        let received = visible(actual)
        guard !expected.isEmpty else { return false }
        if expected == received { return true }
        guard platform == .zhihu else { return false }
        // 知乎会在链接前插入零宽字符和换行，图片下显示图注提示。仅在原文对应节点匹配。
        var annotated = body
        if actual.contains(Self.zhihuLinkBreak) {
            annotated = annotated.replacingOccurrences(of: "<a ", with: Self.zhihuLinkBreak + "<a ")
        }
        let caption = Self.zhihuCaption
        if actual.contains(caption) {
            annotated = annotated.replacingOccurrences(of: "<img [^>]*>", with: "\n\(caption)\n", options: .regularExpression)
        }
        return annotated != body && visible(renderedText(annotated)) == received
    }

    func matchesSavedBody(_ expected: String, _ actual: String) -> Bool {
        guard !actual.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        if expected == actual { return true }
        // 阿里云会删掉结尾换行。Markdown 的缩进、空格和正文中的空行都须保留。
        if platform == .aliyun {
            return expected.hasPrefix(actual) && expected.dropFirst(actual.count).allSatisfy(\.isNewline)
        }
        // 富文本落库后会整理段首、段尾及空白行，逐行核对所有非空段落。
        func paragraphs(_ text: String) -> [String] {
            text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        }
        if paragraphs(expected) == paragraphs(actual) { return true }
        // 仅当编辑器提示在重载后变化才用原文分别校验，普通段落仍逐行匹配。
        guard platform == .zhihu, body.contains("<img ") || body.contains("<a "),
              expected.contains(Self.zhihuCaption) != actual.contains(Self.zhihuCaption) ||
              expected.contains(Self.zhihuLinkBreak) != actual.contains(Self.zhihuLinkBreak) else { return false }
        func withoutHints(_ text: String) -> [String] {
            paragraphs(text.replacingOccurrences(of: Self.zhihuLinkBreak, with: ""))
                .filter { $0 != Self.zhihuCaption }
        }
        return withoutHints(expected) == withoutHints(actual) &&
            matchesPastedText(expected) && matchesPastedText(actual)
    }

    // Chrome 的 AXValue 可能只含长文的可见部分。按 UTF-16 范围核对原文，不能把预览当全文。
    func matchesMarkdown(_ value: String, length: Int?, readRange: (NSRange) -> String?) -> Bool {
        guard let length else { return matchesSavedBody(body, value) }
        if length == value.utf16.count { return matchesSavedBody(body, value) }
        let source = body as NSString
        guard length > value.utf16.count, length <= source.length,
              matchesSavedBody(body, source.substring(to: length)) else { return false }
        var offset = 0
        while offset < length {
            let range = source.rangeOfComposedCharacterSequences(for: NSRange(location: offset, length: min(2048, length - offset)))
            guard NSMaxRange(range) <= length, readRange(range) == source.substring(with: range) else { return false }
            offset = NSMaxRange(range)
        }
        return true
    }

    // 阿里云新建页可能保存成功却不跳转。只读回本次时间段内唯一的同名稿，随后再核对全文。
    func savedDraftIndex(_ entries: [[String]], since start: Date, now: Date) -> Int? {
        guard platform == .aliyun, remoteId == nil else { return nil }
        let clock = DateFormatter()
        clock.locale = Locale(identifier: "en_US_POSIX")
        clock.timeZone = TimeZone(identifier: "Asia/Shanghai")
        clock.dateFormat = "yyyy-MM-dd HH:mm:ss"
        let matches = entries.indices.filter { index in
            let entry = entries[index]
            guard entry.count == 2, entry[0] == title, let time = clock.date(from: entry[1]) else { return false }
            return time >= start.addingTimeInterval(-1) && time <= now.addingTimeInterval(1)
        }
        return matches.count == 1 ? matches.first : nil
    }

    func isBlankField(_ value: String) -> Bool {
        value.isEmpty || (platform == .weixin && value.allSatisfy(\.isWhitespace))
    }

    private static let weixinTitlePrompt = "请在这里输入标题\n"

    func isBlankTitle(_ value: String) -> Bool {
        isBlankField(value) || (platform == .weixin && value == Self.weixinTitlePrompt)
    }

    // 微信将两个占位提示和段尾换行一并暴露为 AXValue。只认成对的完整提示。
    func isBlankEditor(title: String, body: String) -> Bool {
        if platform == .weixin && title == Self.weixinTitlePrompt && body == "从这里开始写正文\n" { return true }
        return isBlankField(title) && body.allSatisfy(\.isWhitespace)
    }

    func hasTitle(_ value: String) -> Bool {
        value == title || (platform == .weixin && value == title + "\n")
    }

    func canRecheckUpdate(at url: URL, previous: String, loaded: String) -> Bool {
        platform == .aliyun && remoteId != nil && accepts(url) && previous != body &&
            !previous.isEmpty && loaded == previous
    }

    // 编辑器重建后也要拒绝多余的文本区和相互矛盾的提示。
    func acceptsFieldPair(titles: [String], bodies: [String]) -> Bool {
        guard titles.count == 1, bodies.count == 1 else { return false }
        let hint = titles[0]
        if platform == .x {
            return (hint.isEmpty || hint == title || Self.xTitles.contains(hint)) &&
                (bodies[0].isEmpty || Self.xBodyHints.contains(bodies[0]))
        }
        return (hint.isEmpty || hint == title || matchesTitle(role: "AXTextArea", label: hint, value: "")) &&
            ["", "正文", "请输入正文", "从这里开始写正文"].contains(bodies[0])
    }

    private static let xTitles = ["Add a title", "Article Title", "Title", "添加标题", "文章标题", "标题"]
    static let xBodyHints = ["Start writing", "Start writing...", "Start writing…", "Article body", "Article Body",
                             "开始撰写", "开始撰写...", "开始撰写…", "开始写作", "开始写作…", "正文", "文章正文"]

    func canUseBlankTitle(hasBodyHint: Bool, label: String, value: String) -> Bool {
        (platform == .zhihu || platform == .x) && remoteId == nil && hasBodyHint && label.isEmpty && value.isEmpty
    }

    // 已填写的标题框在辅助功能树中可能只给出实际标题，不再显示 placeholder。
    func matchesTitle(role: String, label: @autoclosure () -> String, value: @autoclosure () -> String,
                      verifying: Bool = false) -> Bool {
        guard role == "AXTextArea" || role == "AXTextField" else { return false }
        let hint = label()
        if platform == .x {
            return Self.xTitles.contains(hint) ||
                ((verifying || remoteId != nil) && (hint.isEmpty || hint == title) && hasTitle(value()))
        }
        if platform == .weixin {
            return ["标题", "请在这里输入标题", "请输入标题", "请填写标题"].contains(hint) ||
                ((verifying || remoteId != nil) && hasTitle(value()))
        }
        if hint == "标题" || hint.hasPrefix(platform == .zhihu ? "请输入标题" : "请填写标题") { return true }
        guard remoteId != nil || verifying else { return false }
        if platform == .aliyun { return role == "AXTextField" && hint.isEmpty && value() == title }
        return role == "AXTextArea" && value() == title
    }

    func matchesSave(role: String, label: @autoclosure () -> String) -> Bool {
        guard role == "AXButton" || role == "AXLink" else { return false }
        switch platform {
        case .zhihu, .x: return false
        case .aliyun: return role == "AXButton" && label() == "存为草稿"
        case .weixin: return ["保存为草稿", "保存草稿", "存为草稿", "保存到草稿箱", "保存"].contains(label())
        }
    }

    // 登录页只用来判断是否缺少会话，绝不能将它作为可填写的编辑页。
    func isSignIn(_ url: URL) -> Bool {
        guard url.scheme == "https", url.port == nil, url.user == nil, url.password == nil else { return false }
        switch platform {
        case .zhihu:
            return url.host == "www.zhihu.com" && url.path == "/signin"
        case .aliyun:
            return ["account.aliyun.com", "passport.aliyun.com"].contains(url.host ?? "") &&
                url.path == "/login/login.htm"
        case .x:
            return url.host == "x.com" && ["/i/flow/login", "/login", "/i/premium_sign_up"].contains(url.path)
        case .weixin:
            return url.host == "mp.weixin.qq.com" && ["/", "/cgi-bin/loginpage", "/cgi-bin/login"].contains(url.path)
        }
    }

    func canFollow(_ previous: Platform, secondsElapsed: TimeInterval, samePage: Bool) -> Bool {
        samePage && previous != platform && (0..<20).contains(secondsElapsed)
    }
}

// 新建页只允许在同一文档内取得一次稿号。切页后即使又切回来，也须重新发起分发。
struct EditorTarget {
    private let draft: Draft
    var didPaste = false
    private(set) var creatingX = false
    private(set) var remoteId: String?
    private(set) var interrupted = false

    init(_ draft: Draft) {
        self.draft = draft
        remoteId = draft.remoteId
    }

    // X 在按下新建后、粘贴前就会分配稿号。沿用列表所在文档，不能切到其他草稿。
    mutating func startX(at url: URL, role: String, label: String) -> Bool {
        guard !interrupted, !creatingX, draft.canCreateX(at: url, role: role, label: label) else { return false }
        creatingX = true
        return true
    }

    mutating func observe(_ address: URL?, sameDocument: Bool) -> Bool {
        if !interrupted, sameDocument, creatingX, remoteId == nil, address == draft.editor { return true }
        guard !interrupted, sameDocument, let address, draft.accepts(address),
              ((didPaste || creatingX) && remoteId == nil) || remoteId == draft.id(address) else {
            interrupted = true
            return false
        }
        remoteId = draft.id(address)
        return true
    }

    func pending(_ reason: Receipt.Reason) -> Receipt {
        Receipt(draft, "pending", remoteId, reason: interrupted ? .foreground : reason)
    }
}

struct Receipt: Encodable {
    enum Reason: String, Encodable {
        case foreground, editor, existing, title, body, save, readback, invalid, permission
    }

    let taskId: String
    let state: String
    let remoteId: String?
    let reason: Reason?

    init(_ draft: Draft, _ state: String, _ remoteId: String? = nil, reason: Reason? = nil) {
        self.taskId = draft.taskId.uuidString.lowercased()
        self.state = state
        self.remoteId = remoteId
        self.reason = reason
    }
}

// 仅接受来自线上博客的浏览器请求。不提供代理、任意地址导航或脚本执行接口。
struct Request {
    static let origin = "https://blog.hazenix.top"
    static let port: UInt16 = 47823
    let method: String
    let length: Int

    init?(_ header: String) {
        let lines = header.components(separatedBy: "\r\n")
        guard let first = lines.first, ["GET /status HTTP/1.1", "POST /draft HTTP/1.1",
            "OPTIONS /draft HTTP/1.1", "OPTIONS /status HTTP/1.1"].contains(first) else { return nil }
        var fields: [String: String] = [:]
        for line in lines.dropFirst() {
            let pair = line.split(separator: ":", maxSplits: 1)
            guard pair.count == 2 else { return nil }
            let key = pair[0].lowercased()
            guard fields[key] == nil else { return nil }
            fields[key] = pair[1].trimmingCharacters(in: .whitespaces)
        }
        guard fields["host"] == "127.0.0.1:\(Self.port)", fields["origin"] == Self.origin,
              fields["transfer-encoding"] == nil,
              let count = Int(fields["content-length"] ?? "0"), (0...24_000_000).contains(count) else { return nil }
        method = String(first.prefix(while: { $0 != " " }))
        if method == "POST" {
            guard fields["content-type"] == "application/json", fields["x-hazenix-draft"] == "1",
                  count > 0 else { return nil }
        } else if count != 0 { return nil }
        length = count
    }
}
