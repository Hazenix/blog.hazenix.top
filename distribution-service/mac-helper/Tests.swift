import Foundation

@main
struct Tests {
    static func main() throws {
        let id = "9223372036854775808"
        let newDraft = Draft(taskId: UUID(), platform: .zhihu, title: "文章", remoteId: nil, body: "<p>文章</p>")
        let update = Draft(taskId: UUID(), platform: .aliyun, title: "文章", remoteId: id, body: "内容")
        assert(newDraft.valid && update.valid)
        assert(update.editor.absoluteString == "https://developer.aliyun.com/article/new?edit=\(id)")
        assert(update.accepts(update.editor))
        assert(!update.accepts(URL(string: "https://developer.aliyun.com/article/new")!))
        assert(!update.accepts(URL(string: "https://developer.aliyun.com/article/new?edit=123")!))
        assert(!newDraft.accepts(URL(string: "https://zhuanlan.zhihu.com.evil.org/write")!))
        assert(!newDraft.accepts(URL(string: "https://zhuanlan.zhihu.com/p/123")!))
        assert(newDraft.id(URL(string: "https://zhuanlan.zhihu.com/p/123/edit")!) == "123")
        assert(!newDraft.accepts(URL(string: "https://www.zhihu.com/signin")!))
        assert(!newDraft.accepts(URL(string: "https://zhuanlan.zhihu.com:8443/write")!))
        assert(!newDraft.accepts(URL(string: "https://zhuanlan.zhihu.com/write?returnTo=https://example.org")!))
        let header = "POST /draft HTTP/1.1\r\nHost: 127.0.0.1:47823\r\nOrigin: https://blog.hazenix.top\r\nContent-Type: application/json\r\nX-Hazenix-Draft: 1\r\nContent-Length: 1024"
        assert(Request(header)?.length == 1024)
        for bad in [header + "\r\nContent-Length: 4", header + "\r\nTransfer-Encoding: chunked",
                    header.replacingOccurrences(of: "blog.hazenix.top", with: "untrusted.example"),
                    header.replacingOccurrences(of: "127.0.0.1", with: "localhost.evil"),
                    header.replacingOccurrences(of: "1024", with: "9999999999"),
                    header.replacingOccurrences(of: "application/json", with: "text/plain"),
                    header.replacingOccurrences(of: "X-Hazenix-Draft", with: "Fake"),
                    header.replacingOccurrences(of: "/draft", with: "/publish")] {
            assert(Request(bad) == nil)
        }
        let receipt = Receipt(newDraft, "draft", "123")
        let decoded = try JSONDecoder().decode(Draft.self, from: JSONEncoder().encode(newDraft))
        assert(decoded.taskId == newDraft.taskId)
        assert(receipt.taskId == newDraft.taskId.uuidString.lowercased() && receipt.remoteId == "123")
        print("PASS: editor origins, draft IDs, request validation, receipt")
    }
}
