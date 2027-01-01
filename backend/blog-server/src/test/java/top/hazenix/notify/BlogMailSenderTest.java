package top.hazenix.notify;

import org.junit.jupiter.api.Test;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import top.hazenix.entity.NotifyConfig;
import top.hazenix.service.NotifyConfigService;

import javax.mail.internet.MimeMessage;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class BlogMailSenderTest {
    @Test
    void onlyReplyMessagesUseSinglePartTextWithoutMailingListHeaders() throws Exception {
        NotifyConfig config = NotifyConfig.builder().smtpUsername("blog@example.org").build();
        NotifyConfigService configs = mock(NotifyConfigService.class);
        when(configs.getRawConfig()).thenReturn(config);
        BlogMailSender sender = spy(new BlogMailSender(configs));
        JavaMailSenderImpl smtp = mock(JavaMailSenderImpl.class);
        doReturn(smtp).when(sender).buildSender(config);
        JavaMailSenderImpl factory = new JavaMailSenderImpl();
        MimeMessage reply = factory.createMimeMessage();
        MimeMessage newsletter = factory.createMimeMessage();
        when(smtp.createMimeMessage()).thenReturn(reply, newsletter);

        sender.sendCommentReply("reader@example.org", "有新回复。");
        sender.send("subscriber@example.org", "文章更新", "<p>新文章</p>");
        verify(smtp).send(reply);
        verify(smtp).send(newsletter);
        reply.saveChanges();
        newsletter.saveChanges();

        assertEquals("reader@example.org", reply.getAllRecipients()[0].toString());
        assertEquals(1, reply.getAllRecipients().length);
        assertTrue(reply.isMimeType("text/plain"));
        assertEquals("有新回复。", reply.getContent());
        assertEquals("auto-generated", reply.getHeader("Auto-Submitted", null));
        assertNull(reply.getHeader("Precedence"));
        assertNull(reply.getHeader("List-Unsubscribe"));
        assertTrue(newsletter.isMimeType("multipart/mixed"));
        assertEquals("bulk", newsletter.getHeader("Precedence", null));
        assertNotNull(newsletter.getHeader("List-Unsubscribe"));
    }
}
