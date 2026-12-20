package nz.chrisbarlow.popsradio

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

/**
 * A web page the R1 talks to ([WebChatActivity], #754), mostly a chat: where it is, which pages stay in the
 * screen, and how spoken words are sent in it. Plain Kotlin, for the JVM tests.
 */
sealed class WebChat(val name: String, val url: String) {
    /** Whether [url] is the chat page itself: the only page words are ever put into. Its sign-in isn't. */
    abstract fun isChat(url: String?): Boolean

    /** Whether [url] opens in the screen: the chat and its sign-in. Any other link goes to the browser. */
    abstract fun staysInside(url: String?): Boolean

    /** JavaScript that puts [words] in the page's message box, after any already there, and answers one of [Sent]'s names. */
    abstract fun script(words: String): String

    /** After [Sent.TYPED]: JavaScript that presses the page's send button, answering SENT, or TYPED if it can't be pressed yet. */
    open val press: String = "\"NO_PAGE\""

    /** JavaScript that answers with the name of the open chat, session or page, for the status line. */
    open val title: String = "document.title"

    /** JavaScript that makes room on the page for the R1's small screen, run again and again, or null. */
    open val fit: String? = null

    /** The page says what it is by itself, so the line at the top shows only news about a press. */
    open fun needsNoName(url: String?) = false

    /** What to say when the page has nowhere to put the words. */
    open val nowhere: String = "Not sent: the chat page isn't ready"

    enum class Sent {
        SENT,
        /** In a text box that isn't a chat's, for the person to send. */
        FILLED,
        /** In the box, with the page's send button still to press. */
        TYPED,
        /** In the box: the chat is still answering, so it takes no message yet. */
        BUSY,
        NO_PAGE,
    }

    /** Ruru, Chris's chief-of-staff agent (cgbarlow/ruru). */
    object Ruru : WebChat("Ruru", "https://ruru-chat.chrisbarlow.nz/") {
        private const val HOST = "ruru-chat.chrisbarlow.nz"
        /** Cloudflare Access, which signs Chris in (an emailed code) before the chat page shows. */
        private const val SIGN_IN_HOST = "cgbarlow.cloudflareaccess.com"

        override fun isChat(url: String?) = page(url)?.let { it.first == HOST && !it.second.startsWith("/cdn-cgi/") } == true

        override fun staysInside(url: String?) = page(url)?.first.let { it == HOST || it == SIGN_IN_HOST }

        override val title = "(document.getElementById(\"title\") || {}).textContent"

        /** The ids are ruru/webchat/static/index.html's, in cgbarlow/ruru. */
        override fun script(words: String) = """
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
    }

    /**
     * Claude on the web: the Claude app won't sign in on an R1, which has no Google Play Store.
     * The page is Anthropic's, so a change to it can stop [script] or [press] finding their way.
     */
    object Claude : WebChat("Claude", "https://claude.ai/new") {
        private const val HOST = "claude.ai"
        /** Everything else on claude.ai needs a sign-in, and may have a message box: chats, Claude Code, Claude Duet. */
        private val SIGN_IN = Regex("/(log-?in|log-?out|sign-?in|sign-?up|magic-link|sso|oauth|auth|verify|onboarding)([-_/].*)?", RegexOption.IGNORE_CASE)

        /**
         * Finds the message box: the one that shows, since a page can keep another's, hidden. Other
         * text boxes, such as a setting's, aren't named for a message or prompt.
         */
        private const val BOX = """
              var shows = function (e) { return e.offsetParent !== null; };
              var boxes = Array.from(document.querySelectorAll('[contenteditable="true"], textarea')).filter(shows);
              var box = boxes.find(function (e) { return /^(code-prompt|chat)-input$/.test(e.getAttribute("data-testid") || ""); }) ||
                boxes.find(function (e) { return /\b(message|prompt|reply)\b/i.test((e.getAttribute("aria-label") || "") + " " + (e.placeholder || "")); });
              if (!box) return "NO_PAGE";"""

        override fun isChat(url: String?) = page(url)?.let { it.first == HOST && !SIGN_IN.matches(it.second) } == true

        override fun staysInside(url: String?) = page(url)?.first == HOST

        override val nowhere = "Not sent: no message box here"

        /** Claude Duet's own channel. Its other channels, /duet/..., keep their names. */
        override fun needsNoName(url: String?) = page(url)?.let { it.first == HOST && it.second.trimEnd('/') == "/duet" } == true

        /**
         * Claude Duet keeps about a quarter of the R1's screen for one row of buttons: makes them
         * smaller and moves the messages up. Only there, as claude.ai changes page without loading
         * one. An adopted sheet, since the page may refuse a new style element.
         */
        override val fit = """
            (function () {
              var sheet = window.popsFit;
              if (!sheet) {
                sheet = window.popsFit = new CSSStyleSheet();
                sheet.replaceSync("[data-title-row][data-messages-phone-layout] { padding-top: 44px !important }" +
                  "[data-messages-phone-layout] > [data-owns-header-title-row] { zoom: 0.62 }");
              }
              sheet.disabled = !/^\/duet(\/|${"$"})/.test(location.pathname);
              if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = document.adoptedStyleSheets.concat(sheet);
            })()
        """.trimIndent()

        /**
         * Typed as a person would, since the box is a rich text editor that keeps its own copy of what's in it.
         * Claude Code has its own box, and the chat's stays on its page, hidden: only a box that shows will do.
         */
        override fun script(words: String) = """
            (function (words) {$BOX
              var plain = box.tagName === "TEXTAREA";
              var before = (plain ? box.value : box.textContent).trim();
              box.focus();
              if (plain) {
                box.setSelectionRange(box.value.length, box.value.length);
              } else {
                var end = document.createRange(), at = getSelection();
                end.selectNodeContents(box); end.collapse(false);
                at.removeAllRanges(); at.addRange(end);
              }
              return document.execCommand("insertText", false, before ? " " + words : words) ? "TYPED" : "NO_PAGE";
            })(${JSONObject.quote(words)})
        """.trimIndent()

        /** A Claude Code session's name is only in its header: its page is always titled "Claude Code". */
        override val title = """
            (function () {
              var session = Array.from(document.querySelectorAll("[data-title-menu-trigger]")).find(function (e) { return e.offsetParent !== null; });
              return (session && session.textContent.trim()) || document.title.replace(/ [-–|] Claude${"$"}/, "");
            })()
        """.trimIndent()

        override val press = """
            (function () {$BOX
              var sends = function (e) {
                return shows(e) && (/^send( message)?$/i.test(e.getAttribute("aria-label") || "") || e.getAttribute("data-testid") === "code-prompt-send");
              };
              var send = null;
              for (var near = box.parentElement; near && !send; near = near.parentElement) send = Array.from(near.querySelectorAll("button")).find(sends);
              if (!send || send.disabled || send.getAttribute("aria-disabled") === "true") return "TYPED";
              send.click();
              if (document.activeElement) document.activeElement.blur();
              return "SENT";
            })()
        """.trimIndent()
    }

    /**
     * The Mac mini's start page, on the home network, and the services it links to. It isn't a chat:
     * the words go into the page's text box, and a search box searches. On a page with no text box,
     * such as the start page, saying a link's name opens it. Nothing else is ever submitted, and
     * passwords and sign-in codes are never filled in.
     */
    object MacMini : WebChat("Mac mini", "http://macmini.local/") {
        private const val HOST = "macmini.local"
        private const val SIGN_IN_HOST = "cgbarlow.cloudflareaccess.com"

        override fun isChat(url: String?) = staysInside(url) && page(url)?.first != SIGN_IN_HOST

        /** Its services on the Mac mini are plain http on their own ports; the public ones are on chrisbarlow.nz. */
        override fun staysInside(url: String?): Boolean {
            val u = url?.let { runCatching { URI(it) }.getOrNull() }
            if (u != null && u.scheme.equals("http", ignoreCase = true) && u.host.equals(HOST, ignoreCase = true) && u.userInfo == null) return true
            val host = page(url)?.first ?: return false
            return host == SIGN_IN_HOST || host.endsWith(".chrisbarlow.nz")
        }

        override val nowhere = "Say a link's name, or tap a text box first"

        override fun script(words: String) = """
            (function (words) {
              var kinds = 'input[type="search"], input[type="text"], input:not([type]), textarea, [contenteditable="true"]';
              var takes = function (e) {
                return e && e.matches(kinds) && !e.disabled && !e.readOnly && e.offsetParent !== null &&
                  !/one-time-code|password|username/.test(e.autocomplete || "") && e.inputMode !== "numeric";
              };
              var boxes = Array.from(document.querySelectorAll(kinds)).filter(takes);
              var box = takes(document.activeElement) ? document.activeElement : boxes.length === 1 ? boxes[0] : null;
              if (!box) {
                var plain = function (s) { return " " + s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " "; };
                var said = plain(words);
                var link = boxes.length ? null : Array.from(document.querySelectorAll('a[href^="http"]')).find(function (a) {
                  var name = plain((a.querySelector("h1, h2, h3, h4, .name, .title") || a).textContent);
                  return name.trim() && said.includes(name);
                });
                if (!link) return "NO_PAGE";
                return "OPEN " + link.href;
              }
              box.focus();
              if (box.type === "search") box.select();
              if (box.type === "search") words = words.replace(/[.!?]+${"$"}/, "");
              if (!document.execCommand("insertText", false, words)) return "NO_PAGE";
              if (box.type !== "search" || !box.form) return "FILLED";
              box.form.requestSubmit();
              box.blur();
              return "SENT";
            })(${JSONObject.quote(words)})
        """.trimIndent()
    }

    companion object {
        /** An https [url]'s host and path, on the usual port, or null. */
        private fun page(url: String?): Pair<String, String>? {
            val u = url?.let { runCatching { URI(it) }.getOrNull() } ?: return null
            val host = u.host?.lowercase() ?: return null
            if (!u.scheme.equals("https", ignoreCase = true) || u.port !in setOf(-1, 443) || u.userInfo != null) return null
            return host to u.path.orEmpty().ifEmpty { "/" }
        }

        /** A script's answer as evaluateJavascript hands it over: a JSON string, or "null" if it threw. */
        fun sent(answer: String?): Sent = Sent.entries.find { "\"${it.name}\"" == answer } ?: Sent.NO_PAGE

        /**
         * The link a script's answer asks for ("OPEN <url>"), or null. The app opens it, not the
         * script: the page would leave itself out of the way Back, having had no touch.
         */
        fun opens(answer: String?): String? =
            runCatching { JSONArray("[$answer]").getString(0) }.getOrNull()?.takeIf { it.startsWith("OPEN ") }?.removePrefix("OPEN ")

        /** The name in a [title] script's answer, on one line, or null if the page hasn't one yet. */
        fun titled(answer: String?): String? =
            runCatching { JSONArray("[$answer]").get(0) as? String }.getOrNull()?.replace(Regex("\\s+"), " ")?.trim()?.take(80)?.ifEmpty { null }

        /** What to say when `/transcribe` answers [status] instead of words. */
        fun refused(status: Int): String = when (status) {
            403, 410 -> "This R1 isn't paired. Open Pop's Radio first"
            429 -> "No transcribing left for today"
            else -> "Couldn't get the words ($status). Try again"
        }
    }
}
