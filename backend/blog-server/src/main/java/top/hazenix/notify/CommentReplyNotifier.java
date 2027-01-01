package top.hazenix.notify;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.util.DigestUtils;
import top.hazenix.config.CommentRateLimiter;
import top.hazenix.entity.Comments;
import top.hazenix.mapper.CommentsMapper;
import top.hazenix.vo.CommentsVO;

import java.nio.charset.StandardCharsets;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.regex.Pattern;

@Slf4j
@Component
@RequiredArgsConstructor
public class CommentReplyNotifier {
    private static final DateTimeFormatter REPLY_TIME = DateTimeFormatter.ofPattern("M 月 d 日 HH:mm");
    private static final Pattern EMAIL = Pattern.compile("[a-zA-Z0-9_%+-]+(?:\\.[a-zA-Z0-9_%+-]+)*@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\\.)+[a-zA-Z]{2,}");

    private final CommentsMapper commentsMapper;
    private final BlogMailSender mailSender;
    private final CommentRateLimiter rateLimiter;

    @Value("${blog.notify.public-base-url}")
    private String publicBaseUrl;

    @Async
    public void notifyParent(Comments reply, String senderEmail) {
        try {
            // 只信任同一篇文章的父评论，客户端传来的 replyId 不能决定收件人。
            CommentsVO parent = commentsMapper.findReplyTarget(reply.getParentId(), reply.getArticleId());
            if (parent == null || parent.getEmail() == null
                    || (parent.getUserId() != null && parent.getUserId().equals(reply.getUserId()))) {
                return;
            }
            String to = parent.getEmail().trim();
            String normalized = to.toLowerCase(Locale.ROOT);
            if (!EMAIL.matcher(to).matches() || normalized.endsWith(".local")
                    || (senderEmail != null && to.equalsIgnoreCase(senderEmail.trim()))) {
                return;
            }
            // 访客可以自行填写邮箱，按收件人限流，避免多人集中回复造成邮件轰炸。
            String key = "reply-mail:" + DigestUtils.md5DigestAsHex(normalized.getBytes(StandardCharsets.UTF_8));
            if (!rateLimiter.isAllowed(key)) {
                return;
            }
            String path = reply.getArticleId() == 1L ? "/messageboard" : "/article/" + reply.getArticleId();
            String url = publicBaseUrl.replaceAll("/+$", "") + path;
            String title = parent.getArticleTitle();
            String where = title == null || title.isBlank() ? "在博客" : "在《" + title.strip() + "》下";
            String text = reply.getCreateTime().format(REPLY_TIME) + "，有人回复了你" + where + "的评论。\n\n"
                    + "你可以打开原页面，在评论区查看这条回复。\n" + url + "\n\n"
                    + "这是 Hazenix 博客自动发送的提醒，原评论使用了这个邮箱。如果你没有发表过这条评论，请忽略这封邮件。";
            mailSender.sendCommentReply(to, text);
        } catch (Exception e) {
            log.warn("Comment reply mail failed parentId={} cause={}", reply.getParentId(), e.getClass().getSimpleName());
        }
    }
}
