plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.vividcinema.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.vividcinema.app"
        minSdk = 26
        targetSdk = 36

        // This is the current 64-bit release line. Keep legacy 32-bit native
        // ABIs for the separately planned compatibility build, not this APK.
        ndk {
            abiFilters += setOf("arm64-v8a", "x86_64")
        }
        versionCode = 3000005
        versionName = "3.0.5"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables { useSupportLibrary = true }
        buildConfigField("String", "FIREBASE_APP_ID", "\"1:1016345599146:android:5fd243fec8816701ba44d3\"")
        buildConfigField("String", "FIREBASE_API_KEY", "\"AIzaSyCTyCj5Ig1gY8qb7oU7KeT6mfZiLzwwcME\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"1016345599146-82jseke8f9ainab0nnu8jtifr8gderfo.apps.googleusercontent.com\"")
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-debug"
            buildConfigField("String", "FIREBASE_APP_ID", "\"1:1016345599146:android:4ec7a8f62be0e0ecba44d3\"")
        }
        // QA build: installable with the production package identity while
        // retaining debug signing, so the owner can test without release keys.
        create("qa") {
            initWith(getByName("debug"))
            // QA keeps the established debug signing identity for safe in-place
            // testing, but must never ship with Android's debuggable flag enabled.
            isDebuggable = false
            applicationIdSuffix = ""
            versionNameSuffix = ""
            matchingFallbacks += listOf("debug")
            buildConfigField("String", "FIREBASE_APP_ID", "\"1:1016345599146:android:5fd243fec8816701ba44d3\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    sourceSets {
        getByName("main") {
            // Website files are copied into a generated asset directory by
            // syncWebsiteAssets below; this avoids shipping repository tooling.
            assets.srcDir(layout.buildDirectory.dir("generated/websiteAssets").get().asFile)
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
        jniLibs {
            // Keep native libraries uncompressed and 16 KB ZIP-aligned (AGP 8.5.1+).
            useLegacyPackaging = false
        }
        resources { excludes += "/META-INF/{AL2.0,LGPL2.1}" }
    }

    testOptions { unitTests.isIncludeAndroidResources = true }
}


val syncWebsiteAssets = tasks.register<org.gradle.api.tasks.Sync>("syncWebsiteAssets") {
    from(rootProject.file(".."))
    into(layout.buildDirectory.dir("generated/websiteAssets"))
    exclude(
        ".git/**",
        ".github/**",
        "android-native/**",
        "node_modules/**",
        "tests/**",
        "functions/**",
        "cloudflare/**",
        "desktop/**",
        "automation/**",
        "docs/**",
        "services/**",
        "api/**",
        "*.md",
        "*.mdx",
        "*.lock",
        "package.json",
        "package-lock.json",
        "firebase.json",
        "wrangler.toml",
        "firestore.rules",
        "firestore.indexes.json",
        ".gitignore",
        ".gitattributes"
    )
}

val syncAndroidLegalNotices = tasks.register<org.gradle.api.tasks.Sync>("syncAndroidLegalNotices") {
    from(rootProject.file("LICENSE")) {
        rename { "ANDROID-APP-GPL-3.0.txt" }
    }
    from(rootProject.file("THIRD_PARTY_LICENSES"))
    into(layout.buildDirectory.dir("generated/websiteAssets/licenses"))
}

tasks.named("preBuild").configure {
    dependsOn(syncWebsiteAssets, syncAndroidLegalNotices)
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)

    val composeBom = platform(libs.androidx.compose.bom)
    implementation(composeBom)
    androidTestImplementation(composeBom)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    debugImplementation(libs.androidx.compose.ui.tooling)

    implementation(libs.okhttp)
    implementation(libs.retrofit)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.auth)
    implementation(libs.firebase.firestore)
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services.auth)
    implementation(libs.googleid)
    implementation(libs.kotlinx.coroutines.play.services)
    implementation(libs.coil.compose)
    implementation(libs.livekit.android)

    // Reikai GPL-3.0 download engine foundation (Media3 direct, HLS and DASH).
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.exoplayer.hls)
    implementation(libs.media3.exoplayer.dash)
    implementation(libs.media3.datasource.okhttp)
    implementation(libs.media3.database)
    implementation(libs.media3.ui)
    // GPL-3.0: FFmpeg software decoders integrated into the existing Media3 player.
    // License and third-party attribution texts are copied into the installed APK assets.
    implementation(libs.nextlib.media3ext)
    implementation(libs.libtorrent4j)
    implementation(libs.libtorrent4j.android.arm64)
    implementation(libs.libtorrent4j.android.arm)

    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.espresso.core)
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
