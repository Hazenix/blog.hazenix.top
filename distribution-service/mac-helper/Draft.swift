import Foundation

enum Platform: String, Codable { case zhihu, aliyun }

struct Draft: Codable {
    let taskId: UUID
    let platform: Platform
    let title: String
    let remoteId: String?
    let body: String

    static func validId(_ id: String) -> Bool {
        id.range(of: #"^[1-9][0-9]{0,29}\z"#, options: .regularExpression) != nil
    }

    var valid: Bool {
        !title.isEmpty && !body.isEmpty && !title.contains(where: { $0.isNewline }) &&
            title.utf16.count <= (platform == .zhihu ? 100 : 255) && (remoteId.map(Self.validId) ?? true)
    }

    var editor: URL {
        switch platform {
        case .zhihu:
            return URL(string: "https://zhuanlan.zhihu.com" + (remoteId.map { "/p/\($0)/edit" } ?? "/write"))!
        case .aliyun:
            return URL(string: "https://developer.aliyun.com/article/new" + (remoteId.map { "?edit=\($0)" } ?? ""))!
        }
    }

    // 阿里云加载完成后会在新建和编辑地址上追加 #/，其他片段仍不允许。
    private func editorAddress(_ url: URL) -> String {
        let value = url.absoluteString
        return platform == .aliyun && value.hasSuffix("#/") ? String(value.dropLast(2)) : value
    }

    func id(_ url: URL) -> String? {
        let value = editorAddress(url)
        let prefix = platform == .zhihu ? "https://zhuanlan.zhihu.com/p/" : "https://developer.aliyun.com/article/new?edit="
        let suffix = platform == .zhihu ? "/edit" : ""
        guard value.hasPrefix(prefix), value.hasSuffix(suffix) else { return nil }
        let id = String(value.dropFirst(prefix.count).dropLast(suffix.count))
        return Self.validId(id) ? id : nil
    }

    func accepts(_ url: URL) -> Bool {
        editorAddress(url) == editor.absoluteString || (remoteId == nil && id(url) != nil)
    }

    func matchesSavedBody(_ expected: String, _ actual: String) -> Bool {
        guard !actual.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        if expected == actual { return true }
        // 阿里云会删掉结尾换行。Markdown 的缩进、空格和正文中的空行都须保留。
        if platform == .aliyun {
            return expected.hasPrefix(actual) && expected.dropFirst(actual.count).allSatisfy(\.isNewline)
        }
        // 知乎富文本落库后会整理段首、段尾及空白行，逐行核对所有非空段落。
        func paragraphs(_ text: String) -> [String] {
            text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        }
        return paragraphs(expected) == paragraphs(actual)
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

    // 已有的知乎草稿在辅助功能树中可能只给出实际标题，不再显示 placeholder。
    func matchesTitle(role: String, label: @autoclosure () -> String, value: @autoclosure () -> String,
                      verifying: Bool = false) -> Bool {
        guard role == "AXTextArea" || role == "AXTextField" else { return false }
        let hint = label()
        if hint == "标题" || hint.hasPrefix(platform == .zhihu ? "请输入标题" : "请填写标题") { return true }
        return platform == .zhihu && (remoteId != nil || verifying) && role == "AXTextArea" && value() == title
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
        }
    }

    func canFollow(_ previous: Platform, secondsElapsed: TimeInterval, samePage: Bool) -> Bool {
        samePage && previous != platform && (0..<20).contains(secondsElapsed)
    }
}

struct Receipt: Encodable {
    let taskId: String
    let state: String
    let remoteId: String?
    init(_ draft: Draft, _ state: String, _ remoteId: String? = nil) {
        self.taskId = draft.taskId.uuidString.lowercased()
        self.state = state
        self.remoteId = remoteId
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
