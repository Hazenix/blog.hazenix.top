import Foundation
import ApplicationServices

@main
struct Tests {
    static func main() throws {
        assert(!ChromeAccess.editorConfiguration().activates)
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
        let weixin = Draft(taskId: UUID(), platform: .weixin, title: "文章", remoteId: nil, body: "<p>正文</p>")
        let wxUpdate = Draft(taskId: UUID(), platform: .weixin, title: "文章", remoteId: id, body: "<p>正文</p>")
        let status = try JSONEncoder().encode(HelperStatus(ready: true))
        let advertised = try JSONSerialization.jsonObject(with: status) as! [String: Any]
        assert(advertised["platforms"] as? [String] == ["zhihu", "aliyun", "weixin", "x"])
        let x = Draft(taskId: UUID(), platform: .x, title: "我的标题", remoteId: nil,
                      body: "<p>首发于<a href=\"https://example.org\">博客</a>（https://example.org）</p>\n<p>正文 &amp; 尾段</p>")
        let xUpdate = Draft(taskId: UUID(), platform: .x, title: x.title, remoteId: id, body: x.body)
        let list = URL(string: "https://x.com/compose/articles")!
        let xEdit = URL(string: "https://x.com/compose/articles/edit/" + id)!
        assert(x.valid && xUpdate.valid && x.editor == list && xUpdate.editor == xEdit)
        assert(!x.accepts(list) && !xUpdate.accepts(list) && x.accepts(xEdit) && xUpdate.accepts(xEdit))
        assert(x.id(xEdit) == id && xUpdate.id(xEdit) == id)
        for value in ["0", "01", id + "0", "-1", "12/3", "9?next=other", "9#", "9/", "12%20"] {
            let bad = URL(string: list.absoluteString + "/edit/" + value)!
            assert(!x.accepts(bad) && x.id(bad) == nil)
            assert(!Draft(taskId: UUID(), platform: .x, title: x.title, remoteId: value, body: x.body).valid)
        }
        for address in ["https://x.com/compose/post", "https://x.com/i/article/123",
                        "https://x.com:443/compose/articles/edit/123", "https://x.com.example.org/compose/articles/edit/123",
                        "http://x.com/compose/articles/edit/123", "https://name@x.com/compose/articles/edit/123"] {
            let url = URL(string: address)!
            assert(!x.accepts(url) && !x.canCreateX(at: url, role: "AXButton", label: "create"))
        }
        assert(x.isSignIn(URL(string: "https://x.com/i/flow/login?redirect_after_login=articles")!))
        assert(!x.isSignIn(xEdit) && !x.isSignIn(URL(string: "https://x.com.example.org/login")!))
        assert(!xUpdate.canCreateX(at: list, role: "AXButton", label: "create"))
        assert(x.canCreateX(at: list, role: "AXLink", label: "撰写"))
        for label in ["发布", "Publish", "Post", "撰写帖子", "编辑文章", "确认", "Save"] {
            assert(!x.canCreateX(at: list, role: "AXButton", label: label))
            assert(!x.matchesSave(role: "AXButton", label: label))
        }
        var xTarget = EditorTarget(x)
        assert(xTarget.startX(at: list, role: "AXButton", label: "create"))
        assert(!xTarget.startX(at: list, role: "AXButton", label: "create"))
        assert(xTarget.observe(list, sameDocument: true) && xTarget.remoteId == nil)
        assert(xTarget.observe(xEdit, sameDocument: true) && xTarget.remoteId == id)
        assert(!xTarget.observe(URL(string: list.absoluteString + "/edit/12"), sameDocument: true))
        assert(xTarget.pending(.body).remoteId == id && xTarget.pending(.body).reason == .foreground)
        var unboundX = EditorTarget(x)
        assert(!unboundX.observe(xEdit, sameDocument: true))
        var switched = EditorTarget(x)
        assert(switched.startX(at: list, role: "AXLink", label: "Write"))
        assert(!switched.observe(xEdit, sameDocument: false) && switched.remoteId == nil)
        var updatingX = EditorTarget(xUpdate)
        assert(updatingX.observe(xEdit, sameDocument: true) && !updatingX.observe(list, sameDocument: true))
        assert(x.acceptsFieldPair(titles: ["添加标题"], bodies: [""]))
        assert(x.acceptsFieldPair(titles: ["Add a title"], bodies: ["Start writing..."]))
        assert(!x.acceptsFieldPair(titles: ["添加标题"], bodies: ["评论"]))
        assert(!x.acceptsFieldPair(titles: ["添加标题"], bodies: ["", ""]))
        assert(x.matchesTitle(role: "AXTextArea", label: "Article Title", value: ""))
        assert(!x.matchesTitle(role: "AXTextArea", label: "", value: ""))
        assert(!x.matchesTitle(role: "AXTextField", label: "Search", value: x.title, verifying: true))
        assert(x.matchesTitle(role: "AXTextArea", label: "", value: x.title, verifying: true))
        assert(!x.isBlankEditor(title: "", body: "旧稿"))
        assert(x.matchesPastedText("首发于博客（https://example.org）\n正文 & 尾段"))
        assert(!x.matchesPastedText("首发于博客\n正文 & 尾段"))
        assert(!x.matchesSavedBody("正文\n尾段", "正文"))
        assert(weixin.editor.absoluteString == "https://mp.weixin.qq.com/")
        let home = URL(string: "https://mp.weixin.qq.com/cgi-bin/home?t=home/index")!
        let route = "https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&type=77"
        let blank = URL(string: route + "&isNew=1&lang=zh_CN")!
        assert(weixin.weixinEditorURL(from: home) == nil && !weixin.accepts(home))
        let signedIn = URL(string: home.absoluteString + "&token=123&action=send&appmsgid=999")!
        let create = weixin.weixinEditorURL(from: signedIn)!
        assert(weixin.accepts(create) && weixin.id(create) == nil && create.absoluteString.contains("isNew=1"))
        assert(!create.absoluteString.contains("send") && !create.absoluteString.contains("999"))
        assert(newDraft.weixinEditorURL(from: signedIn) == nil)
        for url in [signedIn.absoluteString + "&token=234", home.absoluteString + "&token=ab",
                    signedIn.absoluteString.replacingOccurrences(of: "qq.com", with: "qq.com.example.org"),
                    signedIn.absoluteString.replacingOccurrences(of: "https:", with: "http:")] {
            assert(weixin.weixinEditorURL(from: URL(string: url)!) == nil)
        }
        assert(weixin.accepts(blank) && weixin.id(blank) == nil && !wxUpdate.accepts(blank))
        let edited = wxUpdate.weixinEditorURL(from: signedIn)!
        assert(wxUpdate.accepts(edited) && weixin.id(edited) == id && !edited.absoluteString.contains("isNew"))
        assert(wxUpdate.weixinEditorURL(from: edited) == nil)
        assert(weixin.isSignIn(URL(string: "https://mp.weixin.qq.com/cgi-bin/loginpage")!))
        assert(!weixin.isSignIn(home) && !weixin.isSignIn(blank))
        for invalid in [route.replacingOccurrences(of: "qq.com", with: "qq.com.example.org"),
                        route.replacingOccurrences(of: "https:", with: "http:"),
                        route.replacingOccurrences(of: "qq.com/", with: "qq.com:443/"),
                        route.replacingOccurrences(of: "action=edit", with: "action=send"),
                        route.replacingOccurrences(of: "type=77", with: "type=10"),
                        route + "&action=send", route + "&appmsgid=1&appmsgid=2", route + "&appmsgid=x",
                        "https://mp.weixin.qq.com/s/article", "https://mp.weixin.qq.com/cgi-bin/loginpage"] {
            let url = URL(string: invalid)!
            assert(!weixin.accepts(url) && wxUpdate.weixinEditorURL(from: url) == nil && weixin.id(url) == nil)
        }
        assert(!wxUpdate.accepts(URL(string: route + "&appmsgid=123")!))
        assert(weixin.matchesTitle(role: "AXTextArea", label: "请在这里输入标题", value: ""))
        assert(!weixin.matchesTitle(role: "AXTextField", label: "请输入作者", value: ""))
        assert(weixin.isBlankField("\n"))
        assert(!weixin.isBlankField("旧稿\n"))
        assert(!weixin.isBlankField("\u{fffc}"))
        assert(!newDraft.isBlankField("\n"))
        assert(weixin.isBlankTitle("请在这里输入标题\n"))
        assert(!weixin.isBlankTitle("请在这里输入标题示例\n"))
        assert(!newDraft.isBlankTitle("请在这里输入标题\n"))
        assert(weixin.hasTitle("文章\n"))
        assert(!weixin.hasTitle("文章 \n") && !newDraft.hasTitle("文章\n"))
        assert(weixin.isBlankEditor(title: "请在这里输入标题\n", body: "从这里开始写正文\n"))
        assert(!weixin.isBlankEditor(title: "旧稿", body: "从这里开始写正文\n"))
        assert(!weixin.isBlankEditor(title: "请在这里输入标题\n", body: "从这里开始写正文\n旧稿"))
        assert(!newDraft.isBlankEditor(title: "请在这里输入标题\n", body: "从这里开始写正文\n"))
        assert(weixin.matchesSave(role: "AXButton", label: "保存为草稿"))
        assert(!weixin.matchesSave(role: "AXButton", label: "保存并发表"))
        assert(!weixin.matchesSave(role: "AXButton", label: "群发"))
        assert(!weixin.matchesSave(role: "AXTextArea", label: "保存"))
        assert(weixin.canFollow(.aliyun, secondsElapsed: 1, samePage: true))
        let wxReceipt = try JSONEncoder().encode(Receipt(wxUpdate, "draft", id))
        assert(!String(decoding: wxReceipt, as: UTF8.self).contains("mp.weixin.qq.com"))
        let saved = try JSONSerialization.jsonObject(with: wxReceipt) as! [String: String]
        assert(saved == ["taskId": wxUpdate.taskId.uuidString.lowercased(), "state": "draft", "remoteId": id])
        let interrupted = try JSONEncoder().encode(Receipt(weixin, "pending", reason: .title))
        let report = try JSONSerialization.jsonObject(with: interrupted) as! [String: String]
        assert(report == ["taskId": weixin.taskId.uuidString.lowercased(), "state": "pending", "reason": "title"])
        let update = Draft(taskId: UUID(), platform: .aliyun, title: "文章", remoteId: id, body: "内容")
        assert(newDraft.valid && update.valid)
        assert(update.editor.absoluteString == "https://developer.aliyun.com/article/new?edit=\(id)")
        assert(update.accepts(update.editor))
        let aliyun = Draft(taskId: UUID(), platform: .aliyun, title: "文章", remoteId: nil, body: "内容")
        assert(aliyun.matchesSave(role: "AXButton", label: "存为草稿"))
        assert(!aliyun.matchesSave(role: "AXLink", label: "存为草稿"))
        assert(!aliyun.matchesSave(role: "AXButton", label: "发布"))
        assert(aliyun.matchesSavedBody("标题\n    code\n\n\n\n", "标题\n    code"))
        assert(!aliyun.matchesSavedBody("标题\n    code\n", "标题\ncode"))
        assert(!aliyun.matchesSavedBody("第一行\n第二行", "第一行"))
        let markdown = String(repeating: "    代码📝\n\n", count: 1500) + "结尾"
        let article = Draft(taskId: UUID(), platform: .aliyun, title: "长文", remoteId: nil, body: markdown + "\n")
        let preview = String(markdown.prefix(3936))
        assert(!article.matchesMarkdown(markdown, length: markdown.utf16.count + 2) { _ in nil })
        assert(!article.matchesMarkdown(preview, length: nil) { _ in nil })
        assert(!article.matchesMarkdown(preview, length: markdown.utf16.count) { _ in nil })
        assert(article.matchesMarkdown(preview, length: markdown.utf16.count) { range in
            (markdown as NSString).substring(with: range)
        })
        assert(!article.matchesMarkdown(preview, length: markdown.utf16.count) { _ in preview })
        assert(!article.matchesMarkdown(preview, length: preview.utf16.count) { _ in preview })
        assert(!article.matchesMarkdown(preview, length: markdown.utf16.count) { range in
            (markdown.replacingOccurrences(of: "结尾", with: "其他") as NSString).substring(with: range)
        })
        assert(newDraft.matchesSavedBody("  段落 \n \n 代码 A\n", "段落\n代码 A"))
        assert(!newDraft.matchesSavedBody("段落\n代码 A", "段落\n代码A"))
        assert(!newDraft.matchesSavedBody("段落\n末尾", "段落末尾"))
        assert(!newDraft.matchesSavedBody("  ", ""))
        let start = Date(timeIntervalSince1970: 1735689600)
        let recent = "2025-01-01 08:00:07"
        let old = "2024-12-31 08:00:07"
        func candidate(_ entries: [[String]]) -> Int? {
            aliyun.savedDraftIndex(entries, since: start, now: start.addingTimeInterval(15))
        }
        assert(candidate([["文章", old], ["文章", recent]]) == 1)
        assert(candidate([["文章", old], ["其他", recent]]) == nil)
        assert(candidate([["文章", recent], ["文章", recent]]) == nil)
        assert(candidate([["文章", "2025-01-01 08:30:30"]]) == nil)
        assert(candidate([["文章", "bad-date"]]) == nil)
        assert(update.savedDraftIndex([["文章", recent]], since: start, now: start.addingTimeInterval(15)) == nil)
        assert(newDraft.savedDraftIndex([["文章", recent]], since: start, now: start.addingTimeInterval(15)) == nil)
        let routed = URL(string: update.editor.absoluteString + "#/")!
        assert(update.canRecheckUpdate(at: routed, previous: "旧稿", loaded: "旧稿"))
        assert(!update.canRecheckUpdate(at: routed, previous: "旧稿", loaded: "其他内容"))
        assert(!update.canRecheckUpdate(at: aliyun.editor, previous: "旧稿", loaded: "旧稿"))
        assert(!aliyun.canRecheckUpdate(at: routed, previous: "旧稿", loaded: "旧稿"))
        assert(!update.canRecheckUpdate(at: routed, previous: "", loaded: ""))
        assert(aliyun.accepts(URL(string: aliyun.editor.absoluteString + "#/")!))
        assert(aliyun.id(routed) == id && update.accepts(routed))
        var target = EditorTarget(aliyun)
        assert(target.observe(aliyun.editor, sameDocument: true))
        assert(!target.observe(routed, sameDocument: false))
        assert(!target.observe(aliyun.editor, sameDocument: true))
        assert(target.pending(.save).reason == .foreground && target.pending(.save).remoteId == nil)
        for (draft, url) in [(newDraft, URL(string: "https://zhuanlan.zhihu.com/p/123/edit")!), (aliyun, routed), (weixin, edited)] {
            var otherDraft = EditorTarget(draft)
            assert(!otherDraft.observe(url, sameDocument: true))
            assert(otherDraft.remoteId == nil)
        }
        var savedTarget = EditorTarget(aliyun)
        assert(savedTarget.observe(aliyun.editor, sameDocument: true))
        savedTarget.didPaste = true
        assert(savedTarget.observe(routed, sameDocument: true))
        assert(!savedTarget.observe(URL(string: aliyun.editor.absoluteString + "?edit=123"), sameDocument: true))
        assert(savedTarget.pending(.readback).remoteId == id)
        var bound = EditorTarget(update)
        assert(!bound.observe(nil, sameDocument: false))
        assert(bound.pending(.body).remoteId == id)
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
        assert(!existing.matchesPastedText("旧正文"))
        assert(!existing.matchesPastedText("新正"))
        let illustrated = Draft(taskId: UUID(), platform: .zhihu, title: "带图", remoteId: nil,
            body: "<p>首发于<a href=\"https://example.org\">博客</a></p>\n<p>效果图\n<img src=\"a\">\n<img src=\"b\">\n最后一段</p>")
        let caption = "添加图片注释，不超过 140 字（可选）"
        let withHints = "首发于\u{200b}\n博客\n效果图\n\(caption)\n\(caption)\n最后一段"
        assert(illustrated.matchesPastedText(withHints))
        assert(illustrated.matchesPastedText("首发于\u{200b}\n博客\n效果图\n最后一段"))
        assert(illustrated.matchesSavedBody(withHints, "首发于博客\n效果图\n最后一段"))
        assert(!illustrated.matchesSavedBody(withHints, "首发于博客 效果图 最后一段"))
        assert(!illustrated.matchesPastedText(String(withHints.dropLast())))
        assert(!illustrated.matchesPastedText(withHints + "\n" + caption))
        assert(!illustrated.matchesPastedText("首发于博客\n\(caption)\n效果图\n\(caption)\n最后一段"))
        assert(!illustrated.matchesPastedText("首发于博客\n效\u{200b}\n果图\n最后一段"))
        assert(!existing.matchesPastedText("新正文\n" + caption))
        assert(!illustrated.matchesSavedBody("首发于博客\n效果图\n最后一段", "首发于博客 效果图 最后一段"))
        let rich = Draft(taskId: UUID(), platform: .weixin, title: "富文本", remoteId: nil,
                         body: "<p>首段 &amp; &lt;code&gt;</p>\n<p><strong>末段</strong><img src=\"https://example.org/image\"></p>")
        assert(rich.matchesPastedText("首段 & <code>\n\n末段\u{fffc}"))
        assert(!rich.matchesPastedText("首段 & <code>"))
        let code = Draft(taskId: UUID(), platform: .zhihu, title: "代码", remoteId: nil,
                         body: "<p>foo bar</p>\n<pre><code>return 1</code></pre>\n")
        assert(code.matchesPastedText("  foo bar \n\nreturn 1"))
        assert(!code.matchesPastedText("foobar\nreturn1"))
        assert(existing.matchesTitle(role: "AXTextArea", label: "", value: "原题"))
        assert(!existing.matchesTitle(role: "AXTextArea", label: "", value: "其他稿件"))
        assert(!existing.matchesTitle(role: "AXStaticText", label: "标题", value: "原题"))
        assert(!newDraft.matchesTitle(role: "AXTextArea", label: "", value: "文章"))
        assert(newDraft.canUseBlankTitle(hasBodyHint: true, label: "", value: ""))
        assert(!newDraft.canUseBlankTitle(hasBodyHint: false, label: "", value: ""))
        assert(!newDraft.canUseBlankTitle(hasBodyHint: true, label: "摘要", value: ""))
        assert(!newDraft.canUseBlankTitle(hasBodyHint: true, label: "", value: "其他稿件"))
        assert(!existing.canUseBlankTitle(hasBodyHint: true, label: "", value: ""))
        assert(!weixin.canUseBlankTitle(hasBodyHint: true, label: "", value: ""))
        for draft in [newDraft, weixin] {
            assert(draft.acceptsFieldPair(titles: [""], bodies: [""]))
            assert(!draft.acceptsFieldPair(titles: [""], bodies: []))
            assert(!draft.acceptsFieldPair(titles: ["请输入标题"], bodies: ["", ""]))
            assert(!draft.acceptsFieldPair(titles: ["", ""], bodies: [""]))
            assert(!draft.acceptsFieldPair(titles: ["请输入摘要"], bodies: [""]))
            assert(!draft.acceptsFieldPair(titles: [""], bodies: ["作者"]))
            assert(!draft.acceptsFieldPair(titles: [""], bodies: ["评论"]))
            assert(!draft.acceptsFieldPair(titles: [""], bodies: ["评论正文"]))
            assert(!draft.acceptsFieldPair(titles: ["评论标题"], bodies: [""]))
            assert(draft.acceptsFieldPair(titles: ["标题"], bodies: ["请输入正文"]))
        }
        assert(newDraft.matchesTitle(role: "AXTextArea", label: "", value: "文章", verifying: true))
        assert(newDraft.matchesTitle(role: "AXTextArea", label: "请输入标题（最多 100 个字）", value: ""))
        assert(update.matchesTitle(role: "AXTextField", label: "请填写标题", value: ""))
        assert(aliyun.matchesTitle(role: "AXTextField", label: "", value: "文章", verifying: true))
        assert(!aliyun.matchesTitle(role: "AXTextField", label: "", value: "文章"))
        assert(!aliyun.matchesTitle(role: "AXTextField", label: "作者", value: "文章", verifying: true))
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
        print("PASS: Chrome permission scope, title matching, sign-in redirects, sequential drafts, editor origins, draft IDs, request validation, receipt reasons, document changes, long Markdown, recent Aliyun draft, Weixin routing, X draft creation, update, readback and draft-only controls")
    }
}
