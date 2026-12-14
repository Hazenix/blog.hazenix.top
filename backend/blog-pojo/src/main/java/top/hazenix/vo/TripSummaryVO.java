package top.hazenix.vo;

import com.fasterxml.jackson.databind.annotation.JsonSerialize;
import com.fasterxml.jackson.databind.ser.std.ToStringSerializer;
import lombok.Data;

import java.time.OffsetDateTime;

@Data
public class TripSummaryVO {
    private Long id;
    private String slug;
    private String title;
    private String start;
    private String end;
    private String cover;
    private int stopCount;
    private boolean hasPublished;
    private boolean hasDraftChanges;
    private long version;
    @JsonSerialize(using = ToStringSerializer.class)
    private OffsetDateTime updatedAt;
}
