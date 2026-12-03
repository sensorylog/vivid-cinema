plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.vividcinema.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.vividcinema.app"
        // API 28 is the minimum supported by the maintained libtorrent4j 2.1 line.
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        debug {
            // Keep development installs separate from the existing Capacitor app.
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-dev"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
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
