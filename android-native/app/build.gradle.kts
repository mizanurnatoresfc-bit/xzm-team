plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The build number comes from the workflow; it must stay above the Capacitor app's (309) so the phone takes it as an update.
val buildNumber = (System.getenv("XZM_VERSION_CODE") ?: "1000").toInt()

android {
    namespace = "com.xzmteam.erp"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.xzmteam.erp"   // the same app as the one on the staff's phones
        minSdk = 23                          // as the Capacitor 7 app, so nobody's phone is left out
        targetSdk = 35
        versionCode = buildNumber
        versionName = "2.0.$buildNumber"
        buildConfigField("String", "SITE", "\"https://xzmteam.com\"")
        resValue("string", "app_name", "XZM TEAM")
        buildConfigField("Boolean", "TEST_APP", "false")
        buildConfigField("String", "DEMO_SITE", "\"\"")
        manifestPlaceholders["siteHost"] = "xzmteam.com"
        resourceConfigurations += listOf("bn", "en")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Signed afterwards by the workflow with the existing key (apksigner), never here.
        }
        // "XZM TEST": the same app beside the real one on a phone (own package, own sign-ins), on the live site (owner, 29 Dec 2026:
        // "আমার লাইভ সাইট এ করো"). It takes no xzmteam.com links from other apps, offers no updates, and never replaces XZM TEAM.
        create("staging") {
            initWith(getByName("release"))
            applicationIdSuffix = ".test"
            versionNameSuffix = "-test"
            buildConfigField("Boolean", "TEST_APP", "true")
            resValue("string", "app_name", "XZM TEST")
            manifestPlaceholders["siteHost"] = "test.invalid"   // no xzmteam.com link from WhatsApp or SMS opens here: those stay with XZM TEAM
            matchingFallbacks += listOf("release")
        }
        // Only for the tests on an emulator (xzm-team-laravel: tools/e2e): the same shrunk code against a site on this computer with invented
        // data, never the real one. Its own package, a throwaway key, and it can not open xzmteam.com at all.
        create("demo") {
            initWith(getByName("release"))
            applicationIdSuffix = ".demo"
            versionNameSuffix = "-demo"
            val demo = System.getenv("XZM_DEMO_SITE") ?: "http://localhost:8100"
            require(Regex("https?://(localhost|127\\.0\\.0\\.1|10\\.0\\.2\\.2)(:\\d+)?").matches(demo)) { "The demo build is for a site on this computer only" }
            buildConfigField("String", "SITE", "\"$demo\"")
            buildConfigField("String", "DEMO_SITE", "\"$demo\"")
            buildConfigField("Boolean", "TEST_APP", "true")
            resValue("string", "app_name", "XZM DEMO")
            manifestPlaceholders["siteHost"] = "demo.invalid"
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += listOf("release")
        }
    }
    compileOptions {
        isCoreLibraryDesugaringEnabled = true   // java.time on Android 6 and 7
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures {
        buildConfig = true
    }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.3")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("androidx.exifinterface:exifinterface:1.3.7")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging")
    implementation("androidx.fragment:fragment-ktx:1.8.5")   // Firebase brings an old Fragment; permission results need 1.3+
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.9.0")
    testImplementation("junit:junit:4.13.2")
}
