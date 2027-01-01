package top.hazenix.test;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.core.task.TaskRejectedException;
import org.springframework.test.util.ReflectionTestUtils;
import top.hazenix.config.CommentRateLimiter;
import top.hazenix.context.BaseContext;
import top.hazenix.dto.CommentsDTO;
import top.hazenix.entity.Comments;
import top.hazenix.entity.User;
import top.hazenix.mapper.ArticleMapper;
import top.hazenix.mapper.CommentsMapper;
import top.hazenix.mapper.UserMapper;
import top.hazenix.notify.BlogMailSender;
import top.hazenix.notify.CommentReplyNotifier;
import top.hazenix.service.impl.CommentsServiceImpl;
import top.hazenix.vo.CommentsVO;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class CommentReplyNotifierTest {
    private final CommentsMapper comments = mock(CommentsMapper.class);
    private final UserMapper users = mock(UserMapper.class);
    private final BlogMailSender mail = mock(BlogMailSender.class);
    private final CommentReplyNotifier notifier = new CommentReplyNotifier(comments, mail, new CommentRateLimiter());
    private final CommentsServiceImpl service = new CommentsServiceImpl(comments, mock(ArticleMapper.class), users, notifier);
    private final CommentsDTO reply = CommentsDTO.builder().articleId(42L).parentId(7L)
            .username("访客").email("sender@example.org").content("新年快乐！").build();
    private final CommentsVO parent = CommentsVO.builder().email("reader@example.org").articleTitle("A & <B>").build();

    CommentReplyNotifierTest() {
        ReflectionTestUtils.setField(notifier, "publicBaseUrl", "https://example.org/");
    }

    @AfterEach
    void clearUser() {
        BaseContext.removeCurrentId();
    }

    @Test
    void signedInReplyToGuestUsesStoredParentAddressAfterInsert() {
        BaseContext.setCurrentId(3L);
        when(users.getById(3L)).thenReturn(User.builder().username("作者").email("author@example.org").build());
        when(comments.findReplyTarget(7L, 42L)).thenReturn(parent);
        service.addComments(reply);
        var order = inOrder(comments, mail);
        order.verify(comments).insert(argThat(c -> c.getEmail() == null && c.getUserId() == 3L));
        order.verify(comments).findReplyTarget(7L, 42L);
        var html = ArgumentCaptor.forClass(String.class);
        order.verify(mail).send(eq("reader@example.org"), eq("【Hazenix Blog】你的评论有新回复"), html.capture());
        assertTrue(html.getValue().contains("A &amp; &lt;B&gt;"));
        assertTrue(html.getValue().contains("https://example.org/article/42"));
        assertFalse(html.getValue().contains(reply.getContent()));
    }

    @Test
    void nestedReplyUsesDirectParentInsteadOfClientSuppliedUser() {
        reply.setArticleId(1L);
        reply.setReplyId(99L);
        when(users.getById(99L)).thenReturn(User.builder().email("other@example.org").build());
        parent.setUserId(4L);
        when(comments.findReplyTarget(7L, 1L)).thenReturn(parent);
        service.addComments(reply);
        verify(mail).send(eq("reader@example.org"), anyString(), contains("https://example.org/messageboard"));
        verifyNoMoreInteractions(mail);
    }

    @Test
    void rootCommentAndUnavailableParentDoNotNotify() {
        service.addComments(reply);
        reply.setParentId(null);
        service.addComments(reply);
        verify(comments, times(2)).insert(any());
        verify(comments).findReplyTarget(7L, 42L);
        verifyNoMoreInteractions(comments, mail);
    }

    @Test
    void skipsSelfMissingInvalidAndMultipleAddresses() {
        when(comments.findReplyTarget(7L, 42L)).thenReturn(parent);
        for (String address : new String[]{null, "", "null", "id@wechat.local", "user@localhost",
                "a@example.org,b@example.org", "a@example.org\r\nBcc:b@example.org", " SENDER@example.org "}) {
            parent.setEmail(address);
            service.addComments(reply);
        }
        BaseContext.setCurrentId(3L);
        when(users.getById(3L)).thenReturn(User.builder().email("reader@example.org").build());
        parent.setEmail("reader@example.org");
        service.addComments(reply);
        parent.setEmail("old@example.org");
        parent.setUserId(3L);
        service.addComments(reply);
        verifyNoInteractions(mail);
    }

    @Test
    void rateLimitsRepeatedMailToSameInboxWithoutRejectingReplies() {
        when(comments.findReplyTarget(7L, 42L)).thenReturn(parent);
        for (int n = 0; n < 7; n++) service.addComments(reply);
        verify(mail, times(6)).send(anyString(), anyString(), anyString());
        verify(comments, times(7)).insert(any());
    }

    @Test
    void failedInsertDoesNotSendAndFailedDeliveryDoesNotFailTheReply() {
        when(comments.findReplyTarget(7L, 42L)).thenReturn(parent);
        doThrow(new IllegalStateException()).doNothing().when(comments).insert(any());
        assertThrows(IllegalStateException.class, () -> service.addComments(reply));
        verifyNoInteractions(mail);
        doThrow(new RuntimeException("SMTP unavailable")).when(mail).send(anyString(), anyString(), anyString());
        assertDoesNotThrow(() -> service.addComments(reply));
        verify(mail).send(anyString(), anyString(), anyString());
    }

    @Test
    void rejectedAsyncTaskDoesNotFailSavedReply() {
        var unavailable = mock(CommentReplyNotifier.class);
        doThrow(new TaskRejectedException("busy")).when(unavailable).notifyParent(any(Comments.class), anyString());
        var busyService = new CommentsServiceImpl(comments, mock(ArticleMapper.class), users, unavailable);
        assertDoesNotThrow(() -> busyService.addComments(reply));
        verify(comments).insert(any());
    }
}
