plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "app.lockhart"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.lockhart"
        minSdk = 26
        targetSdk = 37
        versionCode = 5
        versionName = "0.1.0-build3.1"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // Unit tests run under Robolectric and need the real manifest,
    // resources, and assets (the startup test launches the activity
    // and the script test reads the bundled Lockhart userscript asset).
    // AGP's default for this flag is false, and without it Robolectric
    // runs against a synthetic default manifest.
    testOptions {
        unitTests.isIncludeAndroidResources = true
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity)

    testImplementation(libs.junit)
    testImplementation(libs.androidx.junit.ext)
    testImplementation(libs.robolectric)
}
