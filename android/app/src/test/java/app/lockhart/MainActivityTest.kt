package app.lockhart

import android.view.View
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.Shadows.shadowOf

/**
 * Lockhart Build 2.1 — startup, injection-regression, and
 * timing-fix tests. Runs under Robolectric; no device or
 * Microsoft account is needed.
 *
 * The injection tests are regression tests for the Build 1 bug
 * Robert proved with screenshots: the script never ran, because
 * Build 1's URL check required the path after "https://www.xbox.com/"
 * to start with "play" — but the real URL is localized
 * (https://www.xbox.com/en-US/play). They fail on the old check
 * (old code returns false for en-US/play and has no
 * onPageCommitVisible hook at all) and pass on the new one.
 *
 * The timing tests are regression tests for the Test 1 failure
 * Robert proved with screenshots: the script DID run in Build 2
 * (green settings button visible) but showed its own "Failed to
 * run Lockhart" overlay. The script's guard fires when the full
 * version loads with the Safari workaround on and the document
 * is no longer loading — which is always true for a WebView
 * injection — so the wrapper must preset window.BX_FLAGS with
 * SafariWorkaround false before the script reads it. They fail
 * if the flag step is removed (the payload is then just the raw
 * script, which carries no preset).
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

    // ---- No shell chrome (Build 2 shell reverted in 2.1) ----

    @Test
    fun noShellChromeOnLaunch() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                // No layout is inflated at all: the WebView IS the
                // content view's only child. (The shell's view IDs
                // no longer exist in R, so the check is structural
                // instead of by ID.)
                val content =
                    activity.findViewById<android.view.ViewGroup>(android.R.id.content)
                assertNotNull(content)
                val webView = activity.webView!!
                assertEquals(webView.parent, content)
                assertEquals(1, content!!.childCount)
            }
        }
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
                // The evaluated payload is the Lockhart bundle with
                // the flag preset — header UI included, what Robert
                // sees as the server-region badge and the
                // stream/settings icon.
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

    // ---- SafariWorkaround flag preset (Test 1 regression) ----

    private fun bundledScript(): String {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        return context.assets.open(MainActivity.SCRIPT_ASSET)
            .bufferedReader().use { it.readText() }
    }

    @Test
    fun injectionPayloadDisablesSafariWorkaround() {
        val script = bundledScript()
        // Discrimination: the raw bundled script carries NO preset
        // of its own — the flag step lives in the wrapper. If the
        // preset is removed from injectionPayload, this test fails
        // (payload == script, preset absent).
        assertFalse(script.contains(MainActivity.FLAGS_PRESET))
        val payload = MainActivity.injectionPayload(script)
        assertTrue(payload.contains(MainActivity.FLAGS_PRESET))
        // The preset must come BEFORE the script's own flag merge
        // (Object.assign over window.BX_FLAGS), or the guard would
        // read the default (workaround on) first.
        val presetAt = payload.indexOf(MainActivity.FLAGS_PRESET)
        val mergeAt = payload.indexOf("Object.assign(DEFAULT_FLAGS, window.BX_FLAGS")
        assertTrue("Script must contain the BX_FLAGS merge", mergeAt >= 0)
        assertTrue(
            "Flag preset must precede the script's flag merge",
            presetAt >= 0 && presetAt < mergeAt,
        )
        // Strict mode is preserved: the preset is inserted
        // immediately after the script's leading "use strict"
        // directive (the header comment precedes it), and the
        // script body is intact.
        assertTrue(
            payload.contains("\"use strict\";\n" + MainActivity.FLAGS_PRESET),
        )
        assertTrue(payload.contains("window.BX_EXPOSED = BxExposed"))
        assertTrue(payload.contains("bx-header-settings-button"))
    }

    @Test
    fun injectionEvaluatesPayloadWithFlagPreset() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val webView = activity.webView!!
                val client = shadowOf(webView).webViewClient
                val fresh = WebView(ApplicationProvider.getApplicationContext())
                client.onPageCommitVisible(fresh, "https://www.xbox.com/en-US/play")
                val evaluated = shadowOf(fresh).lastEvaluatedJavascript
                assertNotNull(
                    "Localized /play URL must trigger injection at commit-visible",
                    evaluated,
                )
                // The evaluated JS is the payload, not the raw
                // script: flag preset first, script body after.
                val presetAt = evaluated!!.indexOf(MainActivity.FLAGS_PRESET)
                assertTrue("Evaluated JS must set the flag preset", presetAt >= 0)
                assertTrue(
                    "Flag preset must precede the script body",
                    presetAt < evaluated.indexOf("window.BX_EXPOSED = BxExposed"),
                )
            }
        }
    }
}
