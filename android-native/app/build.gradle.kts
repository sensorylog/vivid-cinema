plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

val firebaseApiKey = providers.gradleProperty("VIVID_FIREBASE_API_KEY").orElse(providers.environmentVariable("VIVID_FIREBASE_API_KEY")).getOrElse("")
val firebaseAppId = providers.gradleProperty("VIVID_FIREBASE_APP_ID").orElse(providers.environmentVariable("VIVID_FIREBASE_APP_ID")).getOrElse("")
val firebaseDebugAppId = providers.gradleProperty("VIVID_FIREBASE_DEBUG_APP_ID").orElse(providers.environmentVariable("VIVID_FIREBASE_DEBUG_APP_ID")).getOrElse(firebaseAppId)
val firebaseReleaseAppId = providers.gradleProperty("VIVID_FIREBASE_RELEASE_APP_ID").orElse(providers.environmentVariable("VIVID_FIREBASE_RELEASE_APP_ID")).getOrElse(firebaseAppId)
val firebaseProjectId = providers.gradleProperty("VIVID_FIREBASE_PROJECT_ID").orElse(providers.environmentVariable("VIVID_FIREBASE_PROJECT_ID")).getOrElse("")
val tmdbApiKey = providers.gradleProperty("VIVID_TMDB_API_KEY").orElse(providers.environmentVariable("VIVID_TMDB_API_KEY")).getOrElse("6a46c44a2b36f3b6c206e5f19cafa558")
val googleWebClientId = providers.gradleProperty("VIVID_GOOGLE_WEB_CLIENT_ID").orElse(providers.environmentVariable("VIVID_GOOGLE_WEB_CLIENT_ID")).getOrElse("")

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
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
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
        resources { excludes += "/META-INF/{AL2.0,LGPL2.1}" }
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.coil.compose)
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)
    implementation(libs.okhttp)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.androidx.media3.exoplayer)
    implementation(libs.androidx.media3.ui)
    implementation(libs.androidx.media3.datasource)
    implementation(libs.androidx.media3.datasource.okhttp)
    implementation(libs.androidx.media3.database)
    implementation(libs.androidx.media3.hls)
    implementation(libs.androidx.media3.dash)

    // libtorrent4j is the native Android transfer engine. No Electron/Node runtime is embedded.
    implementation(libs.libtorrent4j.core)
    runtimeOnly(libs.libtorrent4j.android.arm64)
    runtimeOnly(libs.libtorrent4j.android.arm)
    runtimeOnly(libs.libtorrent4j.android.x8664)

    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.auth)
    implementation(libs.firebase.firestore)
    implementation(libs.firebase.appcheck)
    implementation(libs.firebase.appcheck.playintegrity)
    debugImplementation(libs.firebase.appcheck.debug)
    implementation(libs.kotlinx.coroutines.play.services)

    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    debugImplementation(libs.androidx.compose.ui.tooling)
}

