package top.hazenix.test;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import top.hazenix.controller.admin.TripAdminController;
import top.hazenix.dto.TripDraft;
import top.hazenix.entity.Trip;
import top.hazenix.json.JacksonObjectMapper;
import top.hazenix.mapper.TripMapper;
import top.hazenix.service.TripService;
import top.hazenix.service.TripService.RequestException;
import top.hazenix.utils.AliOssUtil;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.time.OffsetDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class TripServiceTest {
    private final TripMapper mapper = mock(TripMapper.class);
    private final JacksonObjectMapper objectMapper = new JacksonObjectMapper();
    private final TripService service = new TripService(mapper, objectMapper);

    @Test
    void savesIncompleteDraftButRejectsPublication() throws Exception {
        TripDraft draft = new TripDraft("测试行程", "2026-11-01", "2026-11-01", null,
                List.of(new TripDraft.Day("day-a", "2026-11-01",
                        List.of(new TripDraft.Stop("stop-a", "", null, null, null, List.of())))),
                List.of());
        Trip row = row(draft);
        when(mapper.findById(1L)).thenReturn(row);
        when(mapper.saveDraft(eq(1L), eq(1L), eq("test-trip"), any())).thenReturn(1);

        assertEquals("测试行程", service.saveDraft(1L, "test-trip", 1, draft).draft().title());
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(RequestException.class, () -> service.publish(1L, 1)).getStatus());
        verify(mapper, never()).publish(1L, 1);
    }

    @Test
    void publishesCrossDayLegWithApproximateFallback() throws Exception {
        Trip row = row(completeTrip());
        when(mapper.findById(1L)).thenReturn(row);
        when(mapper.publish(1L, 1)).thenReturn(1);

        assertTrue(service.publish(1L, 1).draft().legs().get(0).approximate());
        verify(mapper).publish(1L, 1);
    }

    @Test
    void detectsConcurrentWriteEvenAfterInitialVersionCheck() throws Exception {
        TripDraft draft = completeTrip();
        when(mapper.findById(1L)).thenReturn(row(draft));

        assertEquals(HttpStatus.CONFLICT,
                assertThrows(RequestException.class, () -> service.saveDraft(1L, "test-trip", 1, draft)).getStatus());
        verify(mapper).saveDraft(eq(1L), eq(1L), eq("test-trip"), any());
    }

    @Test
    void offlineTripKeepsItsOriginalSlugAndIsAbsentFromPublicRead() throws Exception {
        Trip row = row(completeTrip());
        row.setEverPublished(true);
        when(mapper.findById(1L)).thenReturn(row);

        assertEquals(HttpStatus.BAD_REQUEST,
                assertThrows(RequestException.class, () -> service.saveDraft(1L, "new-slug", 1, completeTrip())).getStatus());
        assertEquals(HttpStatus.NOT_FOUND,
                assertThrows(RequestException.class, () -> service.getPublished("test-trip")).getStatus());
        verify(mapper, never()).saveDraft(eq(1L), eq(1L), any(), any());
    }

    @Test
    void uploadChecksImageBytesBeforeUsingOss() throws Exception {
        AliOssUtil oss = mock(AliOssUtil.class);
        TripAdminController controller = new TripAdminController(service, oss);
        MockMultipartFile invalid = new MockMultipartFile("file", "pretend.png", "image/png", new byte[] {1, 2, 3});

        assertEquals(HttpStatus.BAD_REQUEST,
                assertThrows(RequestException.class, () -> controller.uploadPhoto(invalid)).getStatus());
        verifyNoInteractions(oss);

        ByteArrayOutputStream png = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(new BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB), "png", png));
        when(oss.upload(any(), eq("trip-photo.png"))).thenReturn("https://example.test/photo.png");
        MockMultipartFile valid = new MockMultipartFile("file", "trip.jpeg", "image/jpeg", png.toByteArray());

        assertEquals("https://example.test/photo.png", controller.uploadPhoto(valid).getData());
    }

    private Trip row(TripDraft draft) throws Exception {
        Trip row = new Trip();
        row.setId(1L);
        row.setSlug("test-trip");
        row.setVersion(1L);
        row.setUpdatedAt(OffsetDateTime.parse("2026-11-21T00:00:00Z"));
        row.setDraftPayload(objectMapper.writeValueAsString(draft));
        return row;
    }

    private TripDraft completeTrip() {
        TripDraft.Stop first = new TripDraft.Stop("stop-a", "示例站一", List.of(118.8, 32.0), null, null, List.of());
        TripDraft.Stop second = new TripDraft.Stop("stop-b", "示例站二", List.of(118.7, 32.1), null, null, List.of());
        return new TripDraft("测试行程", "2026-11-01", "2026-11-02", null,
                List.of(new TripDraft.Day("day-a", "2026-11-01", List.of(first)),
                        new TripDraft.Day("day-b", "2026-11-02", List.of(second))),
                List.of(new TripDraft.Leg("stop-a", "stop-b", "walk", null, false)));
    }
}
