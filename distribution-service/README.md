# 跨平台文章分发服务

博客后台在文章管理页发起任务；Spring Boot 保存文章快照和各平台状态，本服务负责平台登录、图片上传和保存草稿。支持 CSDN、知乎、掘金、阿里云开发者社区、微信公众号。日常操作不依赖博主浏览器中的 Wechatsync 插件。

## 准备

- Node.js >= 20.19、npm、pnpm、Git，以及 Playwright Chromium 运行环境。
- PostgreSQL 执行 [`../docs/sql/article_distribution.sql`](../docs/sql/article_distribution.sql)。该脚本只新增分发表与配置表。生产库的业务表位于 `db_hazeblog` schema；执行迁移时将 `search_path` 设为 `db_hazeblog,public`，确保新表与现有业务表位于同一 schema。
- 在本目录执行：

```bash
npm ci
npm run setup:upstream
npx playwright install chromium
```

`setup:upstream` 检出固定版本的 Wechatsync Core 到本目录被 Git 忽略的 `.upstream`，并安装平台适配器所需依赖。源码遵循其 GPLv3 许可证；部署和再分发时应核对许可证义务。

## 启动

为 Node 服务设置 `DISTRIBUTION_INTERNAL_TOKEN`（随机字符串）和 `DISTRIBUTION_SESSION_KEY`（32 字节密钥的 Base64），可参考 [`.env.example`](.env.example)。密钥与会话文件不得提交到 Git。直接运行时默认只监听 `127.0.0.1:9091`。Docker Compose 内可设置 `DISTRIBUTION_HOST=0.0.0.0`，但不要将该服务端口发布到公网。

```bash
npm start
```

Spring Boot 需要设置相同的 `BLOG_DISTRIBUTION_INTERNAL_TOKEN`，以及按需设置 `BLOG_DISTRIBUTION_SERVICE_URL`。完成数据库迁移且 Node 服务可用后，设置 `BLOG_DISTRIBUTION_ENABLED=true`，再启动后端。默认关闭任务轮询，避免未迁移环境持续报错。

后台打开「文章管理」中的已发布文章，点击「同步」，分别登录平台账号。登录会话经 AES-GCM 加密存于本服务的 `.sessions`；`.jobs` 记录可能已经创建的远端 ID，用于超时后避免重复建稿。这两个目录需要随服务保留，并仅授予服务进程读取权限。密钥更换会使现有会话无法解密，需要重新登录。日常保存草稿只用 HTTP 会话，不启动 Chromium。

### 验证分发

执行 `npm test` 前需完成上游准备。浏览器回归先在前端目录运行 `npx vite build`，再回到本目录执行 `node scripts/check-distribution.mjs`。已安装 Chrome 时也可执行 `CHROME_CHANNEL=chrome node scripts/check-distribution.mjs`。脚本加载本地构建的文章管理页，拦截所有请求，以模拟回执验证分发中断、继续、取消覆盖和单平台重试。不会访问真实平台或本机助手。

### 在 Mac 上复用现有 Chrome 登录

在本目录执行 `bash mac-helper/build.sh`，将 `mac-helper/build/Hazenix Drafts.app` 放到个人应用程序目录并打开。菜单栏里的「稿」显示连接状态。要在登录 Mac 后自动启动，可以在「系统设置 → 通用 → 登录项与扩展」中添加这个应用。退出助手即可停止服务。

macOS 27.3 起，助手只检查对 Google Chrome 的控制权限。在「系统设置 → 隐私与安全 → 系统与 App 保护覆盖」中点「+」，选已安装的 Hazenix Drafts，再选「选取 App」，仅添加 Google Chrome。双击 Hazenix Drafts 进入详情，若希望同步时免去重复确认，将 Google Chrome 这一行从「先请求许可」改为「始终」。保留其他应用的系统保护。详见 [Apple 的授权说明](https://support.apple.com/zh-cn/149699)。旧版系统请在「设备控制与数据访问」或「辅助功能」中检查权限。控制权限允许助手操作相应应用的界面，可以随时撤销。重新签名可能让旧授权失效，仅更新网页或服务器时无需重装助手。

「本机助手未连接」和「等待 Mac 授权」都不能说明平台已退出登录。分发弹窗可见且空闲时会自动重试本机连接，恢复后可勾选所需平台。提交前若助手失联，本次分发不会创建任务。若提示页面安全策略拦截，按[部署检查](../DEPLOY.md#后台连接本机草稿助手)核对后台页面的 CSP。

在已登录平台账号的同一 Chrome 用户配置中打开 [文章管理](https://blog.hazenix.top/admin/articles)，选择已发布文章的「同步」。若 Chrome 提示访问本地网络，需要允许该博客页面连接本机助手。点击分发后，助手会依次为标有「本机 Chrome」的平台打开编辑器，使用当前账号。后台连接检查不会打开页面。写稿时需要 Chrome 在前台，助手会覆盖剪贴板。切换窗口或标签可能中断保存或回查，助手不会要求系统将 Chrome 拉回前台。不会点击公开发布。若显示待处理，请核对草稿箱再重试。

知乎、阿里云和微信公众号均支持本机分发。公众号若已有通过验证的服务器会话，将继续使用服务器上传图片和封面。否则，支持公众号的助手会使该平台可选，显示「本机 Chrome · 同步时验证」。点击分发时才会进入微信公众平台，检查登录并保存图文草稿。看到「请更新本机助手」时更新 Mac 应用，再刷新连接状态。公众号的编辑地址含临时登录参数，查看稿件时只打开公众号首页，请进入草稿箱核对。

本机分发中断时，回到文章管理页查看失败原因，点击「继续分发」只处理仍勾选的目标平台。关闭弹窗会停止后续本机任务，已提交的服务器任务和当前回执仍会处理。旧助手不返回具体失败原因，更新助手后可区分焦点、标题、正文和保存回读等问题。若正文图片转存失败，可先检查平台稿件，再只重试该平台。重试会更新整篇草稿。

阿里云新建页保存后有时不返回稿号。助手会另开编辑器，查找本次操作时间内唯一的同名草稿并核对全文。长文只读到部分内容时，助手会尝试分段核对。找不到、同名候选不唯一或回读不符时会保留「待处理」。回读时只容忍阿里云删去文末换行，或知乎和公众号整理富文本的空白行与行首尾空白。

助手仅监听 `127.0.0.1:47823`，限定线上博客来源。浏览器不会向助手发送博客管理凭据。保持本机登录由平台自行决定，助手不复制或导出登录态，不能恢复已被平台撤销的登录。本机分发将正文图片交给编辑器处理，暂未自动设置封面。详见 [本机分发决策](../docs/adr/0002-chrome-local-drafts.md)。

### 小内存服务器的首次授权

服务器设置 `DISTRIBUTION_BROWSER_LOGIN_ENABLED=false` 后，后台不再启动服务端浏览器。博主在自己的电脑上执行 `npm run login:local -- csdn`（其他平台把 `csdn` 换成 `zhihu`、`juejin`、`aliyun` 或 `weixin`），在弹出的 Chrome 中登录，然后回到终端按 Enter。工具确认已登录后，生成权限为 `0600` 的临时会话文件，并打印路径。

将该文件通过 SSH 上传到服务器，仅用于一次导入；下面以 CSDN 为例，`<临时会话文件>`、`<SSH端口>`、`<用户>` 和 `<主机>` 用实际值替换：

```bash
scp -P <SSH端口> -p <临时会话文件> <用户>@<主机>:/root/distribution-state/csdn-import.json
```

在服务器执行：

```bash
docker exec -i blog-distribution node src/import-session.mjs csdn < /root/distribution-state/csdn-import.json
rm /root/distribution-state/csdn-import.json
```

导入完成后删除本机临时会话文件。后台点击「刷新授权状态」即可选中该平台。每个平台初次授权或登录过期时操作一次；后续文章分发不依赖本机或浏览器插件。

## 当前边界

- 五个平台当前只保存草稿；后台只显示「草稿」，不把请求成功当作公开发布。公开发布仍需到对应平台完成。
- 再次点击同步会尝试更新已记录的远端草稿；平台接口和登录流程可能变化，需用博主的真实账号逐平台验证首次创建、更新、图片、封面和最终稿件。未经验证时不要把此服务作为无人值守的公开发布流程。
- CSDN、掘金和微信公众号尝试上传封面；知乎与阿里云的封面目前显示「该平台暂未自动设置」。封面失败会单独提示，正文可继续保存草稿。
- 历史上通过浏览器插件发布的稿件不做迁移或自动关联。首次使用新功能会创建新草稿。
- 服务启动后可用 `GET /health` 检查进程；所有接口都需携带 `X-Distribution-Token`。

### 自动维护已授权会话

服务启动一分钟后执行首次检查，此后每 6 小时逐个平台调用只读账号校验。可用 `DISTRIBUTION_RENEWAL_HOURS` 调整间隔（1 至 168 的整数，0 关闭定时检查）。检查不会创建草稿。手动刷新账号和定时检查都只在平台确认登录且实际更新会话时加密保存新状态。平台如果只提供固定有效期，定时访问无法延长它。

后台跳过未授权、已标记失效、正在登录或正在发稿的平台。临时网络错误不清除授权。平台明确拒绝登录后，先在后台刷新授权状态，仍然失败时只重新授权该平台。日常 Chrome 的登录状态与服务端授权相互独立，服务不读取本机浏览器配置目录。
