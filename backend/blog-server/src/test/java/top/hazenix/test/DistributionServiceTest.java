package top.hazenix.test;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.test.util.ReflectionTestUtils;
import top.hazenix.distribution.DistributionClient;
import top.hazenix.distribution.DistributionConfig;
import top.hazenix.distribution.DistributionMapper;
import top.hazenix.distribution.DistributionService;
import top.hazenix.entity.Article;
import top.hazenix.entity.Category;
import top.hazenix.mapper.ArticleMapper;
import top.hazenix.mapper.ArticleTagsMapper;
import top.hazenix.mapper.CategoryMapper;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import org.mockito.ArgumentCaptor;

class DistributionServiceTest {
    private final DistributionMapper mapper = mock(DistributionMapper.class);
    private final DistributionClient client = mock(DistributionClient.class);
    private final ArticleMapper articleMapper = mock(ArticleMapper.class);
    private final ArticleTagsMapper tagsMapper = mock(ArticleTagsMapper.class);
    private final CategoryMapper categoryMapper = mock(CategoryMapper.class);
    private final ObjectMapper json = new ObjectMapper();
    private final DistributionService service = new DistributionService(
            mapper, client, articleMapper, tagsMapper, categoryMapper, json);

    @BeforeEach
    void enableDistribution() {
        ReflectionTestUtils.setField(service, "distributionEnabled", true);
    }

    @Test
    void createsPlatformSnapshotsWithoutChangingBlogContent() throws Exception {
        ReflectionTestUtils.setField(service, "publicBaseUrl", "https://blog.hazenix.top/");
        Article article = new Article();
        article.setId(8L);
        article.setTitle("测试文章");
        article.setSlug("test-article");
        article.setContent("第一段\n\n[spacer]\n\n第二段");
        article.setStatus(0);
        article.setCategoryId(2);
        Category category = new Category();
        category.setName("技术");
        DistributionConfig config = new DistributionConfig();
        config.setIntroTemplate("首发：{articleUrl}");
        config.setPlatformRules("{}");

        when(articleMapper.getById(8L)).thenReturn(article);
        when(categoryMapper.getById(2)).thenReturn(category);
        when(tagsMapper.getTagNamesByArticleId(8L)).thenReturn(List.of("Java"));
        when(mapper.getConfig()).thenReturn(config);
        service.queue(8L, List.of("csdn", "weixin"));

        ArgumentCaptor<String> csdnPayload = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> weixinPayload = ArgumentCaptor.forClass(String.class);
        verify(mapper).queue(eq(8L), eq("csdn"), csdnPayload.capture());
        verify(mapper).queue(eq(8L), eq("weixin"), weixinPayload.capture());
        JsonNode csdn = json.readTree(csdnPayload.getValue()).get("article");
        JsonNode weixin = json.readTree(weixinPayload.getValue()).get("article");
        assertTrue(csdn.get("markdown").asText().startsWith("首发：https://blog.hazenix.top/article/test-article"));
        assertFalse(weixin.get("markdown").asText().contains("首发"));
        assertFalse(csdn.get("markdown").asText().contains("[spacer]"));
        assertEquals("第一段\n\n[spacer]\n\n第二段", article.getContent());
    }

    @Test
    void chromeDraftUsesServerSnapshotAndPreservesExistingId() {
        ReflectionTestUtils.setField(service, "publicBaseUrl", "https://example.org/");
        var article = new Article();
        article.setId(8L);
        article.setTitle("测试标题");
        article.setContent("开头[spacer]结尾");
        article.setCategoryId(2);
        article.setStatus(0);
        var config = new DistributionConfig();
        config.setIntroTemplate("首发于 {articleUrl}");
        config.setPlatformRules("{}");
        when(articleMapper.getById(8L)).thenReturn(article);
        when(mapper.getConfig()).thenReturn(config);
        var row = new top.hazenix.distribution.DistributionRecord();
        row.setRemoteId("9223372036854775808");
        when(mapper.beginChrome(eq(8L), eq("zhihu"), org.mockito.ArgumentMatchers.anyString())).thenReturn(row);
        var draft = service.beginChrome(8L, "zhihu");
        assertEquals("首发于 https://example.org/article/8\n\n开头结尾", draft.markdown());
        assertEquals(row.getRemoteId(), draft.remoteId());
        when(mapper.beginChrome(eq(8L), eq("x"), org.mockito.ArgumentMatchers.anyString())).thenReturn(row);
        var x = service.beginChrome(8L, "x");
        assertEquals("x", x.platform());
        assertEquals(draft.markdown(), x.markdown());
        assertEquals(row.getRemoteId(), x.remoteId());
        when(mapper.beginChrome(eq(8L), eq("weixin"), org.mockito.ArgumentMatchers.anyString())).thenReturn(row);
        var weixin = service.beginChrome(8L, "weixin");
        assertEquals("开头结尾", weixin.markdown());
        assertEquals(row.getRemoteId(), weixin.remoteId());
        assertThrows(IllegalArgumentException.class, () -> service.beginChrome(8L, "csdn"));
        assertThrows(IllegalArgumentException.class, () -> service.beginChrome(8L, "aliyun"));
        article.setStatus(2);
        assertThrows(IllegalArgumentException.class, () -> service.beginChrome(8L, "zhihu"));
    }

    @Test
    void chromeReceiptsCannotPublishSwitchIdsOrFinishStaleJobs() {
        var task = java.util.UUID.randomUUID();
        assertThrows(IllegalArgumentException.class, () -> service.finishChrome(8L, "zhihu", task, "published", "10", null));
        assertThrows(IllegalArgumentException.class, () -> service.finishChrome(8L, "zhihu", task, "draft", "", null));
        assertThrows(IllegalArgumentException.class, () -> service.finishChrome(8L, "aliyun", task, "draft", "1?token=x", null));
        assertThrows(IllegalArgumentException.class, () -> service.finishChrome(8L, "aliyun", task, "draft", "123", null));
        var result = ArgumentCaptor.forClass(top.hazenix.distribution.DistributionRecord.class);
        verify(mapper).finishChrome(result.capture(), eq(task.toString()));
        assertEquals("https://developer.aliyun.com/article/new?edit=123", result.getValue().getRemoteUrl());
        assertEquals("draft", result.getValue().getState());
    }

    @Test
    void xOnlyUsesLocalChrome() {
        assertThrows(IllegalArgumentException.class, () -> service.queue(8L, List.of("csdn", "x")));
        assertThrows(IllegalArgumentException.class, () -> service.startLogin("x"));
        verifyNoInteractions(mapper, articleMapper, client);

        var queued = new top.hazenix.distribution.DistributionRecord();
        queued.setPlatform("x");
        queued.setPayload("{\"article\":{}}");
        when(mapper.claimNext()).thenReturn(queued);
        service.processNext();
        verifyNoInteractions(client);
        assertEquals("pending", queued.getState());
        verify(mapper).complete(queued);
    }

    @Test
    void xChromeReceiptKeepsOnlyAValidArticleEditorLink() {
        var task = java.util.UUID.randomUUID();
        String id = "9223372036854775808";
        for (String invalid : List.of("0", "01", id + "0", "12?token=x", "123/edit")) {
            assertThrows(IllegalArgumentException.class, () -> service.finishChrome(8L, "x", task, "draft", invalid, null));
        }
        assertThrows(IllegalArgumentException.class, () -> service.finishChrome(8L, "x", task, "draft", null, null));
        assertThrows(IllegalArgumentException.class, () -> service.finishChrome(8L, "x", task, "published", id, null));
        when(mapper.finishChrome(org.mockito.ArgumentMatchers.any(), eq(task.toString()))).thenReturn(1);
        service.finishChrome(8L, "x", task, "draft", id, null);
        service.finishChrome(8L, "x", task, "pending", id, "readback");
        service.finishChrome(8L, "x", task, "needs_auth", null, null);
        var results = ArgumentCaptor.forClass(top.hazenix.distribution.DistributionRecord.class);
        verify(mapper, org.mockito.Mockito.times(3)).finishChrome(results.capture(), eq(task.toString()));
        var draft = results.getAllValues().get(0);
        assertEquals("https://x.com/compose/articles/edit/" + id, draft.getRemoteUrl());
        assertEquals(id, draft.getRemoteId());
        var pending = results.getAllValues().get(1);
        assertEquals(draft.getRemoteUrl(), pending.getRemoteUrl());
        assertTrue(pending.getMessage().contains("原稿"));
        assertFalse(pending.getMessage().contains("建稿"));
        assertTrue(results.getValue().getMessage().contains("长文章"));
    }

    @Test
    void weixinChromeReceiptKeepsOnlyDraftIdAndPublicEntry() {
        var task = java.util.UUID.randomUUID();
        assertThrows(IllegalArgumentException.class, () -> service.finishChrome(8L, "weixin", task, "draft", "12&token=x", null));
        when(mapper.finishChrome(org.mockito.ArgumentMatchers.any(), eq(task.toString()))).thenReturn(1);
        service.finishChrome(8L, "weixin", task, "draft", "5678", null);
        var result = ArgumentCaptor.forClass(top.hazenix.distribution.DistributionRecord.class);
        verify(mapper).finishChrome(result.capture(), eq(task.toString()));
        assertEquals("https://mp.weixin.qq.com/", result.getValue().getRemoteUrl());
        assertEquals("5678", result.getValue().getRemoteId());
    }

    @Test
    void chromeFailureExplainsTheStageWithoutPersistingUntrustedText() {
        var task = java.util.UUID.randomUUID();
        when(mapper.finishChrome(org.mockito.ArgumentMatchers.any(), eq(task.toString()))).thenReturn(1);
        service.finishChrome(8L, "zhihu", task, "failed", null, "foreground");
        service.finishChrome(8L, "aliyun", task, "pending", "123", "body");
        service.finishChrome(8L, "weixin", task, "failed", null, "https://example.org/secret");
        service.finishChrome(8L, "weixin", task, "failed", null, null);
        var results = ArgumentCaptor.forClass(top.hazenix.distribution.DistributionRecord.class);
        verify(mapper, org.mockito.Mockito.times(4)).finishChrome(results.capture(), eq(task.toString()));
        var rows = results.getAllValues();
        assertTrue(rows.get(0).getMessage().contains("前台"));
        assertTrue(rows.get(1).getMessage().contains("正文"));
        assertTrue(rows.get(1).getMessage().contains("核对"));
        assertEquals("pending", rows.get(1).getState());
        assertEquals("123", rows.get(1).getRemoteId());
        assertEquals(rows.get(3).getMessage(), rows.get(2).getMessage());
        assertFalse(rows.get(2).getMessage().contains("secret"));
    }

    @Test
    void rejectsUnpublishedArticle() {
        Article article = new Article();
        article.setStatus(2);
        when(articleMapper.getById(8L)).thenReturn(article);
        assertEquals("只能分发已发布文章",
                assertThrows(IllegalArgumentException.class, () -> service.queue(8L, List.of("csdn"))).getMessage());
    }
}
