package app.lockhart

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Lockhart Build 3 — plain WebView, script injected at
 * document-start, touch overlay + haptics.
 *
 * No shell chrome: Build 2's hybrid shell (left rail, top bar,
 * 360 Guide overlay) was reverted on Robert's word after Test 1.
 * The app is a plain fullscreen WebView over
 * https://www.xbox.com/play with the bundled Lockhart userscript
 * injected, and the script's own UI (header, settings button,
 * stream menu) is the only UI. The custom shell comes back
 * last, after the overlay controls, haptics, and updater.
 *
 * EARLY INJECTION (Test 1-redo failure, proved by Robert's
 * screenshots): Build 2.1 silenced the script's "Failed to run"
 * overlay, but the script still never came alive — no NCUS
 * badge, no stream icon, no settings button. The script is
 * event/patch-driven: it patches fetch/XHR and the site's
 * renders and listens for the site's own header events, so it
 * MUST run at document-start, before the Xbox app boots.
 * Injection at onPageCommitVisible/onPageFinished is too late:
 * the app has already booted and rendered, the patches miss,
 * and the header events never re-fire. The flag preset only
 * silenced the guard; it cannot rewind the page.
 *
 * The fix is document interception: shouldInterceptRequest
 * fetches the main-frame document itself (same user agent and
 * cookies as the WebView, so the session and redirects match),
 * inlines the payload immediately after <head> — before any
 * page script — and serves the modified document. That is true
 * document-start in a WebView. Content-Security-Policy headers
 * are dropped from the served response (an inlined script
 * cannot run under the page's CSP; userscript managers bypass
 * CSP the same way), and any Set-Cookie headers from the fetch
 * are handed to the WebView's CookieManager so the session
 * stays authenticated. If the fetch fails, or follows a
 * redirect to a URL the script does not match (e.g. the
 * play.xbox.com preview), interception returns null and the
 * WebView loads normally, with the old commit-visible /
 * page-finished evaluateJavascript kept as a safety net. A
 * per-navigation guard (injectedForUrl) plus the set of URLs
 * already served intercepted keeps exactly one injection per
 * document, and the payload sets window.__lockhartInjected so
 * a later liveness probe can prove the script is alive.
 *
 * The locale URL check (Build 1 bug) and the SafariWorkaround
 * flag preset (Test 1 failure) are both kept: the preset is
 * harmless now that the script runs at document-start, and it
 * still protects the evaluateJavascript safety net, which runs
 * after loading.
 *
 * Sign-in is Microsoft's own flow inside the WebView; games
 * stream from Microsoft's servers. This app provides no games
 * and bypasses nothing server-side.
 */
 */
class MainActivity : ComponentActivity() {

    companion object {
        const val PLAY_URL = "https://www.xbox.com/play"
        const val SCRIPT_ASSET = "lockhart.user.js"

        // xbox.com/play currently redirects to play.xbox.com for some
        // accounts; the Lockhart script only runs on xbox.com/play.
        // The migration-clear URL opts the account out of the preview
        // and returns to xbox.com/play (same flow as the upstream
        // opt-out script in scripts/opt-out-play-xbox-com.user.js).
        const val PLAY_XBOX_HOST = "play.xbox.com"
        const val MIGRATION_CLEAR_URL =
            "https://play.xbox.com/migration/clear?=returnUrl=https://www.xbox.com/play"
        private const val TAG = "Lockhart"

        // Preset evaluated before the bundled script reads its
        // flags: our WebView is Chromium, not Safari, and it can
        // never inject at document-start, so the script's Safari
        // workaround guard (which fires whenever the document is
        // no longer loading) must be off, or the script stops the
        // page and shows its "Failed to run" overlay on every load.
        const val FLAGS_PRESET = "window.BX_FLAGS = {SafariWorkaround:false};"

        // One path segment that looks like a locale (en-US, en-GB,
        // fr-FR, pt-BR, zh-Hant, ...), per the script's match "*".
        private val LOCALE_SEGMENT = Regex("^[a-z]{2,3}(-[A-Za-z]{2,4})?$")

        private val CHARSET_REGEX =
            Regex("charset=([^;\\s]+)", RegexOption.IGNORE_CASE)

        /**
         * Matches the bundled script's match pattern, plus the bare
         * play URL before the site redirects to a locale:
         * - https://www.xbox.com/play... (any sub-path)
         * - https://www.xbox.com/<locale>/play...
         * - https://www.xbox.com/auth/msa?...loggedIn... (bare or
         *   locale-prefixed)
         * Nothing else — in particular not the site home, game
         * lists, or other hosts.
         */
        fun shouldInjectScript(url: String): Boolean {
            val uri = Uri.parse(url)
            if (uri.scheme != "https") return false
            if (uri.host != "www.xbox.com") return false
            val segments = uri.pathSegments
            if (segments.isEmpty()) return false
            // /play... or /<locale>/play...
            if (segments[0] == "play") return true
            if (segments.size >= 2 && segments[1] == "play" &&
                LOCALE_SEGMENT.matches(segments[0])
            ) {
                return true
            }
            // /auth/msa... or /<locale>/auth/msa..., with ?loggedIn
            val isAuth = (segments.size >= 2 && segments[0] == "auth" &&
                segments[1] == "msa") ||
                (segments.size >= 3 && segments[1] == "auth" &&
                    segments[2] == "msa" &&
                    LOCALE_SEGMENT.matches(segments[0]))
            if (isAuth) {
                return uri.encodedQuery?.contains("loggedIn") == true
            }
            return false
        }

        // Set by the payload as its first statement, so a later
        // liveness probe can prove the script actually ran in this
        // document (window.BX_EXPOSED alone could be stale).
        const val INJECTED_MARKER = "window.__lockhartInjected=true;"

        // Liveness probe: evaluated after load. injected proves the
        // payload ran; exposed proves the script initialized;
        // headerButton proves its header UI rendered (the NCUS
        // badge / stream icon Robert checks for).
        const val ALIVE_PROBE_JS =
            "JSON.stringify({injected: window.__lockhartInjected===true, " +
                "exposed: !!window.BX_EXPOSED, " +
                "headerButton: !!document.querySelector('.bx-header-settings-button')})"

        /**
         * The JS actually injected: the bundled script with the
         * injected-marker and the SafariWorkaround flag preset
         * inserted right after its leading "use strict" directive
         * (or prepended if the directive is absent), so the marker
         * is set and the flag is set before the script's own flag
         * merge reads window.BX_FLAGS, and strict mode is
         * preserved. A single evaluation keeps the order
         * deterministic — no reliance on two evaluations landing
         * in order.
         */
        fun injectionPayload(script: String): String {
            val marker = "\"use strict\";"
            val idx = script.indexOf(marker)
            val head = INJECTED_MARKER + "\n" + FLAGS_PRESET
            return if (idx >= 0) {
                val end = idx + marker.length
                script.substring(0, end) + "\n" + head +
                    script.substring(end)
            } else {
                head + "\n" + script
            }
        }

        /**
         * Whether the document request may be intercepted and
         * served with the payload inlined: main-frame GETs for
         * URLs the script matches, nothing else. Subresources,
         * POSTs, and other pages load normally.
         */
        fun shouldInterceptDocument(
            url: String,
            isForMainFrame: Boolean,
            method: String,
        ): Boolean {
            return isForMainFrame && method == "GET" &&
                shouldInjectScript(url)
        }

        /**
         * Inline the payload into a document's HTML, immediately
         * after the <head> tag — before any page script, so the
         * payload runs at true document-start. Falls back to
         * after <html>, then to the very start of the document.
         * Any literal "</script" inside the payload is escaped so
         * the inline block cannot terminate early (the current
         * bundle has none; a future bundle might).
         */
        fun injectScriptIntoHtml(html: String, payload: String): String {
            val safe = payload.replace("</script", "<\\/script", ignoreCase = true)
            val tag = "<script>" + safe + "</script>"
            val head = Regex("(?i)<head\\b[^>]*>").find(html)
            if (head != null) {
                val at = head.range.last + 1
                return html.substring(0, at) + tag + html.substring(at)
            }
            val htmlTag = Regex("(?i)<html\\b[^>]*>").find(html)
            if (htmlTag != null) {
                val at = htmlTag.range.last + 1
                return html.substring(0, at) + tag + html.substring(at)
            }
            return tag + html
        }

        /**
         * Response headers for a served intercepted document: the
         * page's own headers, minus the ones that must not survive
         * the rewrite — Content-Security-Policy (an inlined script
         * cannot run under the page's CSP), Content-Length
         * (recomputed from the modified body), and hop-by-hop
         * headers. Multi-value headers keep their first value.
         */
        fun filterResponseHeaders(
            headers: Map<String?, List<String>>,
        ): Map<String, String> {
            val dropped = setOf(
                "content-security-policy",
                "content-security-policy-report-only",
                "content-length",
                "transfer-encoding",
                "connection",
            )
            val out = mutableMapOf<String, String>()
            for ((key, values) in headers) {
                if (key == null) continue
                if (key.lowercase() in dropped) continue
                if (values.isNotEmpty()) out[key] = values[0]
            }
            return out
        }
    }

    var webView: WebView? = null
        private set

    private var script: String? = null
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    // The URL already injected for the current document, so the
    // commit-visible hook and the finished fallback inject exactly
    // once per page load. Reset on every new navigation.
    private var injectedForUrl: String? = null

    // Final URLs already served with the payload inlined by
    // interception, so the evaluateJavascript safety net does not
    // inject the script a second time into the same document.
    // Reset on every new navigation.
    private val interceptedUrls = mutableSetOf<String>()

    // Fetches main-frame documents for interception. A var (and
    // the HttpDocumentFetcher default) so tests can substitute a
    // fake that serves canned HTML without the network.
    var documentFetcher: DocumentFetcher = HttpDocumentFetcher()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val webView = WebView(this)
        this.webView = webView
        setContentView(webView)
        // After setContentView only: window.insetsController needs the
        // decor view to exist — calling it before crashes with an NPE
        // inside PhoneWindow.getInsetsController (caught by the
        // Robolectric startup test on Build 1).
        setFullscreen(true)

        script = try {
            assets.open(SCRIPT_ASSET).bufferedReader().use { it.readText() }
        } catch (e: Exception) {
            Log.w(TAG, "Bundled script asset missing, site will load without it", e)
            null
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            // Cloud streaming starts playback without a tap.
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                val url = request.url.toString()
                if (request.url.host == PLAY_XBOX_HOST &&
                    !url.startsWith(MIGRATION_CLEAR_URL)
                ) {
                    view.loadUrl(MIGRATION_CLEAR_URL)
                    return true
                }
                return false
            }

            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? {
                // True document-start: fetch the document, inline
                // the payload after <head>, serve it. Any failure
                // returns null and the WebView loads normally, with
                // the commit-visible / finished evaluateJavascript
                // kept as a safety net.
                return interceptDocument(
                    request.url.toString(),
                    request.isForMainFrame,
                    request.method,
                ) ?: super.shouldInterceptRequest(view, request)
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                // A new document is starting; the commit-visible and
                // finished hooks may inject into it. Never inject
                // here: the old document is still current, so an
                // evaluation would run the script against the page
                // being left.
                injectedForUrl = null
                interceptedUrls.clear()
            }

            override fun onPageCommitVisible(view: WebView, url: String) {
                super.onPageCommitVisible(view, url)
                // Earliest hook that runs in the new document.
                tryInjectScript(view, url)
            }

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                // Safety net for loads where commit-visible never fires.
                tryInjectScript(view, url)
                // Liveness probe, only for pages the script matches:
                // log whether the payload ran, the script
                // initialized, and its header UI rendered — the
                // proof the Test 1 redo was missing.
                if (shouldInjectScript(url)) {
                    probeScriptAlive(view, url)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                // Surface page JS errors in logcat: without this,
                // a script failure is invisible (the Test 1 redo
                // showed nothing at all when the script stayed dead).
                val text = "JS ${message.messageLevel()}: ${message.message()} " +
                    "(${message.sourceId()}:${message.lineNumber()})"
                when (message.messageLevel()) {
                    ConsoleMessage.MessageLevel.ERROR -> Log.e(TAG, text)
                    ConsoleMessage.MessageLevel.WARNING -> Log.w(TAG, text)
                    else -> Log.i(TAG, text)
                }
                return true
            }
            override fun onShowCustomView(
                view: View,
                callback: CustomViewCallback,
            ) {
                if (customView != null) {
                    callback.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                setFullscreen(true)
                (window.decorView as android.view.ViewGroup).addView(
                    view,
                    android.view.ViewGroup.LayoutParams(
                        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                    ),
                )
            }

            override fun onHideCustomView() {
                customView?.let { (window.decorView as android.view.ViewGroup).removeView(it) }
                customView = null
                customViewCallback?.onCustomViewHidden()
                customViewCallback = null
                setFullscreen(true)
            }
        }

        onBackPressedDispatcher.addCallback(this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    val wv = webView
                    if (wv != null && wv.canGoBack()) {
                        wv.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            })

        webView.loadUrl(PLAY_URL)
    }

    override fun onResume() {
        super.onResume()
        webView?.onResume()
    }

    override fun onPause() {
        webView?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        webView?.destroy()
        webView = null
        super.onDestroy()
    }

    /**
     * Serve a main-frame document with the payload inlined, or
     * null to let the WebView load it normally. Internal (not
     * private) so tests can drive it with a fake fetcher.
     */
    internal fun interceptDocument(
        url: String,
        isForMainFrame: Boolean,
        method: String,
    ): WebResourceResponse? {
        if (!shouldInterceptDocument(url, isForMainFrame, method)) return null
        val script = script ?: return null
        val fetched = try {
            documentFetcher.fetch(
                url,
                webView?.settings?.userAgentString,
                CookieManager.getInstance().getCookie(url),
            )
        } catch (e: Exception) {
            Log.w(TAG, "Document fetch failed, loading normally: $url", e)
            null
        } ?: return null
        // The fetch may have followed a redirect to a URL the
        // script does not match (e.g. the play.xbox.com preview):
        // never serve such a document, let the WebView handle it
        // (its shouldOverrideUrlLoading covers the preview).
        if (!shouldInjectScript(fetched.finalUrl)) return null
        val charsetName = CHARSET_REGEX.find(fetched.contentType ?: "")
            ?.groupValues?.getOrNull(1)?.ifEmpty { null } ?: "UTF-8"
        val html = try {
            String(fetched.bytes, charset(charsetName))
        } catch (e: Exception) {
            Log.w(TAG, "Cannot decode document, loading normally", e)
            return null
        }
        val injected = injectScriptIntoHtml(html, injectionPayload(script))
        interceptedUrls.add(fetched.finalUrl)
        Log.i(TAG, "Serving intercepted document with Lockhart inlined: ${fetched.finalUrl}")
        return WebResourceResponse(
            "text/html",
            charsetName,
            200,
            "OK",
            filterResponseHeaders(fetched.headers),
            ByteArrayInputStream(injected.toByteArray(charset(charsetName))),
        )
    }

    private fun tryInjectScript(view: WebView, url: String) {
        if (injectedForUrl == url) return
        // Already served with the payload inlined at
        // document-start: evaluating again would run the script
        // a second time in the same document.
        if (url in interceptedUrls) return
        if (!shouldInjectScript(url)) return
        val script = script ?: return
        injectedForUrl = url
        view.evaluateJavascript(injectionPayload(script)) { result ->
            // A null result means the evaluation itself errored;
            // log it — a silent failure is how the Test 1 redo
            // stayed invisible.
            if (result == null) {
                Log.w(TAG, "Script evaluation failed for $url")
            }
        }
    }

    private fun probeScriptAlive(view: WebView, url: String) {
        view.evaluateJavascript(ALIVE_PROBE_JS) { result ->
            Log.i(TAG, "Script alive probe for $url: $result")
        }
    }

    private fun setFullscreen(fullscreen: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.insetsController?.let { controller ->
                if (fullscreen) {
                    controller.hide(
                        WindowInsets.Type.statusBars() or
                            WindowInsets.Type.navigationBars()
                    )
                    controller.systemBarsBehavior =
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                } else {
                    controller.show(
                        WindowInsets.Type.statusBars() or
                            WindowInsets.Type.navigationBars()
                    )
                }
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (fullscreen) {
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                    View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                    View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            } else {
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                    View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            }
        }
    }
}

/**
 * A fetched main-frame document: raw bytes, the response
 * Content-Type, all response headers (null key = status line),
 * and the final URL after redirects.
 */
data class FetchedDocument(
    val bytes: ByteArray,
    val contentType: String?,
    val headers: Map<String?, List<String>>,
    val finalUrl: String,
)

/**
 * Fetches a main-frame document for interception. Separated from
 * MainActivity so tests can substitute a fake serving canned
 * HTML without the network.
 */
interface DocumentFetcher {
    fun fetch(url: String, userAgent: String?, cookies: String?): FetchedDocument?
}

/**
 * Real fetcher over HttpURLConnection. Follows redirects (the
 * site redirects /play to a locale, and unsigned sessions to
 * the play.xbox.com preview — the caller checks the final URL).
 * Sends the WebView's user agent and cookies so the session
 * and the redirect chain match what the WebView itself would
 * get, and hands any Set-Cookie headers to the WebView's
 * CookieManager so the session stays authenticated. Only
 * HTTP 200 text/html is served; anything else returns null
 * and the WebView loads normally.
 */
class HttpDocumentFetcher : DocumentFetcher {
    override fun fetch(
        url: String,
        userAgent: String?,
        cookies: String?,
    ): FetchedDocument? {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = true
        connection.connectTimeout = 15000
        connection.readTimeout = 30000
        connection.setRequestProperty(
            "User-Agent",
            userAgent ?: "Mozilla/5.0 (Linux; Android 14)",
        )
        connection.setRequestProperty(
            "Accept",
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        connection.setRequestProperty("Accept-Language", "en-US,en;q=0.9")
        if (!cookies.isNullOrEmpty()) {
            connection.setRequestProperty("Cookie", cookies)
        }
        connection.connect()
        if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
        val contentType = connection.contentType ?: ""
        if (!contentType.contains("text/html", ignoreCase = true)) return null
        val cookieManager = CookieManager.getInstance()
        for ((key, values) in connection.headerFields) {
            if (key != null && key.equals("Set-Cookie", ignoreCase = true)) {
                for (value in values) cookieManager.setCookie(url, value)
            }
        }
        val bytes = connection.inputStream.readBytes()
        return FetchedDocument(
            bytes,
            contentType,
            connection.headerFields,
            connection.url.toString(),
        )
    }
}
