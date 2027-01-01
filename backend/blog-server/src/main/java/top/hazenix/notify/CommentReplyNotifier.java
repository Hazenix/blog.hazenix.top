package top.hazenix.notify;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.util.DigestUtils;
import org.springframework.web.util.HtmlUtils;
import top.hazenix.config.CommentRateLimiter;
import top.hazenix.entity.Comments;
import top.hazenix.mapper.CommentsMapper;
import top.hazenix.vo.CommentsVO;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Pattern;

@Slf4j
@Component
@RequiredArgsConstructor
public class CommentReplyNotifier {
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
            String where = title == null || title.isBlank() ? "" : "在《" + HtmlUtils.htmlEscape(title) + "》下";
            String html = "<p>你" + where + "的评论有了新回复。</p>"
                    + "<p><a href=\"" + HtmlUtils.htmlEscape(url) + "\">查看回复</a></p>";
            mailSender.send(to, "【Hazenix Blog】你的评论有新回复", html);
        } catch (Exception e) {
            log.warn("Comment reply mail failed parentId={} cause={}", reply.getParentId(), e.getClass().getSimpleName());
        }
    }
}
