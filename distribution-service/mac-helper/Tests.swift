import Foundation
import ApplicationServices

@main
struct Tests {
    static func main() throws {
        let probe = ChromeAccess.options(prompt: false)
        let request = ChromeAccess.options(prompt: true)
        assert(probe[kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String] == nil)
        assert(request[kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String] as? Bool == true)
        if #available(macOS 27.3, *) {
            for options in [probe, request] {
                assert(options["AXTrustedCheckOptionTargetBundleIdentifier"] as? String == "com.google.Chrome")
            }
        } else { assert(probe.isEmpty) }
        let id = "9223372036854775808"
        let newDraft = Draft(taskId: UUID(), platform: .zhihu, title: "文章", remoteId: nil, body: "<p>文章</p>")
        let update = Draft(taskId: UUID(), platform: .aliyun, title: "文章", remoteId: id, body: "内容")
        assert(newDraft.valid && update.valid)
        assert(update.editor.absoluteString == "https://developer.aliyun.com/article/new?edit=\(id)")
        assert(update.accepts(update.editor))
        let aliyun = Draft(taskId: UUID(), platform: .aliyun, title: "文章", remoteId: nil, body: "内容")
        let routed = URL(string: update.editor.absoluteString + "#/")!
        assert(aliyun.accepts(URL(string: aliyun.editor.absoluteString + "#/")!))
        assert(aliyun.id(routed) == id && update.accepts(routed))
        assert(!update.accepts(URL(string: aliyun.editor.absoluteString + "?edit=123#/")!))
        for suffix in ["#/other", "#/../", "?next=other#/", "#/#/"] {
            assert(!aliyun.accepts(URL(string: aliyun.editor.absoluteString + suffix)!))
            assert(!update.accepts(URL(string: update.editor.absoluteString + suffix)!))
        }
        assert(!newDraft.accepts(URL(string: newDraft.editor.absoluteString + "#/")!))
        assert(!update.accepts(URL(string: "https://developer.aliyun.com/article/new")!))
        assert(!update.accepts(URL(string: "https://developer.aliyun.com/article/new?edit=123")!))
        assert(!newDraft.accepts(URL(string: "https://zhuanlan.zhihu.com.evil.org/write")!))
        assert(!newDraft.accepts(URL(string: "https://zhuanlan.zhihu.com/p/123")!))
        assert(newDraft.id(URL(string: "https://zhuanlan.zhihu.com/p/123/edit")!) == "123")
        assert(!newDraft.accepts(URL(string: "https://www.zhihu.com/signin")!))
        assert(!newDraft.accepts(URL(string: "https://zhuanlan.zhihu.com:8443/write")!))
        assert(!newDraft.accepts(URL(string: "https://zhuanlan.zhihu.com/write?returnTo=https://example.org")!))
        let existing = Draft(taskId: UUID(), platform: .zhihu, title: "原题", remoteId: id, body: "<p>新正文</p>")
        assert(existing.matchesTitle(role: "AXTextArea", label: "", value: "原题"))
        assert(!existing.matchesTitle(role: "AXTextArea", label: "", value: "其他稿件"))
        assert(!existing.matchesTitle(role: "AXStaticText", label: "标题", value: "原题"))
        assert(!newDraft.matchesTitle(role: "AXTextArea", label: "", value: "文章"))
        assert(newDraft.matchesTitle(role: "AXTextArea", label: "", value: "文章", verifying: true))
        assert(newDraft.matchesTitle(role: "AXTextArea", label: "请输入标题（最多 100 个字）", value: ""))
        assert(update.matchesTitle(role: "AXTextField", label: "请填写标题", value: ""))
        let login = URL(string: "https://account.aliyun.com/login/login.htm?redirect=test")!
        assert(update.isSignIn(login) && !update.accepts(login))
        assert(!existing.isSignIn(login))
        assert(!update.isSignIn(URL(string: "https://account.aliyun.com.evil.example/login/login.htm")!))
        assert(!update.isSignIn(URL(string: "https://account.aliyun.com/other")!))
        assert(!update.isSignIn(URL(string: "http://account.aliyun.com/login/login.htm")!))
        assert(existing.isSignIn(URL(string: "https://www.zhihu.com/signin?next=test")!))
        assert(update.canFollow(.zhihu, secondsElapsed: 2, samePage: true))
        assert(!update.canFollow(.aliyun, secondsElapsed: 2, samePage: true))
        assert(!update.canFollow(.zhihu, secondsElapsed: 30, samePage: true))
        assert(!update.canFollow(.zhihu, secondsElapsed: 2, samePage: false))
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
        print("PASS: Chrome permission scope, title matching, sign-in redirects, sequential drafts, editor origins, draft IDs, request validation, receipt")
    }
}
