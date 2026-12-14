package top.hazenix.controller.web;


import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import top.hazenix.constant.ErrorCode;
import top.hazenix.constant.MessageConstant;
import top.hazenix.exception.FailUploadException;
import top.hazenix.result.Result;
import top.hazenix.utils.AliOssUtil;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

@RestController
@RequestMapping("/common")
@Slf4j
@RequiredArgsConstructor
public class WebController {

    private static final long MAX_IMAGE_SIZE = 10 * 1024 * 1024;
    private final AliOssUtil aliOssUtil;

    @PostMapping("/upload")
    public Result upload(MultipartFile file) {
        if (file == null || file.isEmpty() || file.getSize() <= 0) {
            log.warn("上传失败：收到空文件");
            throw new FailUploadException(ErrorCode.B00004, "上传文件为空");
        }

        if (file.getSize() > MAX_IMAGE_SIZE) {
            throw new FailUploadException(ErrorCode.B00004, "图片不能超过 10MB");
        }

        String url;
        try {
            byte[] bytes = file.getBytes();
            String extension = imageExtension(bytes);
            if (extension == null) {
                throw new FailUploadException(ErrorCode.B00004, "仅支持 PNG、JPEG、GIF、WebP 图片");
            }
            // OSS 根据扩展名设置响应类型，不使用客户端提供的文件名。
            url = aliOssUtil.upload(bytes, "image." + extension);
        } catch (IOException e) {
            log.error("读取上传文件失败", e);
            throw new FailUploadException(ErrorCode.B00004, MessageConstant.UPLOAD_FAILED);
        }
        return Result.success(url);
    }

    private String imageExtension(byte[] bytes) {
        if (bytes.length >= 8 && Arrays.equals(bytes, 0, 8,
                new byte[]{(byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a}, 0, 8)) return "png";
        if (bytes.length >= 3 && (bytes[0] & 0xff) == 0xff && (bytes[1] & 0xff) == 0xd8
                && (bytes[2] & 0xff) == 0xff) return "jpg";
        if (bytes.length >= 6 && (new String(bytes, 0, 6, StandardCharsets.US_ASCII).equals("GIF87a")
                || new String(bytes, 0, 6, StandardCharsets.US_ASCII).equals("GIF89a"))) return "gif";
        if (bytes.length >= 12 && new String(bytes, 0, 4, StandardCharsets.US_ASCII).equals("RIFF")
                && new String(bytes, 8, 4, StandardCharsets.US_ASCII).equals("WEBP")) return "webp";
        return null;
    }
}
