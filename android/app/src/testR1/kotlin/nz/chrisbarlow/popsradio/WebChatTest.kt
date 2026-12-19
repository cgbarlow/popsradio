package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web chat screens' rules (#754): where words may go, and how they're sent. */
class WebChatTest {
    @Test fun wordsGoOnlyIntoTheChatPage() {
        assertTrue(WebChat.Ruru.isChat("https://ruru-chat.chrisbarlow.nz/"))
        assertTrue(WebChat.Ruru.isChat("https://ruru-chat.chrisbarlow.nz/#0123abcd"))
        for (url in listOf(
            null, "", "about:blank", "not a url",
            "http://ruru-chat.chrisbarlow.nz/",
            "https://ruru-chat.chrisbarlow.nz/cdn-cgi/access/logout",
            "https://cgbarlow.cloudflareaccess.com/cdn-cgi/access/login/ruru-chat.chrisbarlow.nz",
            "https://ruru-chat.chrisbarlow.nz.evil.example/",
            "https://ruru-chat.chrisbarlow.nz@evil.example/",
            "https://evil.example/?https://ruru-chat.chrisbarlow.nz/",
        )) assertFalse("$url", WebChat.Ruru.isChat(url))
    }

    @Test fun onlyTheChatAndItsSignInOpenInTheScreen() {
        assertTrue(WebChat.Ruru.staysInside("https://ruru-chat.chrisbarlow.nz/cdn-cgi/access/authorized?x=1"))
        assertTrue(WebChat.Ruru.staysInside("https://cgbarlow.cloudflareaccess.com/cdn-cgi/access/login/x"))
        assertFalse(WebChat.Ruru.staysInside("https://other.cloudflareaccess.com/"))
        assertFalse(WebChat.Ruru.staysInside("https://github.com/cgbarlow/popsradio"))
        assertFalse(WebChat.Ruru.staysInside("intent://x#Intent;end"))
    }

    @Test fun wordsAreQuotedSoTheyCantBeCode() {
        val script = WebChat.Ruru.script("say \"hi\"); alert(1) \\ \n")
        assertTrue(script, script.endsWith("""("say \"hi\"); alert(1) \\ \n")"""))
    }

    @Test fun thePagesAnswerIsReadAndAnythingElseIsNotSent() {
        assertEquals(WebChat.Sent.SENT, WebChat.sent("\"SENT\""))
        assertEquals(WebChat.Sent.BUSY, WebChat.sent("\"BUSY\""))
        for (a in listOf(null, "null", "\"\"", "SENT")) assertEquals(WebChat.Sent.NO_PAGE, WebChat.sent(a))
    }

    @Test fun claudesWordsGoOnlyIntoAChat() {
        for (p in listOf("", "/", "/new", "/chat/0b1c-22", "/project/77aa", "/new?q=1"))
            assertTrue(p, WebChat.Claude.isChat("https://claude.ai$p"))
        for (u in listOf(
            "https://claude.ai/login", "https://claude.ai/magic-link#x", "https://claude.ai/settings/billing", "https://claude.ai/recents",
            "http://claude.ai/new", "https://claude.ai.evil.example/new", "https://evil.example/new",
        )) assertFalse(u, WebChat.Claude.isChat(u))
        assertTrue(WebChat.Claude.staysInside("https://claude.ai/login"))
        assertFalse(WebChat.Claude.staysInside("https://accounts.google.com/"))
    }

    @Test fun claudesWordsAreQuotedToo() {
        val script = WebChat.Claude.script("\"); alert(1)")
        assertTrue(script, script.endsWith("""("\"); alert(1)")"""))
    }
}
