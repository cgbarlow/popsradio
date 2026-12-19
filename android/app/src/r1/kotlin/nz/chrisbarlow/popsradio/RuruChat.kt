package nz.chrisbarlow.popsradio

import org.json.JSONObject
import java.net.URI

/**
 * What the Ruru screen ([RuruActivity], #754) knows of Ruru's web chat page: where it is, which
 * pages stay in the screen, and how spoken words are sent in it. Plain Kotlin, for the JVM tests.
 */
object RuruChat {
    const val HOST = "ruru-chat.chrisbarlow.nz"
    const val URL = "https://$HOST/"
    /** Cloudflare Access, which signs Chris in (an emailed code) before the chat page shows. */
    private const val SIGN_IN_HOST = "cgbarlow.cloudflareaccess.com"

    /** Whether [url] is the chat page itself: the only page words are ever put into. Its sign-in isn't. */
    fun isChat(url: String?): Boolean =
        host(url) == HOST && !runCatching { URI(url!!).path.orEmpty() }.getOrDefault("/cdn-cgi/").startsWith("/cdn-cgi/")

    /** Whether [url] opens in the Ruru screen: the chat and its sign-in. Any other link goes to the browser. */
    fun staysInside(url: String?): Boolean = host(url).let { it == HOST || it == SIGN_IN_HOST }

    /** The host of an https [url] on the usual port, or null. */
    private fun host(url: String?): String? {
        val u = url?.let { runCatching { URI(it) }.getOrNull() } ?: return null
        return u.host?.lowercase()?.takeIf { u.scheme.equals("https", ignoreCase = true) && u.port in setOf(-1, 443) && u.userInfo == null }
    }

    /**
     * JavaScript that sends [words] as a message, through the page's own message box and form
     * (ids `input`, `composer` and `send` in cgbarlow/ruru's ruru/webchat/static/index.html).
     * While Ruru is still answering the page takes no message, so the words wait in the box, and
     * the next press's go after them. Answers one of [Sent]'s names.
     */
    fun script(words: String): String = """
        (function (words) {
          var box = document.getElementById("input"), form = document.getElementById("composer"), send = document.getElementById("send");
          if (!box || !form || !send) return "NO_PAGE";
          var before = box.value.trim();
          box.value = before ? before + " " + words : words;
          box.dispatchEvent(new Event("input"));
          if (send.disabled) return "BUSY";
          form.requestSubmit();
          return "SENT";
        })(${JSONObject.quote(words)})
    """.trimIndent()

    enum class Sent { SENT, BUSY, NO_PAGE }

    /** [script]'s answer as evaluateJavascript hands it over: a JSON string, or "null" if it threw. */
    fun sent(answer: String?): Sent = Sent.entries.find { "\"${it.name}\"" == answer } ?: Sent.NO_PAGE

    /** What to say when `/transcribe` answers [status] instead of words. */
    fun refused(status: Int): String = when (status) {
        403, 410 -> "This R1 isn't paired. Open Pop's Radio first"
        429 -> "No transcribing left for today"
        else -> "Couldn't get the words ($status). Try again"
    }
}
