package app.lockhart

import android.view.View
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.Shadows.shadowOf

/**
 * Lockhart Build 2 — startup, injection-regression, and shell tests.
 * Runs under Robolectric; no device or Microsoft account is needed.
 *
 * The injection tests are regression tests for the Build 1 bug
 * Robert proved with screenshots: the script never ran, because
 * Build 1's URL check required the path after "https://www.xbox.com/"
 * to start with "play" — but the real URL is localized
 * (https://www.xbox.com/en-US/play). They fail on the old check
 * (old code returns false for en-US/play and has no
 * onPageCommitVisible hook at all) and pass on the new one.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MainActivityTest {

    @Test
    fun activityStartsAndLoadsPlay() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val webView = activity.webView
                assertNotNull(webView)
                assertEquals(
                    MainActivity.PLAY_URL,
                    shadowOf(webView).lastLoadedUrl,
                )
            }
        }
    }

    @Test
    fun bundledScriptIsLockhart() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val script = context.assets.open(MainActivity.SCRIPT_ASSET)
            .bufferedReader().use { it.readText() }
        // Header line is aligned: "// @name         Lockhart".
        assertTrue(script.contains("// @name         Lockhart"))
        assertTrue(script.contains("DocBobert6/Lockhart"))
        // The script's own integrity marker (also asserted by build.ts).
        assertTrue(script.contains("window.BX_EXPOSED = BxExposed"))
        // The header UI Robert checks for: the server-region badge
        // button and the stream/settings icon installed by
        // HeaderSection (src/modules/ui/header.ts).
        assertTrue(script.contains("bx-header-settings-button"))
        // NOTE: the bundled script still contains upstream strings
        // internally (translation keys, the PromptFont URL) — that is
        // expected for Build 1. Branding is checked on the README and
        // app strings instead (see the CI branding check).
    }

    @Test
    fun appNameIsLockhart() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        assertEquals("Lockhart", context.getString(R.string.app_name))
        assertFalse(context.getString(R.string.app_name).contains("Better xCloud"))
    }

    // ---- Injection URL matching (Build 1 regression) ----

    @Test
    fun injectionMatchesLocalizedPlayUrls() {
        // The real URLs Robert's phone loads. The old check failed
        // every one of these (path "en-US/play" starts with neither
        // "play" nor "auth/msa").
        assertTrue(MainActivity.shouldInjectScript("https://www.xbox.com/en-US/play"))
        assertTrue(MainActivity.shouldInjectScript("https://www.xbox.com/en-GB/play"))
        assertTrue(MainActivity.shouldInjectScript("https://www.xbox.com/en-US/play/games/abc"))
        // Bare /play, before the site redirects to a locale.
        assertTrue(MainActivity.shouldInjectScript("https://www.xbox.com/play"))
        assertTrue(MainActivity.shouldInjectScript("https://www.xbox.com/play/games/abc"))
        // Sign-in return, per the script's @match .../auth/msa?*loggedIn*
        assertTrue(
            MainActivity.shouldInjectScript(
                "https://www.xbox.com/en-US/auth/msa?loggedIn=true",
            ),
        )
        assertTrue(
            MainActivity.shouldInjectScript(
                "https://www.xbox.com/auth/msa?loggedIn=true",
            ),
        )
    }

    @Test
    fun injectionRejectsNonPlayPages() {
        assertFalse(MainActivity.shouldInjectScript("https://www.xbox.com/en-US"))
        assertFalse(MainActivity.shouldInjectScript("https://www.xbox.com/"))
        assertFalse(MainActivity.shouldInjectScript("https://www.xbox.com/en-US/games"))
        assertFalse(MainActivity.shouldInjectScript("https://www.xbox.com/en-US/store"))
        assertFalse(MainActivity.shouldInjectScript("https://www.xbox.com/xbox-game-pass/play-day-one"))
        // Sign-in page without the loggedIn query: not in @match.
        assertFalse(
            MainActivity.shouldInjectScript("https://www.xbox.com/en-US/auth/msa"),
        )
        // Other hosts and non-https: never.
        assertFalse(MainActivity.shouldInjectScript("https://play.xbox.com/en-US/play"))
        assertFalse(MainActivity.shouldInjectScript("http://www.xbox.com/en-US/play"))
        assertFalse(MainActivity.shouldInjectScript("https://www.microsoft.com/en-US/play"))
    }

    @Test
    fun injectionFiresAtCommitVisibleForLocalizedUrl() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val webView = activity.webView!!
                val client = shadowOf(webView).webViewClient
                assertNotNull(client)
                // A fresh WebView that never loaded anything: the only
                // way an evaluation can appear is the commit-visible
                // hook firing for the localized URL. (Driving the
                // activity's own WebView would be inconclusive: its
                // launch load of PLAY_URL may already have evaluated
                // the script.)
                val fresh = WebView(ApplicationProvider.getApplicationContext())
                client.onPageCommitVisible(fresh, "https://www.xbox.com/en-US/play")
                val evaluated = shadowOf(fresh).lastEvaluatedJavascript
                assertNotNull(
                    "Localized /play URL must trigger injection at commit-visible",
                    evaluated,
                )
                // The evaluated script is the Lockhart bundle, header
                // UI included — what Robert sees as the server-region
                // badge and the stream/settings icon.
                assertTrue(evaluated!!.contains("window.BX_EXPOSED = BxExposed"))
                assertTrue(evaluated.contains("bx-header-settings-button"))
            }
        }
    }

    @Test
    fun injectionDoesNotFireForNonPlayPage() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val webView = activity.webView!!
                val client = shadowOf(webView).webViewClient
                val fresh = WebView(ApplicationProvider.getApplicationContext())
                client.onPageCommitVisible(fresh, "https://www.xbox.com/en-US/games")
                client.onPageFinished(fresh, "https://www.xbox.com/en-US/games")
                assertEquals(
                    "A non-play page must not trigger an injection",
                    null,
                    shadowOf(fresh).lastEvaluatedJavascript,
                )
            }
        }
    }

    @Test
    fun injectionRunsExactlyOncePerPage() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val webView = activity.webView!!
                val client = shadowOf(webView).webViewClient
                val fresh = WebView(ApplicationProvider.getApplicationContext())
                val url = "https://www.xbox.com/en-US/play"
                client.onPageCommitVisible(fresh, url)
                val first = shadowOf(fresh).lastEvaluatedJavascript
                assertNotNull(first)
                // The finished fallback for the same URL must not
                // inject the script a second time.
                client.onPageFinished(fresh, url)
                assertEquals(first, shadowOf(fresh).lastEvaluatedJavascript)
            }
        }
    }

    // ---- Hybrid shell chrome ----

    @Test
    fun shellChromeIsVisibleOnLaunch() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                assertEquals(
                    View.VISIBLE,
                    activity.findViewById<View>(R.id.shellChrome).visibility,
                )
                assertEquals(
                    View.VISIBLE,
                    activity.findViewById<View>(R.id.navRail).visibility,
                )
                assertEquals(
                    View.VISIBLE,
                    activity.findViewById<View>(R.id.topBar).visibility,
                )
                assertEquals(
                    View.GONE,
                    activity.findViewById<View>(R.id.guideOverlay).visibility,
                )
                assertEquals(
                    View.GONE,
                    activity.findViewById<View>(R.id.achievementToast).visibility,
                )
            }
        }
    }

    @Test
    fun guideOpensAndCloses() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                assertFalse(activity.isGuideVisible())
                activity.findViewById<View>(R.id.guideButton).performClick()
                assertTrue(activity.isGuideVisible())
                activity.findViewById<View>(R.id.guideCloseButton).performClick()
                assertFalse(activity.isGuideVisible())
            }
        }
    }

    @Test
    fun guideHomeNavigatesAndCloses() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.showGuide()
                assertTrue(activity.isGuideVisible())
                activity.findViewById<View>(R.id.guideHome).performClick()
                assertFalse(activity.isGuideVisible())
                assertEquals(
                    MainActivity.PLAY_URL,
                    shadowOf(activity.webView).lastLoadedUrl,
                )
            }
        }
    }

    @Test
    fun railLibraryDrivesSiteNavigation() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.findViewById<View>(R.id.navLibrary).performClick()
                val evaluated = shadowOf(activity.webView).lastEvaluatedJavascript
                assertNotNull(evaluated)
                assertTrue(evaluated!!.contains("Library"))
            }
        }
    }

    @Test
    fun searchSubmitsQueryToSite() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.submitSearch("Halo")
                val evaluated = shadowOf(activity.webView).lastEvaluatedJavascript
                assertNotNull(evaluated)
                assertTrue(evaluated!!.contains("Halo"))
            }
        }
    }

    @Test
    fun streamStartHidesChromeAndShowsToast() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val webView = activity.webView!!
                val chromeClient = shadowOf(webView).webChromeClient
                assertNotNull(chromeClient)
                val customView = View(activity)
                chromeClient.onShowCustomView(
                    customView,
                    object : WebChromeClient.CustomViewCallback {
                        override fun onCustomViewHidden() {}
                    },
                )
                assertEquals(
                    View.GONE,
                    activity.findViewById<View>(R.id.shellChrome).visibility,
                )
                assertEquals(
                    View.VISIBLE,
                    activity.findViewById<View>(R.id.achievementToast).visibility,
                )
                chromeClient.onHideCustomView()
                assertEquals(
                    View.VISIBLE,
                    activity.findViewById<View>(R.id.shellChrome).visibility,
                )
            }
        }
    }

    @Test
    fun sectionClickScriptTargetsLabel() {
        val script = MainActivity.sectionClickScript("Library")
        assertTrue(script.contains("Library"))
        assertTrue(script.contains("click()"))
        val search = MainActivity.searchScript("Halo")
        assertTrue(search.contains("Halo"))
        assertTrue(search.contains("HTMLInputElement"))
    }
}
