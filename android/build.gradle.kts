// Top-level build file for Lockhart (Build 1).
// The Android Gradle Plugin and Kotlin versions are pinned here; the
// compileSdk / targetSdk pairing (37, Android 17) is the same one
// proven by CI on CleanBot.

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.android) apply false
}
