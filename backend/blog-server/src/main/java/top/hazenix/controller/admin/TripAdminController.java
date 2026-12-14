package top.hazenix.controller.admin;

import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import top.hazenix.dto.TripDraft;
import top.hazenix.result.PageResult;
import top.hazenix.result.Result;
import top.hazenix.service.TripService;
import top.hazenix.service.TripService.AdminTrip;
import top.hazenix.service.TripService.RequestException;
import top.hazenix.utils.AliOssUtil;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.MemoryCacheImageInputStream;
import javax.validation.Valid;
import javax.validation.constraints.NotNull;
import javax.validation.constraints.Positive;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;

@RestController
@RequestMapping("/admin/trips")
@RequiredArgsConstructor
public class TripAdminController {
    private static final int MAX_PHOTO_BYTES = 1024 * 1024;
    private static final long MAX_PHOTO_PIXELS = 24_000_000;
    private static final Map<String, String> PHOTO_EXTENSIONS = Map.of("jpeg", ".jpg", "png", ".png", "gif", ".gif");

    private final TripService tripService;
    private final AliOssUtil aliOssUtil;

    @GetMapping("/page")
    public Result<PageResult> page(@RequestParam(defaultValue = "1") int page,
                                   @RequestParam(defaultValue = "10") int pageSize) {
        return Result.success(tripService.listDrafts(page, pageSize));
    }

    @GetMapping("/{id}")
    public Result<AdminTrip> detail(@PathVariable Long id) {
        return Result.success(tripService.getDraft(id));
    }

    @PostMapping
    public Result<AdminTrip> create(@Valid @RequestBody CreateDraft request) {
        return Result.success(tripService.createDraft(request.slug(), request.draft()));
    }

    @PutMapping("/{id}")
    public Result<AdminTrip> save(@PathVariable Long id, @Valid @RequestBody SaveDraft request) {
        return Result.success(tripService.saveDraft(id, request.slug(), request.version(), request.draft()));
    }

    @PostMapping("/{id}/publish")
    public Result<AdminTrip> publish(@PathVariable Long id, @Valid @RequestBody TripVersion request) {
        return Result.success(tripService.publish(id, request.version()));
    }

    @PostMapping("/{id}/unpublish")
    public Result<AdminTrip> unpublish(@PathVariable Long id, @Valid @RequestBody TripVersion request) {
        return Result.success(tripService.unpublish(id, request.version()));
    }

    @PostMapping("/photos")
    public Result<String> uploadPhoto(@RequestParam("file") MultipartFile file) throws IOException {
        if (file.isEmpty() || file.getSize() > MAX_PHOTO_BYTES) {
            throw new RequestException(HttpStatus.BAD_REQUEST, "请选择不超过 1 MB 的图片");
        }
        byte[] bytes = file.getBytes();
        String extension = photoExtension(bytes);
        return Result.success(aliOssUtil.upload(bytes, "trip-photo" + extension));
    }

    /** 以图片解码结果确定格式，并在解码完整图片前拒绝解压后过大的图片。 */
    private String photoExtension(byte[] bytes) {
        try (MemoryCacheImageInputStream input = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            Iterator<ImageReader> readers = ImageIO.getImageReaders(input);
            if (readers.hasNext()) {
                ImageReader reader = readers.next();
                try {
                    reader.setInput(input, false, true);
                    String extension = PHOTO_EXTENSIONS.get(reader.getFormatName().toLowerCase(Locale.ROOT));
                    if (extension != null
                            && (long) reader.getWidth(0) * reader.getHeight(0) <= MAX_PHOTO_PIXELS
                            && reader.read(0) != null) {
                        return extension;
                    }
                } finally {
                    reader.dispose();
                }
            }
        } catch (IOException | IllegalArgumentException ignored) {
            // 不完整或损坏的文件也视作无效图片。
        }
        throw new RequestException(HttpStatus.BAD_REQUEST, "请选择有效的 JPEG、PNG 或 GIF 图片，像素数不超过 2400 万");
    }

    public record CreateDraft(String slug, @NotNull TripDraft draft) {
    }

    public record SaveDraft(String slug, @NotNull @Positive Long version, @NotNull TripDraft draft) {
    }

    public record TripVersion(@NotNull @Positive Long version) {
    }
}
