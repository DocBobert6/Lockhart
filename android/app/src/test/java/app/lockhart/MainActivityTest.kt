package app.lockhart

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
 * Lockhart Build 1 — startup + bundled-script tests.
 * Runs under Robolectric; no device or Microsoft account is needed.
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
}
