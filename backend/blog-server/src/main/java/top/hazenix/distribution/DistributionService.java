package top.hazenix.distribution;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import top.hazenix.entity.Article;
import top.hazenix.entity.Category;
import top.hazenix.mapper.ArticleMapper;
import top.hazenix.mapper.ArticleTagsMapper;
import top.hazenix.mapper.CategoryMapper;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
@Slf4j
@RequiredArgsConstructor
public class DistributionService {
    private static final Set<String> SERVER_PLATFORMS = Set.of("csdn", "zhihu", "juejin", "aliyun", "weixin");

    private final DistributionMapper distributionMapper;
    private final DistributionClient distributionClient;
    private final ArticleMapper articleMapper;
    private final ArticleTagsMapper articleTagsMapper;
    private final CategoryMapper categoryMapper;
    private final ObjectMapper objectMapper;

    @Value("${blog.notify.public-base-url}")
    private String publicBaseUrl;

    @Value("${blog.distribution.enabled:false}")
    private boolean distributionEnabled;

    public DistributionConfig getConfig() {
        DistributionConfig config = distributionMapper.getConfig();
        if (config == null) throw new IllegalStateException("请先执行 docs/sql/article_distribution.sql");
        return config;
    }

    public void updateConfig(DistributionConfig config) {
        if (config.getIntroTemplate() == null || config.getIntroTemplate().isBlank() ||
                config.getIntroTemplate().length() > 2000) {
            throw new IllegalArgumentException("引流文案不能为空且不能超过 2000 字");
        }
        if (config.getPlatformRules() == null) config.setPlatformRules("{}");
        try {
            JsonNode rules = objectMapper.readTree(config.getPlatformRules());
            if (rules == null || !rules.isObject()) throw new IllegalArgumentException("平台规则必须是 JSON 对象");
        } catch (JsonProcessingException e) {
            throw new IllegalArgumentException("平台规则不是有效 JSON", e);
        }
        if (distributionMapper.updateConfig(config) != 1) {
            throw new IllegalStateException("跨平台配置不存在，请先执行数据库迁移");
        }
    }

    public List<DistributionRecord> list(Long articleId) {
        return distributionMapper.listByArticle(articleId);
    }

    /** 以本次点击时的文章内容生成快照；每个平台的任务独立入队。 */
    public List<DistributionRecord> queue(Long articleId, List<String> selectedPlatforms) {
        if (selectedPlatforms != null) selectedPlatforms.forEach(this::checkServerPlatform);
        var snapshots = snapshots(articleId, selectedPlatforms);
        snapshots.forEach((platform, snapshot) -> distributionMapper.queue(articleId, platform, serialize(snapshot)));
        return list(articleId);
    }

    private String serialize(Map<String, Object> snapshot) {
        try {
            return objectMapper.writeValueAsString(snapshot);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("无法生成分发稿", e);
        }
    }

    private Map<String, Map<String, Object>> snapshots(Long articleId, List<String> selectedPlatforms) {
        if (!distributionEnabled) {
            throw new IllegalStateException("跨平台分发尚未启用，请先完成数据库和发布服务配置");
        }
        if (selectedPlatforms == null || selectedPlatforms.isEmpty()) {
            throw new IllegalArgumentException("请至少选择一个平台");
        }
        Set<String> platforms = new LinkedHashSet<>(selectedPlatforms);

        Article article = articleMapper.getById(articleId);
        if (article == null) throw new IllegalArgumentException("文章不存在");
        if (!Integer.valueOf(0).equals(article.getStatus())) throw new IllegalArgumentException("只能分发已发布文章");
        Integer momentCategoryId = categoryMapper.getMomentCategoryId();
        if (momentCategoryId != null && momentCategoryId.equals(article.getCategoryId())) {
            throw new IllegalArgumentException("手记不参与跨平台分发");
        }

        DistributionConfig config = getConfig();
        Category category = categoryMapper.getById(article.getCategoryId());
        List<String> tags = articleTagsMapper.getTagNamesByArticleId(articleId);
        String identifier = article.getSlug() == null || article.getSlug().isBlank()
                ? String.valueOf(articleId) : article.getSlug();
        String articleUrl = publicBaseUrl.replaceAll("/+$", "") + "/article/" + identifier;
        if (article.getContent() == null || article.getContent().isBlank()) {
            throw new IllegalArgumentException("文章正文为空，无法分发");
        }
        String originalMarkdown = article.getContent().replaceAll("(?i)\\[spacer\\]", "");
        JsonNode platformRules;
        try {
            platformRules = objectMapper.readTree(config.getPlatformRules());
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("平台规则无法读取", e);
        }

        var snapshots = new LinkedHashMap<String, Map<String, Object>>();
        for (String platform : platforms) {
            String markdown = originalMarkdown;
            if (!"weixin".equals(platform)) {
                String intro = config.getIntroTemplate()
                        .replace("{articleUrl}", articleUrl)
                        .replace("{title}", article.getTitle());
                markdown = intro + "\n\n" + markdown;
            }
            Map<String, Object> payload = new LinkedHashMap<>();
            Map<String, Object> source = Map.of("url", articleUrl, "platform", "hazenix");
            payload.put("title", article.getTitle());
            payload.put("markdown", markdown);
            payload.put("cover", article.getCoverImage());
            payload.put("tags", tags == null ? List.of() : tags);
            payload.put("category", category == null ? "" : category.getName());
            payload.put("source", source);
            Map<String, Object> snapshot = new LinkedHashMap<>();
            snapshot.put("article", payload);
            snapshot.put("settings", platformRules.path(platform));
            snapshots.put(platform, snapshot);
        }
        return snapshots;
    }

    public record ChromeDraft(UUID taskId, String platform, String title, String markdown, String sourceUrl, String remoteId) {}

    public ChromeDraft beginChrome(Long articleId, String platform) {
        checkChromePlatform(platform);
        var snapshot = snapshots(articleId, List.of(platform)).get(platform);
        var taskId = UUID.randomUUID();
        snapshot.put("chromeTask", taskId.toString());
        var row = distributionMapper.beginChrome(articleId, platform, serialize(snapshot));
        if (row == null) throw new IllegalArgumentException("该平台正在同步，请等待本次操作结束");
        var article = objectMapper.valueToTree(snapshot.get("article"));
        return new ChromeDraft(taskId, platform, article.get("title").asText(), article.get("markdown").asText(),
                article.at("/source/url").asText(), row.getRemoteId());
    }

    public void finishChrome(Long articleId, String platform, UUID taskId, String state, String remoteId, String reason) {
        checkChromePlatform(platform);
        String idPattern = "x".equals(platform) ? "[1-9][0-9]{0,18}" : "[1-9][0-9]{0,29}";
        if (taskId == null || state == null || (remoteId != null && !remoteId.matches(idPattern))
                || ("draft".equals(state) && remoteId == null)) throw new IllegalArgumentException("无效的草稿回执");
        String message = switch (state) {
            case "draft" -> "已用本机 Chrome 保存草稿，请在平台检查排版和正文图片";
            case "needs_auth" -> "x".equals(platform) ? "请在本机 Chrome 登录 X，并确认当前账号可撰写长文章"
                    : "本机 Chrome 未进入编辑器，请检查当前浏览器账号";
            case "pending" -> chromeFailure(state, reason) + ("x".equals(platform) && remoteId != null
                    ? "。请打开 X 原稿核对" : "。请先核对平台草稿箱，避免重复建稿");
            case "failed" -> chromeFailure(state, reason);
            default -> throw new IllegalArgumentException("不支持的草稿状态");
        };
        var result = new DistributionRecord();
        result.setArticleId(articleId);
        result.setPlatform(platform);
        result.setState(state);
        result.setMessage(message);
        result.setRemoteId(remoteId);
        if (remoteId != null) {
            result.setRemoteUrl(switch (platform) {
                case "zhihu" -> "https://zhuanlan.zhihu.com/p/" + remoteId + "/edit";
                case "aliyun" -> "https://developer.aliyun.com/article/new?edit=" + remoteId;
                case "x" -> "https://x.com/compose/articles/edit/" + remoteId;
                // 微信编辑地址含临时登录参数，只保存公众号入口和独立的稿件编号。
                case "weixin" -> "https://mp.weixin.qq.com/";
                default -> throw new IllegalArgumentException("该平台不支持本机 Chrome 分发");
            });
        }
        if (distributionMapper.finishChrome(result, taskId.toString()) != 1) {
            throw new IllegalArgumentException("本次任务已结束或草稿编号不匹配，请核对平台记录");
        }
    }

    // 旧助手没有原因码。只保存固定说明，不能把编辑地址或页面内容写入分发记录。
    private static String chromeFailure(String state, String reason) {
        return switch (reason == null ? "" : reason) {
            case "foreground" -> "Chrome 已切走或不在文章管理页，请回到前台再同步";
            case "permission" -> "请在 Mac 隐私与安全设置中允许助手控制 Chrome";
            case "invalid" -> "标题或正文不符合平台要求，请检查标题长度和空白内容";
            case "editor" -> "未找到编辑器，请检查登录状态和页面加载情况";
            case "existing" -> "编辑器里已有未关联的内容，助手没有覆盖，请先处理原稿";
            case "title" -> "未能确认标题，请检查编辑器焦点和标题长度";
            case "body" -> "未能确认正文完整，请检查内容是否被截断";
            case "save" -> "未能确认草稿是否保存";
            case "readback" -> "未能重新打开并核对草稿内容";
            default -> "pending".equals(state) ? "本机 Chrome 未确认保存结果" : "本机助手未能填写草稿，请检查 Chrome 前台窗口和编辑器";
        };
    }

    private static void checkChromePlatform(String platform) {
        if (!Set.of("zhihu", "aliyun", "weixin", "x").contains(platform)) {
            throw new IllegalArgumentException("该平台不支持本机 Chrome 分发");
        }
    }

    public JsonNode accounts() { return distributionClient.get("/accounts"); }

    public JsonNode startLogin(String platform) {
        checkServerPlatform(platform);
        return distributionClient.post("/accounts/" + platform + "/start", Map.of());
    }

    public JsonNode screenshot(String platform) {
        checkServerPlatform(platform);
        return distributionClient.get("/accounts/" + platform + "/screenshot");
    }

    public JsonNode loginInput(String platform, Map<String, Object> input) {
        checkServerPlatform(platform);
        return distributionClient.post("/accounts/" + platform + "/input", input);
    }

    public JsonNode completeLogin(String platform) {
        checkServerPlatform(platform);
        return distributionClient.post("/accounts/" + platform + "/complete", Map.of());
    }

    public JsonNode cancelLogin(String platform) {
        checkServerPlatform(platform);
        return distributionClient.post("/accounts/" + platform + "/cancel", Map.of());
    }

    private void checkServerPlatform(String platform) {
        if (platform == null || !SERVER_PLATFORMS.contains(platform)) {
            throw new IllegalArgumentException("服务器不支持该平台分发");
        }
    }

    /** 单线程轮询避免同一组平台账号出现并发写入；失败只影响当前平台。 */
    @Scheduled(fixedDelay = 2000)
    public void processNext() {
        // 新表和 Node 服务部署完成后再开启轮询，避免旧环境持续报表不存在。
        if (!distributionEnabled) return;
        distributionMapper.recoverStale();
        distributionMapper.expireChrome();
        DistributionRecord record = distributionMapper.claimNext();
        if (record == null) return;
        try {
            checkServerPlatform(record.getPlatform());
            JsonNode payload = objectMapper.readTree(record.getPayload());
            Map<String, Object> request = new LinkedHashMap<>();
            request.put("articleId", record.getArticleId());
            request.put("platform", record.getPlatform());
            request.put("article", payload.get("article"));
            request.put("settings", payload.path("settings"));
            request.put("remoteId", record.getRemoteId());
            JsonNode result = distributionClient.post("/publish", request);
            String state = result.path("state").asText("failed");
            if (!Set.of("published", "review", "draft", "pending", "needs_auth", "failed").contains(state)) {
                state = "failed";
            }
            record.setState(state);
            if (result.hasNonNull("remoteId")) record.setRemoteId(result.get("remoteId").asText());
            if (result.hasNonNull("remoteUrl")) record.setRemoteUrl(result.get("remoteUrl").asText());
            record.setCoverStatus(result.path("coverStatus").asText("none"));
            record.setMessage(result.path("message").asText("") );
        } catch (Exception e) {
            log.warn("文章 {} 分发到 {} 未完成：{}", record.getArticleId(), record.getPlatform(), e.getClass().getSimpleName());
            // 请求超时前目标平台可能已建稿，先要求核对，避免盲目重试导致重复文章。
            record.setState("pending");
            record.setMessage("发布结果未确认，请在平台核对后重试");
        }
        distributionMapper.complete(record);
    }
}
