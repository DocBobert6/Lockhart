package app.lockhart

import android.annotation.SuppressLint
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
 * Lockhart Build 1 — playable baseline.
 *
 * A fullscreen WebView over https://www.xbox.com/play with the bundled
 * Lockhart userscript (assets/lockhart.user.js, a copy of
 * dist/lockhart.user.js) injected on every xbox.com/play load.
 * No shell chrome, no overlay restyle, no haptics, no updater yet —
 * those are Builds 2–5.
 *
 * Sign-in is Microsoft's own flow inside the WebView; games stream
 * from Microsoft's servers. This app provides no games and bypasses
 * nothing server-side.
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
    }

    var webView: WebView? = null
        private set

    private var script: String? = null
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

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

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                injectScript(view, url)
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

    private fun injectScript(view: WebView, url: String) {
        val script = script ?: return
        // The Lockhart script's @match is xbox.com/play and the
        // sign-in page; inject there only.
        if (!url.startsWith("https://www.xbox.com/")) return
        val path = url.removePrefix("https://www.xbox.com/")
        if (!path.startsWith("play") && !path.startsWith("auth/msa")) return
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
