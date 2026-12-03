plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

val firebaseApiKey = providers.gradleProperty("VIVID_FIREBASE_API_KEY").orElse(providers.environmentVariable("VIVID_FIREBASE_API_KEY")).getOrElse("")
val firebaseAppId = providers.gradleProperty("VIVID_FIREBASE_APP_ID").orElse(providers.environmentVariable("VIVID_FIREBASE_APP_ID")).getOrElse("")
val firebaseDebugAppId = providers.gradleProperty("VIVID_FIREBASE_DEBUG_APP_ID").orElse(providers.environmentVariable("VIVID_FIREBASE_DEBUG_APP_ID")).getOrElse(firebaseAppId)
val firebaseReleaseAppId = providers.gradleProperty("VIVID_FIREBASE_RELEASE_APP_ID").orElse(providers.environmentVariable("VIVID_FIREBASE_RELEASE_APP_ID")).getOrElse(firebaseAppId)
val firebaseProjectId = providers.gradleProperty("VIVID_FIREBASE_PROJECT_ID").orElse(providers.environmentVariable("VIVID_FIREBASE_PROJECT_ID")).getOrElse("")
// The same public TMDB key is already shipped by the website config. Override it locally/CI if rotated.
val tmdbApiKey = providers.gradleProperty("VIVID_TMDB_API_KEY").orElse(providers.environmentVariable("VIVID_TMDB_API_KEY")).getOrElse("6a46c44a2b36f3b6c206e5f19cafa558")
val googleWebClientId = providers.gradleProperty("VIVID_GOOGLE_WEB_CLIENT_ID").orElse(providers.environmentVariable("VIVID_GOOGLE_WEB_CLIENT_ID")).getOrElse("")
val nativePlaybackResolverUrl = providers.gradleProperty("VIVID_NATIVE_PLAYBACK_RESOLVER_URL").orElse(providers.environmentVariable("VIVID_NATIVE_PLAYBACK_RESOLVER_URL")).getOrElse("")
val nativePlaybackAllowedHosts = providers.gradleProperty("VIVID_NATIVE_PLAYBACK_ALLOWED_HOSTS").orElse(providers.environmentVariable("VIVID_NATIVE_PLAYBACK_ALLOWED_HOSTS")).getOrElse("")

android {
    namespace = "com.vividcinema.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.vividcinema.app"
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        buildConfigField("String", "TMDB_API_KEY", "\"$tmdbApiKey\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"$googleWebClientId\"")
        buildConfigField("String", "FIREBASE_API_KEY", "\"$firebaseApiKey\"")
        buildConfigField("String", "FIREBASE_PROJECT_ID", "\"$firebaseProjectId\"")
        buildConfigField("String", "NATIVE_PLAYBACK_RESOLVER_URL", "\"$nativePlaybackResolverUrl\"")
        buildConfigField("String", "NATIVE_PLAYBACK_ALLOWED_HOSTS", "\"$nativePlaybackAllowedHosts\"")
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-dev"
            buildConfigField("String", "FIREBASE_APP_ID", "\"$firebaseDebugAppId\"")
        }
        release {
            buildConfigField("String", "FIREBASE_APP_ID", "\"$firebaseReleaseAppId\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    val torrentVersion = libs.versions.libtorrent4j.get()

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.media3.exoplayer)
    implementation(libs.androidx.media3.ui)
    implementation(libs.androidx.media3.exoplayer.hls)
    implementation(libs.androidx.media3.exoplayer.dash)
    implementation(libs.androidx.media3.datasource.okhttp)
    implementation(libs.coil.compose)
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)
    implementation(libs.okhttp)

    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.auth)
    implementation(libs.firebase.firestore)
    implementation(libs.firebase.appcheck)
    implementation(libs.firebase.appcheck.playintegrity)
    debugImplementation(libs.firebase.appcheck.debug)
    implementation(libs.kotlinx.coroutines.play.services)

    // Phase 1 engine POC: verify Maven resolution, ABI packaging and JNI loading.
    implementation("org.libtorrent4j:libtorrent4j:$torrentVersion")
    runtimeOnly("org.libtorrent4j:libtorrent4j-android-arm:$torrentVersion")
    runtimeOnly("org.libtorrent4j:libtorrent4j-android-arm64:$torrentVersion")
    runtimeOnly("org.libtorrent4j:libtorrent4j-android-x86:$torrentVersion")
    runtimeOnly("org.libtorrent4j:libtorrent4j-android-x86_64:$torrentVersion")

    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")

    debugImplementation(libs.androidx.compose.ui.tooling)
}
