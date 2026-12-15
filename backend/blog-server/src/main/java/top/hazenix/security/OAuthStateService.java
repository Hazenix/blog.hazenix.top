package top.hazenix.security;

import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;
import top.hazenix.constant.ErrorCode;
import top.hazenix.exception.BussinessException;

import javax.servlet.http.Cookie;
import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;

@Component
public class OAuthStateService {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Duration VALIDITY = Duration.ofMinutes(5);

    public String issue(String provider, HttpServletResponse response) {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String state = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        response.addHeader("Set-Cookie", cookie(provider, state, VALIDITY));
        response.setHeader("Cache-Control", "no-store");
        return state;
    }

    public void verify(String provider, String state, HttpServletRequest request, HttpServletResponse response) {
        response.addHeader("Set-Cookie", cookie(provider, "", Duration.ZERO));
        response.setHeader("Cache-Control", "no-store");
        String expected = null;
        if (request.getCookies() != null) {
            for (Cookie cookie : request.getCookies()) {
                if (cookieName(provider).equals(cookie.getName())) {
                    expected = cookie.getValue();
                    break;
                }
            }
        }
        if (state == null || expected == null || state.length() != 43 ||
                !MessageDigest.isEqual(state.getBytes(StandardCharsets.US_ASCII),
                        expected.getBytes(StandardCharsets.US_ASCII))) {
            throw new BussinessException(ErrorCode.A00001, "OAuth state 无效或已过期");
        }
    }

    public String withState(String authorizationUrl, String state) {
        int fragmentIndex = authorizationUrl.indexOf('#');
        String base = fragmentIndex < 0 ? authorizationUrl : authorizationUrl.substring(0, fragmentIndex);
        String fragment = fragmentIndex < 0 ? "" : authorizationUrl.substring(fragmentIndex);
        String updated = base.replaceFirst("([?&])state=[^&]*", "$1state=" + state);
        if (updated.equals(base)) updated += (base.contains("?") ? "&" : "?") + "state=" + state;
        return updated + fragment;
    }

    private String cookie(String provider, String value, Duration maxAge) {
        // __Host- 前缀禁止子域写入同名 Cookie，避免登录 state 被覆盖。
        return ResponseCookie.from(cookieName(provider), value)
                .httpOnly(true).secure(true).sameSite("Lax").path("/").maxAge(maxAge).build().toString();
    }

    private String cookieName(String provider) {
        if (!provider.equals("google") && !provider.equals("github") && !provider.equals("wechat")) {
            throw new IllegalArgumentException("未知 OAuth 平台");
        }
        return "__Host-blog-oauth-" + provider;
    }
}
