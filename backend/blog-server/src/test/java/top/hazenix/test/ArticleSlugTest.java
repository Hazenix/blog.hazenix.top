package top.hazenix.test;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;
import top.hazenix.controller.admin.ArticleController;
import top.hazenix.service.DeepSeekService;
import top.hazenix.util.SlugUtils;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class ArticleSlugTest {
    private final DeepSeekService service = new DeepSeekService(new ObjectMapper());
    private final ArticleController controller = new ArticleController(null, null, service);
    private final MockRestServiceServer deepSeek = MockRestServiceServer.bindTo(
            (RestTemplate) ReflectionTestUtils.getField(service, "restTemplate")).build();

    @Test
    void rejectedKeyStillReturnsTitleKeywords() {
        ReflectionTestUtils.setField(service, "apiKey", "test");
        deepSeek.expect(anything()).andRespond(withStatus(HttpStatus.UNAUTHORIZED));
        var result = controller.generateSlug(Map.of("title", "小孩子才做选择，Typora 和 Obsidian 我都要！"));
        deepSeek.verify();
        assertEquals("200", result.getCode());
        assertEquals("typora-obsidian", result.getData());
        assertTrue(result.getMsg().contains("标题"));
    }

    @Test
    void usesValidModelOutputWithoutFallbackNotice() {
        ReflectionTestUtils.setField(service, "apiKey", "test");
        deepSeek.expect(jsonPath("$.model").value("deepseek-flash"))
                .andExpect(jsonPath("$.thinking.type").value("disabled"))
                .andRespond(withSuccess("""
                        {"choices":[{"message":{"content":"`Hello World`"}}]}
                        """, MediaType.APPLICATION_JSON));
        var result = controller.generateSlug(Map.of("title", "你好世界"));
        deepSeek.verify();
        assertEquals("hello-world", result.getData());
        assertNull(result.getMsg());
    }

    @Test
    void emptyModelContentUsesPinyin() {
        ReflectionTestUtils.setField(service, "apiKey", "test");
        deepSeek.expect(anything()).andRespond(withSuccess(
                "{\"choices\":[{\"message\":{\"content\":null}}]}", MediaType.APPLICATION_JSON));
        assertEquals("nihao", controller.generateSlug(Map.of("title", "你好")).getData());
        deepSeek.verify();
    }

    @Test
    void duplicateSlugLeavesRoomForSuffix() {
        String first = "a".repeat(100);
        assertEquals("a".repeat(98) + "-2", SlugUtils.ensureUnique(first, first::equals));
    }

    @Test
    void missingKeyNeedsNoRequestAndRespectsEditorAndRouteLimits() {
        assertNull(controller.generateSlug(Map.of("title", " ")).getData());
        assertNull(controller.generateSlug(Map.of("title", "！")).getData());
        assertEquals("article-2026", controller.generateSlug(Map.of("title", "2026")).getData());
        assertEquals("a".repeat(100), controller.generateSlug(Map.of("title", "a".repeat(110))).getData());
    }
}
