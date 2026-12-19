package nz.chrisbarlow.popsradio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Ruru screen's rules (#754): where words may go, and how they're sent. */
class RuruChatTest {
    @Test fun wordsGoOnlyIntoTheChatPage() {
        assertTrue(RuruChat.isChat("https://ruru-chat.chrisbarlow.nz/"))
        assertTrue(RuruChat.isChat("https://ruru-chat.chrisbarlow.nz/#0123abcd"))
        for (url in listOf(
            null, "", "about:blank", "not a url",
            "http://ruru-chat.chrisbarlow.nz/",
            "https://ruru-chat.chrisbarlow.nz/cdn-cgi/access/logout",
            "https://cgbarlow.cloudflareaccess.com/cdn-cgi/access/login/ruru-chat.chrisbarlow.nz",
            "https://ruru-chat.chrisbarlow.nz.evil.example/",
            "https://ruru-chat.chrisbarlow.nz@evil.example/",
            "https://evil.example/?https://ruru-chat.chrisbarlow.nz/",
        )) assertFalse("$url", RuruChat.isChat(url))
    }

    @Test fun onlyTheChatAndItsSignInOpenInTheScreen() {
        assertTrue(RuruChat.staysInside("https://ruru-chat.chrisbarlow.nz/cdn-cgi/access/authorized?x=1"))
        assertTrue(RuruChat.staysInside("https://cgbarlow.cloudflareaccess.com/cdn-cgi/access/login/x"))
        assertFalse(RuruChat.staysInside("https://other.cloudflareaccess.com/"))
        assertFalse(RuruChat.staysInside("https://github.com/cgbarlow/popsradio"))
        assertFalse(RuruChat.staysInside("intent://x#Intent;end"))
    }

    @Test fun wordsAreQuotedSoTheyCantBeCode() {
        val script = RuruChat.script("say \"hi\"); alert(1) \\ \n")
        assertTrue(script, script.endsWith("""("say \"hi\"); alert(1) \\ \n")"""))
    }

    @Test fun thePagesAnswerIsReadAndAnythingElseIsNotSent() {
        assertEquals(RuruChat.Sent.SENT, RuruChat.sent("\"SENT\""))
        assertEquals(RuruChat.Sent.BUSY, RuruChat.sent("\"BUSY\""))
        for (a in listOf(null, "null", "\"\"", "SENT")) assertEquals(RuruChat.Sent.NO_PAGE, RuruChat.sent(a))
    }
}
