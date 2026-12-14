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

@Service
@Slf4j
@RequiredArgsConstructor
public class DistributionService {
    private static final Set<String> PLATFORMS = Set.of("csdn", "zhihu", "juejin", "aliyun", "weixin");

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
        if (!distributionEnabled) {
            throw new IllegalStateException("跨平台分发尚未启用，请先完成数据库和发布服务配置");
        }
        if (selectedPlatforms == null || selectedPlatforms.isEmpty()) {
            throw new IllegalArgumentException("请至少选择一个平台");
        }
        Set<String> platforms = new LinkedHashSet<>(selectedPlatforms);
        if (!PLATFORMS.containsAll(platforms)) throw new IllegalArgumentException("包含不支持的平台");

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
            try {
                Map<String, Object> snapshot = new LinkedHashMap<>();
                snapshot.put("article", payload);
                snapshot.put("settings", platformRules.path(platform));
                distributionMapper.queue(articleId, platform, objectMapper.writeValueAsString(snapshot));
            } catch (JsonProcessingException e) {
                throw new IllegalStateException("无法生成分发稿", e);
            }
        }
        return list(articleId);
    }

    public JsonNode accounts() { return distributionClient.get("/accounts"); }

    public JsonNode startLogin(String platform) {
        checkPlatform(platform);
        return distributionClient.post("/accounts/" + platform + "/start", Map.of());
    }

    public JsonNode screenshot(String platform) {
        checkPlatform(platform);
        return distributionClient.get("/accounts/" + platform + "/screenshot");
    }

    public JsonNode loginInput(String platform, Map<String, Object> input) {
        checkPlatform(platform);
        return distributionClient.post("/accounts/" + platform + "/input", input);
    }

    public JsonNode completeLogin(String platform) {
        checkPlatform(platform);
        return distributionClient.post("/accounts/" + platform + "/complete", Map.of());
    }

    public JsonNode cancelLogin(String platform) {
        checkPlatform(platform);
        return distributionClient.post("/accounts/" + platform + "/cancel", Map.of());
    }

    private void checkPlatform(String platform) {
        if (!PLATFORMS.contains(platform)) throw new IllegalArgumentException("不支持的平台");
    }

    /** 单线程轮询避免同一组平台账号出现并发写入；失败只影响当前平台。 */
    @Scheduled(fixedDelay = 2000)
    public void processNext() {
        // 新表和 Node 服务部署完成后再开启轮询，避免旧环境持续报表不存在。
        if (!distributionEnabled) return;
        distributionMapper.recoverStale();
        DistributionRecord record = distributionMapper.claimNext();
        if (record == null) return;
        try {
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
