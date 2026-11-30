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
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback

/**
 * Lockhart Build 2.1 — plain WebView, script timing fixed.
 *
 * No shell chrome: Build 2's hybrid shell (left rail, top bar,
 * 360 Guide overlay) was reverted on Robert's word after Test 1.
 * The app is a plain fullscreen WebView over
 * https://www.xbox.com/play with the bundled Lockhart userscript
 * injected, and the script's own UI (header, settings button,
 * stream menu) is the only UI. No overlay restyle, no haptics,
 * no updater yet — those follow in order, UI shell last.
 *
 * INJECTION FIX, kept from Build 2 (Build 1 bug, proved by
 * Robert's screenshots): Build 1's injectScript stripped
 * "https://www.xbox.com/" and required the rest to start with
 * "play" or "auth/msa" — but the real URL is localized
 * (https://www.xbox.com/en-US/play), so the path is
 * "en-US/play", both checks failed, and evaluateJavascript never
 * ran. The check now matches the script's own match pattern
 * (locale-prefixed play URLs and auth/msa with loggedIn),
 * including the bare play URL before the site redirects to a
 * locale.
 *
 * TIMING FIX (Test 1 failure, proved by Robert's screenshots):
 * the script DID run in Build 2 — the green settings button was
 * visible — but it showed its own "Failed to run Lockhart"
 * overlay. The script must run at document-start: its guard runs
 * when the full version is loaded with the Safari workaround on
 * and the document is no longer loading, and then it stops the
 * page and shows the overlay. A WebView has no true
 * document-start hook, and injection at commit-visible or
 * page-finished is always past loading, so the guard would fire
 * on every load. The fix is in the wrapper, not the script: the
 * injected payload presets window.BX_FLAGS with
 * SafariWorkaround false before the script reads it, so the
 * guard never fires in our WebView. The preset is inserted
 * right after the script's leading "use strict" directive, so
 * strict mode is preserved and the flag is set before the
 * script's own flag merge reads window.BX_FLAGS. Injection
 * itself still happens at onPageCommitVisible (the new document
 * has committed, so evaluateJavascript runs in the new
 * document), with onPageFinished kept as a safety net.
 * onPageStarted is NOT used for injection — it fires while the
 * old document is still current, so an evaluation there would
 * run the script against the page being left. A
 * per-navigation guard (injectedForUrl) keeps exactly one
 * injection per document.
 *
 * Sign-in is Microsoft's own flow inside the WebView; games
 * stream from Microsoft's servers. This app provides no games
 * and bypasses nothing server-side.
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

        /**
         * The JS actually injected: the bundled script with the
         * SafariWorkaround flag preset inserted right after its
         * leading "use strict" directive (or prepended if the
         * directive is absent), so the flag is set before the
         * script's own flag merge reads window.BX_FLAGS, and
         * strict mode is preserved. A single evaluation keeps the
         * order deterministic — no reliance on two evaluations
         * landing in order.
         */
        fun injectionPayload(script: String): String {
            val marker = "\"use strict\";"
            val idx = script.indexOf(marker)
            return if (idx >= 0) {
                val end = idx + marker.length
                script.substring(0, end) + "\n" + FLAGS_PRESET +
                    script.substring(end)
            } else {
                FLAGS_PRESET + "\n" + script
            }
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

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                // A new document is starting; the commit-visible and
                // finished hooks may inject into it. Never inject
                // here: the old document is still current, so an
                // evaluation would run the script against the page
                // being left.
                injectedForUrl = null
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
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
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

    private fun tryInjectScript(view: WebView, url: String) {
        if (injectedForUrl == url) return
        if (!shouldInjectScript(url)) return
        val script = script ?: return
        injectedForUrl = url
        view.evaluateJavascript(injectionPayload(script), null)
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
