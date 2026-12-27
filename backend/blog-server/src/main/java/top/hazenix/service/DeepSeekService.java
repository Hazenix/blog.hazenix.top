package top.hazenix.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.http.*;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.client.RestTemplate;
import top.hazenix.util.SlugUtils;

import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * DeepSeek AI 服务 — 为文章标题生成英文 SEO slug。
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class DeepSeekService {

    private static final String API_URL = "https://api.deepseek.com/v1/chat/completions";
    private static final String MODEL = "deepseek-flash";

    private final RestTemplate restTemplate = new RestTemplateBuilder()
            .setConnectTimeout(Duration.ofSeconds(3))
            .setReadTimeout(Duration.ofSeconds(8))
            .build();
    private final ObjectMapper objectMapper;

    @Value("${blog.deepseek.api-key:}")
    private String apiKey;

    /**
     * 根据文章标题生成英文 URL slug。
     *
     * @param title 文章标题（中文/英文/混合）
     * @return 英文 slug，如 "how-to-write-a-good-resume"
     */
    public String generateSlug(String title) {
        if (title == null || title.isBlank() || apiKey == null || apiKey.isBlank()) {
            return null;
        }

        String prompt = buildPrompt(title);

        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.setBearerAuth(apiKey.trim());

            Map<String, Object> body = Map.of(
                "model", MODEL,
                "messages", List.of(
                    Map.of("role", "system", "content",
                        "You are a slug generator. Output ONLY the slug, nothing else — no quotes, no explanation, no markdown."),
                    Map.of("role", "user", "content", prompt)
                ),
                "thinking", Map.of("type", "disabled"),
                "max_tokens", 50
            );

            HttpEntity<Map<String, Object>> request = new HttpEntity<>(body, headers);
            ResponseEntity<String> response = restTemplate.exchange(
                    API_URL, HttpMethod.POST, request, String.class);

            if (response.getBody() == null) {
                return null;
            }

            JsonNode root = objectMapper.readTree(response.getBody());
            String content = root.path("choices").path(0)
                    .path("message").path("content").asText("");
            return SlugUtils.generate(content.replaceAll("[^a-zA-Z0-9]+", " "));
        } catch (RestClientResponseException e) {
            // 上游错误正文可能包含密钥片段。
            log.warn("DeepSeek slug generation failed: HTTP {}", e.getRawStatusCode());
        } catch (Exception e) {
            log.warn("DeepSeek slug generation failed: {}", e.getClass().getSimpleName());
        }
        return null;
    }

    private String buildPrompt(String title) {
        return String.format(
            "Convert the following article title into a short, SEO-friendly English URL slug (3-8 words, lowercase, hyphen-separated, no stop words like 'a', 'the', 'of'). Output ONLY the slug.\n\nTitle: %s", title);
    }
}
