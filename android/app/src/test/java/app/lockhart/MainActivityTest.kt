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
 * Lockhart Build 3 — startup, injection-regression, timing-fix,
 * and document-start interception tests. Runs under Robolectric;
 * no device or Microsoft account is needed.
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
 *
 * The interception tests are regression tests for the Test 1
 * redo: 2.1 silenced the overlay, but the script still never
 * came alive (no badge, no settings button), because a
 * patch/event-driven script must run at document-start and
 * late injection misses the Xbox app's boot. They fail on the
 * old late-injection approach, which has no interception at
 * all, and pass on document interception.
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
                // inject the script a second time: after it, the
                // last evaluation is the liveness probe, not a
                // second copy of the payload.
                client.onPageFinished(fresh, url)
                assertEquals(
                    MainActivity.ALIVE_PROBE_JS,
                    shadowOf(fresh).lastEvaluatedJavascript,
                )
                assertTrue(first!!.contains("window.BX_EXPOSED = BxExposed"))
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
        assertFalse(script.contains(MainActivity.INJECTED_MARKER))
        val payload = MainActivity.injectionPayload(script)
        assertTrue(payload.contains(MainActivity.FLAGS_PRESET))
        assertTrue(payload.contains(MainActivity.INJECTED_MARKER))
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
        // Strict mode is preserved: the marker and preset are
        // inserted immediately after the script's leading
        // "use strict" directive (the header comment precedes
        // it), marker first, and the script body is intact.
        assertTrue(
            payload.contains(
                "\"use strict\";\n" + MainActivity.INJECTED_MARKER +
                    "\n" + MainActivity.FLAGS_PRESET,
            ),
        )
        assertTrue(payload.contains("window.BX_EXPOSED = BxExposed"))
        assertTrue(payload.contains("bx-header-settings-button"))
    }

    // ---- Document-start interception (Test 1-redo regression) ----
    //
    // The Test 1 redo proved the old late injection (evaluateJavascript
    // at commit-visible / page-finished) can never work: the script is
    // event/patch-driven and must run at document-start, before the
    // Xbox app boots. These tests fail on the old approach — it has no
    // interception at all, so no document is ever served with the
    // payload before the page's own scripts — and pass on the new one.

    private val cannedHtml =
        "<!doctype html><html><head><meta charset=\"utf-8\">" +
            "<script src=\"/app.js\"></script></head>" +
            "<body>play</body></html>"

    private class FakeFetcher(
        private val html: String,
        private val finalUrl: String,
    ) : DocumentFetcher {
        override fun fetch(
            url: String,
            userAgent: String?,
            cookies: String?,
        ): FetchedDocument {
            return FetchedDocument(
                html.toByteArray(Charsets.UTF_8),
                "text/html; charset=utf-8",
                mapOf(
                    "Content-Type" to listOf("text/html; charset=utf-8"),
                    "Content-Security-Policy" to
                        listOf("script-src 'self'"),
                    "Content-Length" to listOf(html.length.toString()),
                    "X-Custom" to listOf("kept"),
                ),
                finalUrl,
            )
        }
    }

    private class FailingFetcher : DocumentFetcher {
        override fun fetch(
            url: String,
            userAgent: String?,
            cookies: String?,
        ): FetchedDocument? = null
    }

    @Test
    fun injectedHtmlRunsScriptBeforePageScripts() {
        val payload = "window.__lockhartInjected=true;window.BX_FLAGS={};"
        val injected = MainActivity.injectScriptIntoHtml(cannedHtml, payload)
        // The payload sits immediately after <head>, before the
        // page's own first script — document-start, not after boot.
        val payloadAt = injected.indexOf(payload)
        val pageScriptAt = injected.indexOf("<script src=\"/app.js\">")
        assertTrue("Payload must be inlined", payloadAt >= 0)
        assertTrue(
            "Payload must precede the page's first script",
            payloadAt < pageScriptAt,
        )
        assertTrue(injected.contains("<script>$payload</script>"))
        // <head> with attributes still works.
        val withAttrs = MainActivity.injectScriptIntoHtml(
            "<html><head lang=\"en\"><title>t</title></head><body/>",
            payload,
        )
        assertTrue(withAttrs.indexOf(payload) < withAttrs.indexOf("<title>"))
        // A literal </script inside a future payload cannot
        // terminate the inline block early.
        val escaped = MainActivity.injectScriptIntoHtml(
            "<html><head></head></html>",
            "var s=\"</script>\";",
        )
        assertTrue(escaped.contains("<\\/script>"))
        // Exactly one raw </script remains: the closing tag of
        // the inline block itself.
        assertEquals(
            1,
            Regex("(?i)</script>").findAll(escaped).count(),
        )
    }

    @Test
    fun interceptionServesPlayDocumentOnly() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val url = "https://www.xbox.com/en-US/play"
                activity.documentFetcher = FakeFetcher(cannedHtml, url)
                val response = activity.interceptDocument(url, true, "GET")
                assertNotNull(
                    "Main-frame GET for a play URL must be intercepted",
                    response,
                )
                val served = response!!.data.readBytes().toString(Charsets.UTF_8)
                // The payload is inlined before the page's script,
                // with the marker and the flag preset ahead of the
                // script body — the script runs at document-start.
                val payloadAt = served.indexOf(MainActivity.INJECTED_MARKER)
                assertTrue(payloadAt >= 0)
                assertTrue(payloadAt < served.indexOf("<script src=\"/app.js\">"))
                assertTrue(served.contains(MainActivity.FLAGS_PRESET))
                // CSP is dropped (an inlined script cannot run under
                // it); other headers survive.
                assertFalse(response.responseHeaders.containsKey("Content-Security-Policy"))
                assertFalse(response.responseHeaders.containsKey("Content-Length"))
                assertEquals("kept", response.responseHeaders["X-Custom"])
                assertEquals("text/html", response.mimeType)

                // Subresources, POSTs, and other pages are not
                // intercepted — they load normally.
                assertNull(activity.interceptDocument(url, false, "GET"))
                assertNull(activity.interceptDocument(url, true, "POST"))
                assertNull(
                    activity.interceptDocument("https://www.xbox.com/en-US/games", true, "GET"),
                )
                // A fetch failure falls back to a normal load.
                activity.documentFetcher = FailingFetcher()
                assertNull(activity.interceptDocument(url, true, "GET"))
                // A redirect to the play.xbox.com preview is never
                // served: the WebView's own preview handling owns it.
                activity.documentFetcher = FakeFetcher(
                    cannedHtml,
                    "https://play.xbox.com/en-US/play",
                )
                assertNull(activity.interceptDocument(url, true, "GET"))
            }
        }
    }

    @Test
    fun interceptedDocumentSkipsEvaluateJavascript() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val url = "https://www.xbox.com/en-US/play"
                activity.documentFetcher = FakeFetcher(cannedHtml, url)
                assertNotNull(activity.interceptDocument(url, true, "GET"))
                // The document was already served with the payload
                // inlined: the commit-visible safety net must not
                // evaluate the script a second time into it.
                val webView = activity.webView!!
                val client = shadowOf(webView).webViewClient
                val fresh = WebView(ApplicationProvider.getApplicationContext())
                client.onPageCommitVisible(fresh, url)
                assertNull(
                    "Intercepted document must not be injected again",
                    shadowOf(fresh).lastEvaluatedJavascript,
                )
            }
        }
    }

    @Test
    fun filterResponseHeadersDropsCspAndLength() {
        val filtered = MainActivity.filterResponseHeaders(
            mapOf(
                "Content-Security-Policy" to listOf("script-src 'self'"),
                "Content-Security-Policy-Report-Only" to listOf("x"),
                "Content-Length" to listOf("42"),
                "Transfer-Encoding" to listOf("chunked"),
                "Content-Type" to listOf("text/html"),
                "X-Kept" to listOf("yes"),
                null to listOf("HTTP/1.1 200 OK"),
            ),
        )
        assertFalse(filtered.containsKey("Content-Security-Policy"))
        assertFalse(filtered.containsKey("Content-Security-Policy-Report-Only"))
        assertFalse(filtered.containsKey("Content-Length"))
        assertFalse(filtered.containsKey("Transfer-Encoding"))
        assertEquals("text/html", filtered["Content-Type"])
        assertEquals("yes", filtered["X-Kept"])
    }

    @Test
    fun aliveProbeChecksMarkerExposedAndHeaderButton() {
        assertTrue(MainActivity.ALIVE_PROBE_JS.contains("__lockhartInjected"))
        assertTrue(MainActivity.ALIVE_PROBE_JS.contains("BX_EXPOSED"))
        assertTrue(MainActivity.ALIVE_PROBE_JS.contains("bx-header-settings-button"))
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
