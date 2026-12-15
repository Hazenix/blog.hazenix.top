package top.hazenix.test;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import top.hazenix.exception.BussinessException;
import top.hazenix.security.OAuthStateService;

import javax.servlet.http.Cookie;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class OAuthStateServiceTest {
    private final OAuthStateService states = new OAuthStateService();

    @Test
    void bindsCallbackToTheBrowserThatStartedLogin() {
        MockHttpServletResponse start = new MockHttpServletResponse();
        String state = states.issue("github", start);
        assertEquals(43, state.length());
        assertTrue(start.getHeader("Set-Cookie").contains("__Host-blog-oauth-github=" + state));
        assertTrue(start.getHeader("Set-Cookie").contains("HttpOnly"));
        assertTrue(start.getHeader("Set-Cookie").contains("Secure"));
        assertTrue(start.getHeader("Set-Cookie").contains("SameSite=Lax"));
        assertEquals("no-store", start.getHeader("Cache-Control"));

        MockHttpServletRequest sameBrowser = new MockHttpServletRequest();
        sameBrowser.setCookies(new Cookie("__Host-blog-oauth-github", state));
        MockHttpServletResponse callback = new MockHttpServletResponse();
        states.verify("github", state, sameBrowser, callback);
        assertTrue(callback.getHeader("Set-Cookie").contains("Max-Age=0"));

        assertThrows(BussinessException.class,
                () -> states.verify("github", state, new MockHttpServletRequest(), new MockHttpServletResponse()));
        assertThrows(BussinessException.class,
                () -> states.verify("github", "other", sameBrowser, new MockHttpServletResponse()));
    }

    @Test
    void replacesWechatPlaceholderBeforeUrlFragment() {
        String url = states.withState("https://open.weixin.qq.com/connect/qrconnect?appid=example&state=STATE#wechat_redirect", "randomState");
        assertEquals("https://open.weixin.qq.com/connect/qrconnect?appid=example&state=randomState#wechat_redirect", url);
    }
}
