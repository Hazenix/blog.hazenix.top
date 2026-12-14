package top.hazenix.test;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;
import top.hazenix.controller.web.WebController;
import top.hazenix.exception.FailUploadException;
import top.hazenix.utils.AliOssUtil;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class WebControllerUploadTest {

    private final AliOssUtil aliOssUtil = mock(AliOssUtil.class);
    private final WebController controller = new WebController(aliOssUtil);

    @Test
    void uploadsImageUsingDetectedTypeInsteadOfClientFilename() {
        byte[] png = {(byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a};
        MockMultipartFile file = new MockMultipartFile("file", "script.html", "text/html", png);
        when(aliOssUtil.upload(any(byte[].class), eq("image.png"))).thenReturn("https://example.com/image.png");

        assertEquals("https://example.com/image.png", controller.upload(file).getData());
        verify(aliOssUtil).upload(png, "image.png");
    }

    @Test
    void rejectsNonImageContentBeforeOssUpload() {
        MockMultipartFile file = new MockMultipartFile("file", "photo.png", "image/png", "not an image".getBytes());

        assertThrows(FailUploadException.class, () -> controller.upload(file));
        verify(aliOssUtil, never()).upload(any(byte[].class), any(String.class));
    }

    @Test
    void rejectsOversizeImageBeforeReadingIt() {
        MultipartFile file = mock(MultipartFile.class);
        when(file.getSize()).thenReturn(10L * 1024 * 1024 + 1);

        assertThrows(FailUploadException.class, () -> controller.upload(file));
        verify(aliOssUtil, never()).upload(any(byte[].class), any(String.class));
    }
}
