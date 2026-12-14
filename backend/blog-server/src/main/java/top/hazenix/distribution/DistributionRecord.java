package top.hazenix.distribution;

import com.fasterxml.jackson.annotation.JsonIgnore;
import lombok.Data;

import java.time.LocalDateTime;

@Data
public class DistributionRecord {
    private Long articleId;
    private String platform;
    @JsonIgnore
    private String payload;
    private String state;
    private String remoteId;
    private String remoteUrl;
    private String coverStatus;
    private String message;
    private LocalDateTime updatedAt;
}
