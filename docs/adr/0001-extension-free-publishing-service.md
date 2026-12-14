---
status: accepted
---

# 以独立发布服务替代浏览器扩展

博客要从后台一键分发文章，不再依赖博主浏览器中的 Wechatsync 扩展。现成的 Wechatsync [网页 SDK](https://github.com/wechatsync/article-syncjs/blob/774a7604d02d70df5dc97415b8f5bae5df6052ce/src/Main.vue#L185-L235) 仍调用扩展，[CLI](https://github.com/wechatsync/Wechatsync/blob/9bbf9572e31e16b7a79342f361974031116d41fb/packages/cli/README.md#L72-L88) 也通过扩展取得浏览器登录态，因此不能直接嵌入 Spring Boot 完成无插件发布。

决定保留 Spring Boot 作为文章与分发任务的入口，另建可运行无头浏览器的 Node.js 发布服务，由它处理各平台登录会话和稿件提交。这个个人网站只连接博主自己的平台账号；服务端安全保存会话，失效时重新授权，不保存平台密码或在代码中写入凭据。选择 Node.js 是为了复用 Wechatsync 的 TypeScript 适配逻辑，同时允许补上现有项目尚无的无插件运行时、封面处理和直接发布动作。

这意味着 Wechatsync 只能作为部分代码基础：截至核对的上游版本，五个目标平台的适配器均只创建草稿，[直接发布仍在其路线图中](https://github.com/wechatsync/Wechatsync/blob/9bbf9572e31e16b7a79342f361974031116d41fb/packages/extension/ROADMAP.md#L5-L16)；是否能直接公开发布，仍须逐平台开发并用真实账号验证。
