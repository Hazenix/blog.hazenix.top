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
import static org.mockito.Mockito.when;
import org.mockito.ArgumentCaptor;

class DistributionServiceTest {
    private final DistributionMapper mapper = mock(DistributionMapper.class);
    private final ArticleMapper articleMapper = mock(ArticleMapper.class);
    private final ArticleTagsMapper tagsMapper = mock(ArticleTagsMapper.class);
    private final CategoryMapper categoryMapper = mock(CategoryMapper.class);
    private final ObjectMapper json = new ObjectMapper();
    private final DistributionService service = new DistributionService(
            mapper, mock(DistributionClient.class), articleMapper, tagsMapper, categoryMapper, json);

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
    void rejectsUnpublishedArticle() {
        Article article = new Article();
        article.setStatus(2);
        when(articleMapper.getById(8L)).thenReturn(article);
        assertEquals("只能分发已发布文章",
                assertThrows(IllegalArgumentException.class, () -> service.queue(8L, List.of("csdn"))).getMessage());
    }
}
