package top.hazenix.distribution;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

@Component
@RequiredArgsConstructor
public class DistributionClient {
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10)).build();

    @Value("${blog.distribution.service-url:http://127.0.0.1:9091}")
    private String serviceUrl;

    @Value("${blog.distribution.internal-token:}")
    private String internalToken;

    public JsonNode get(String path) {
        return request("GET", path, null);
    }

    public JsonNode post(String path, Object body) {
        return request("POST", path, body);
    }

    /** 内部服务仅在 loopback 上监听；令牌由环境注入，不能进入日志或响应。 */
    private JsonNode request(String method, String path, Object body) {
        if (internalToken.isBlank()) throw new IllegalStateException("未配置跨平台发布服务令牌");
        try {
            HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(serviceUrl + path))
                    .timeout(Duration.ofMinutes(10))
                    .header("X-Distribution-Token", internalToken)
                    .header("Accept", "application/json");
            if ("POST".equals(method)) {
                builder.header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(body)));
            } else {
                builder.GET();
            }
            HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new IllegalStateException("发布服务返回 HTTP " + response.statusCode());
            }
            return objectMapper.readTree(response.body());
        } catch (IOException e) {
            throw new IllegalStateException("无法连接跨平台发布服务", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("跨平台发布请求被中断", e);
        }
    }
}
