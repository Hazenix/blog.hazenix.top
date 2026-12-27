package top.hazenix.distribution;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.Data;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import top.hazenix.result.Result;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/admin/distribution")
@RequiredArgsConstructor
public class DistributionController {
    private final DistributionService distributionService;

    @GetMapping("/config")
    public Result<DistributionConfig> getConfig() {
        return Result.success(distributionService.getConfig());
    }

    @PutMapping("/config")
    public Result<Void> updateConfig(@RequestBody DistributionConfig config) {
        distributionService.updateConfig(config);
        return Result.success();
    }

    @GetMapping("/articles/{articleId}")
    public Result<List<DistributionRecord>> list(@PathVariable Long articleId) {
        return Result.success(distributionService.list(articleId));
    }

    @PostMapping("/articles/{articleId}")
    public Result<List<DistributionRecord>> queue(@PathVariable Long articleId,
                                                    @RequestBody QueueRequest request) {
        return Result.success(distributionService.queue(articleId, request.getPlatforms()));
    }

    @GetMapping("/accounts")
    public Result<JsonNode> accounts() {
        return Result.success(distributionService.accounts());
    }

    @PostMapping("/articles/{articleId}/chrome/{platform}")
    public Result<DistributionService.ChromeDraft> beginChrome(@PathVariable Long articleId, @PathVariable String platform) {
        return Result.success(distributionService.beginChrome(articleId, platform));
    }

    public record ChromeReceipt(java.util.UUID taskId, String state, String remoteId, String reason) {}

    @PostMapping("/articles/{articleId}/chrome/{platform}/result")
    public Result<Void> finishChrome(@PathVariable Long articleId, @PathVariable String platform,
                                     @RequestBody ChromeReceipt receipt) {
        distributionService.finishChrome(articleId, platform, receipt.taskId(), receipt.state(), receipt.remoteId(), receipt.reason());
        return Result.success();
    }

    @PostMapping("/accounts/{platform}/start")
    public Result<JsonNode> startLogin(@PathVariable String platform) {
        return Result.success(distributionService.startLogin(platform));
    }

    @GetMapping("/accounts/{platform}/screenshot")
    public Result<JsonNode> screenshot(@PathVariable String platform) {
        return Result.success(distributionService.screenshot(platform));
    }

    @PostMapping("/accounts/{platform}/input")
    public Result<JsonNode> loginInput(@PathVariable String platform,
                                       @RequestBody Map<String, Object> input) {
        return Result.success(distributionService.loginInput(platform, input));
    }

    @PostMapping("/accounts/{platform}/complete")
    public Result<JsonNode> completeLogin(@PathVariable String platform) {
        return Result.success(distributionService.completeLogin(platform));
    }

    @PostMapping("/accounts/{platform}/cancel")
    public Result<JsonNode> cancelLogin(@PathVariable String platform) {
        return Result.success(distributionService.cancelLogin(platform));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Result<Void>> invalid(IllegalArgumentException error) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(Result.error("400", error.getMessage()));
    }

    @Data
    public static class QueueRequest {
        private List<String> platforms;
    }
}
