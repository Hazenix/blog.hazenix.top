package top.hazenix.entity;

import lombok.Data;

import java.time.OffsetDateTime;

@Data
public class Trip {
    private Long id;
    private String slug;
    private long version;
    private String draftPayload;
    private boolean hasPublished;
    private boolean hasDraftChanges;
    private boolean everPublished;
    private OffsetDateTime updatedAt;
}
