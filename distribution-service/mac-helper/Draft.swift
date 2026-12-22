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

    func id(_ url: URL) -> String? {
        let value = url.absoluteString
        let prefix = platform == .zhihu ? "https://zhuanlan.zhihu.com/p/" : "https://developer.aliyun.com/article/new?edit="
        let suffix = platform == .zhihu ? "/edit" : ""
        guard value.hasPrefix(prefix), value.hasSuffix(suffix) else { return nil }
        let id = String(value.dropFirst(prefix.count).dropLast(suffix.count))
        return Self.validId(id) ? id : nil
    }

    func accepts(_ url: URL) -> Bool {
        url == editor || (remoteId == nil && id(url) != nil)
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
