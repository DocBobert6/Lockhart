package app.lockhart

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.inputmethod.EditorInfo
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback

/**
 * Lockhart Build 2 — hybrid shell chrome + fixed script injection.
 *
 * A Series X|S-style shell (narrow left rail: Home / Library /
 * Friends; top bar with search; Original Xbox green accent; 360
 * Guide overlay) around a fullscreen WebView over
 * https://www.xbox.com/play, with the bundled Lockhart userscript
 * injected. The library itself is NOT restyled or rebuilt — it is
 * Microsoft's site inside the WebView, untouched. No overlay
 * restyle, no haptics, no updater yet — those are Builds 3–5.
 *
 * INJECTION FIX (Build 1 bug, proved by Robert's screenshots):
 * Build 1's injectScript() stripped "https://www.xbox.com/" and
 * required the rest to start with "play" or "auth/msa" — but the
 * real URL is localized (https://www.xbox.com/en-US/play), so the
 * path is "en-US/play", both checks failed, and
 * evaluateJavascript never ran: the script's header UI (server
 * region badge, stream/settings icon) was absent. The check now
 * matches the script's own @match
 * (https://www.xbox.com/<locale>/play*, .../auth/msa?*loggedIn*),
 * including the bare /play URL before the site redirects to a
 * locale. Injection also moved earlier: Build 1 injected only on
 * onPageFinished, far too late for a @run-at document-start
 * script whose early hooks (fetch patching, preload-state
 * modification) must run before the SPA bootstraps. WebView has
 * no true document-start hook; the earliest reliable hook is
 * onPageCommitVisible (the new document has committed, so
 * evaluateJavascript runs in the new document), with
 * onPageFinished kept as a safety net. onPageStarted is NOT used
 * for injection — it fires while the old document is still
 * current, so an evaluation there would run the script against
 * the page being left. A per-navigation guard (injectedForUrl)
 * keeps exactly one injection per document.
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

        // One path segment that looks like a locale (en-US, en-GB,
        // fr-FR, pt-BR, zh-Hant, ...), per the script's @match "*".
        private val LOCALE_SEGMENT = Regex("^[a-z]{2,3}(-[A-Za-z]{2,4})?$")

        /**
         * Matches the bundled script's @match, plus the bare /play
         * URL before the site redirects to a locale:
         * - https://www.xbox.com/play... (any sub-path)
         * - https://www.xbox.com/<locale>/play...
         * - https://www.xbox.com/auth/msa?...loggedIn... (bare or
         *   locale-prefixed, per @match .../auth/msa?*loggedIn*)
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

        private fun jsString(value: String): String =
            value.replace("\\", "\\\\").replace("'", "\\'")

        /**
         * Clicks the site's own navigation entry for [label] (Home,
         * Library, Friends, Achievements, Settings): the first link
         * or button whose visible text or aria-label starts with the
         * label. Returns true when something was clicked. The site's
         * library is never rebuilt — the shell drives the site's own
         * navigation.
         */
        fun sectionClickScript(label: String): String {
            val want = jsString(label)
            return """(function(){var want='${want}'.toLowerCase();
var els=document.querySelectorAll('a,button,[role="button"],[role="link"]');
for(var i=0;i<els.length;i++){var el=els[i];
var t=(el.textContent||'').replace(/\s+/g,' ').trim().toLowerCase();
var a=(el.getAttribute('aria-label')||'').trim().toLowerCase();
if(t===want||a===want||t.indexOf(want)===0){el.click();return true;}}
return false;})()"""
        }

        /**
         * Types [query] into the site's search box (React-aware:
         * native value setter + input event) and presses Enter.
         * Returns true when a search box was found.
         */
        fun searchScript(query: String): String {
            val q = jsString(query)
            return """(function(){var q='${q}';
var el=document.querySelector('input[type="search"],input[aria-label*="Search" i],input[placeholder*="Search" i]');
if(!el){return false;}
var setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
setter.call(el,q);
el.dispatchEvent(new Event('input',{bubbles:true}));
el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
el.focus();return true;})()"""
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
    private var pendingSection: String? = null
    private var pendingSearch: String? = null

    private lateinit var shellChrome: LinearLayout
    private lateinit var guideOverlay: View
    private lateinit var achievementToast: LinearLayout
    private lateinit var toastTitle: TextView
    private lateinit var toastSubtitle: TextView
    private val hideToastRunnable = Runnable { achievementToast.visibility = View.GONE }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        shellChrome = findViewById(R.id.shellChrome)
        guideOverlay = findViewById(R.id.guideOverlay)
        achievementToast = findViewById(R.id.achievementToast)
        toastTitle = findViewById(R.id.toastTitle)
        toastSubtitle = findViewById(R.id.toastSubtitle)

        val webView = findViewById<WebView>(R.id.webView)
        this.webView = webView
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
                pendingSection?.let { label ->
                    pendingSection = null
                    runSectionClick(view, label)
                }
                pendingSearch?.let { query ->
                    pendingSearch = null
                    runSearch(view, query)
                }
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
                // A stream is going fullscreen: the shell gets out of
                // the way and a 360-style toast names the game.
                setChromeVisible(false)
                showToast(
                    getString(R.string.toast_now_playing),
                    webView.title?.takeIf { it.isNotBlank() }
                        ?: getString(R.string.toast_default_game),
                )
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
                setChromeVisible(true)
                setFullscreen(true)
            }
        }

        onBackPressedDispatcher.addCallback(this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (guideOverlay.visibility == View.VISIBLE) {
                        hideGuide()
                        return
                    }
                    val wv = webView
                    if (wv != null && wv.canGoBack()) {
                        wv.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            })

        wireShell()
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

    private fun wireShell() {
        val navHome = findViewById<Button>(R.id.navHome)
        val navLibrary = findViewById<Button>(R.id.navLibrary)
        val navFriends = findViewById<Button>(R.id.navFriends)
        val railButtons = listOf(navHome, navLibrary, navFriends)
        fun markSelected(selected: Button) {
            for (button in railButtons) {
                button.setTextColor(
                    getColor(
                        if (button == selected) R.color.lockhart_green
                        else R.color.lockhart_text,
                    ),
                )
            }
        }
        navHome.setOnClickListener {
            markSelected(navHome)
            navigateHome()
        }
        navLibrary.setOnClickListener {
            markSelected(navLibrary)
            navigateSection(getString(R.string.nav_library))
        }
        navFriends.setOnClickListener {
            markSelected(navFriends)
            navigateSection(getString(R.string.nav_friends))
        }
        markSelected(navHome)

        val searchBox = findViewById<EditText>(R.id.searchBox)
        searchBox.setOnEditorActionListener { _, actionId, event ->
            val isSearch = actionId == EditorInfo.IME_ACTION_SEARCH ||
                (event != null && event.keyCode == KeyEvent.KEYCODE_ENTER &&
                    event.action == KeyEvent.ACTION_DOWN)
            if (isSearch) {
                submitSearch(searchBox.text.toString())
                true
            } else {
                false
            }
        }

        findViewById<ImageButton>(R.id.guideButton).setOnClickListener { showGuide() }
        findViewById<ImageButton>(R.id.railGuideButton).setOnClickListener { showGuide() }
        findViewById<View>(R.id.guideDim).setOnClickListener { hideGuide() }
        findViewById<ImageButton>(R.id.guideCloseButton).setOnClickListener { hideGuide() }

        findViewById<Button>(R.id.guideHome).setOnClickListener {
            hideGuide()
            navigateHome()
        }
        findViewById<Button>(R.id.guideFriends).setOnClickListener {
            hideGuide()
            navigateSection(getString(R.string.nav_friends))
        }
        findViewById<Button>(R.id.guideAchievements).setOnClickListener {
            hideGuide()
            navigateSection(getString(R.string.guide_achievements))
        }
        findViewById<Button>(R.id.guideSettings).setOnClickListener {
            hideGuide()
            navigateSection(getString(R.string.guide_settings))
        }
    }

    fun navigateHome() {
        webView?.loadUrl(PLAY_URL)
    }

    /**
     * Drives the site's own navigation for [label]. If the WebView
     * is already on xbox.com, the section is clicked in place; if
     * not, the site is loaded first and the click runs once the
     * page finishes. When the site has no such entry, a toast says
     * so instead of silently doing nothing.
     */
    fun navigateSection(label: String) {
        val wv = webView ?: return
        val current = wv.url
        if (current != null && current.startsWith("https://www.xbox.com/")) {
            runSectionClick(wv, label)
        } else {
            pendingSection = label
            wv.loadUrl(PLAY_URL)
        }
    }

    private fun runSectionClick(view: WebView, label: String) {
        view.evaluateJavascript(sectionClickScript(label)) { result ->
            if (result == "false") {
                showToast(label, getString(R.string.toast_section_missing))
            }
        }
    }

    fun submitSearch(query: String) {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) return
        val wv = webView ?: return
        val current = wv.url
        if (current != null && current.startsWith("https://www.xbox.com/")) {
            runSearch(wv, trimmed)
        } else {
            pendingSearch = trimmed
            wv.loadUrl(PLAY_URL)
        }
    }

    private fun runSearch(view: WebView, query: String) {
        view.evaluateJavascript(searchScript(query)) { result ->
            if (result == "false") {
                showToast(query, getString(R.string.toast_section_missing))
            }
        }
    }

    fun showGuide() {
        guideOverlay.visibility = View.VISIBLE
    }

    fun hideGuide() {
        guideOverlay.visibility = View.GONE
    }

    fun isGuideVisible(): Boolean = guideOverlay.visibility == View.VISIBLE

    fun setChromeVisible(visible: Boolean) {
        shellChrome.visibility = if (visible) View.VISIBLE else View.GONE
    }

    fun showToast(title: String, subtitle: String) {
        toastTitle.text = title
        toastSubtitle.text = subtitle
        achievementToast.removeCallbacks(hideToastRunnable)
        achievementToast.visibility = View.VISIBLE
        achievementToast.postDelayed(hideToastRunnable, 4000)
    }

    private fun tryInjectScript(view: WebView, url: String) {
        if (injectedForUrl == url) return
        if (!shouldInjectScript(url)) return
        val script = script ?: return
        injectedForUrl = url
        view.evaluateJavascript(script, null)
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
