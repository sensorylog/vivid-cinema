import groovy.json.JsonSlurper

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

val nativeWebAssets = layout.buildDirectory.dir("generated/nativeWebAssets").get().asFile
val webRepositoryRoot = rootProject.projectDir.parentFile
val buildNativeWebsite = tasks.register<Exec>("buildNativeWebsite") {
    workingDir(webRepositoryRoot)
    commandLine("npm", "run", "build:static")
}
val copyNativeWebSite = tasks.register<Copy>("copyNativeWebSite") {
    dependsOn(buildNativeWebsite)
    from(webRepositoryRoot.resolve("dist"))
    into(nativeWebAssets)
}
val copyNativeWebStyles = tasks.register<Copy>("copyNativeWebStyles") {
    from(rootProject.file("../styles/vivid-native-app.css"))
    into(nativeWebAssets)
}

// Read the developer-supplied Firebase registration file when present. The file is
// intentionally gitignored; CI can provide equivalent values through Gradle properties
// or environment variables without committing project configuration to the repository.
val firebaseConfigFile = file("google-services.json")
val firebaseConfig = if (firebaseConfigFile.isFile) {
    runCatching { JsonSlurper().parse(firebaseConfigFile) as? Map<*, *> }.getOrNull()
} else null
// The production web app's public Firebase config is committed as init.json and
// is already used by the Vivid website. Use it for shared project-level values
// when CI's Android google-services.json only contains the development client.
val firebasePublicConfigFile = webRepositoryRoot.resolve("init.json")
val firebasePublicConfig = if (firebasePublicConfigFile.isFile) {
    runCatching { JsonSlurper().parse(firebasePublicConfigFile) as? Map<*, *> }.getOrNull()
} else null
val firebaseProjectInfo = firebaseConfig?.get("project_info") as? Map<*, *>
val firebaseClients = (firebaseConfig?.get("client") as? List<*>)
    ?.mapNotNull { it as? Map<*, *> }.orEmpty()
val firebaseClientForPackage: (String) -> Map<*, *>? = { packageName ->
    firebaseClients.firstOrNull { client ->
        val info = client["client_info"] as? Map<*, *>
        val androidInfo = info?.get("android_client_info") as? Map<*, *>
        androidInfo?.get("package_name") == packageName
    }
}
val firebaseClient = firebaseClientForPackage("com.vividcinema.app.dev")
val firebaseReleaseClient = firebaseClientForPackage("com.vividcinema.app")
val firebaseClientInfo = firebaseClient?.get("client_info") as? Map<*, *>
val firebaseReleaseClientInfo = firebaseReleaseClient?.get("client_info") as? Map<*, *>
val firebaseOauthClients = firebaseClient?.get("oauth_client") as? List<*>
val firebaseReleaseOauthClients = firebaseReleaseClient?.get("oauth_client") as? List<*>
val firebaseWebClientIdFromFile = firebaseOauthClients
    ?.mapNotNull { it as? Map<*, *> }
    ?.firstOrNull { (it["client_type"] as? Number)?.toInt() == 3 }
    ?.get("client_id") as? String
    ?: firebaseReleaseOauthClients?.mapNotNull { it as? Map<*, *> }
        ?.firstOrNull { (it["client_type"] as? Number)?.toInt() == 3 }
        ?.get("client_id") as? String ?: ""
val firebaseReleaseWebClientIdFromFile = firebaseReleaseOauthClients
    ?.mapNotNull { it as? Map<*, *> }
    ?.firstOrNull { (it["client_type"] as? Number)?.toInt() == 3 }
    ?.get("client_id") as? String ?: ""
val firebaseApiKeyFromFile = ((firebaseClient?.get("api_key") ?: firebaseReleaseClient?.get("api_key")) as? List<*>)
    ?.mapNotNull { it as? Map<*, *> }
    ?.firstOrNull()
    ?.get("current_key") as? String ?: ""
val firebaseApiKeyFromFileOrPublic = firebaseApiKeyFromFile.takeIf { it.isNotBlank() }
    ?: (firebasePublicConfig?.get("apiKey") as? String).orEmpty()
val firebaseApiKey = providers.gradleProperty("VIVID_FIREBASE_API_KEY")
    .orElse(providers.environmentVariable("VIVID_FIREBASE_API_KEY"))
    .getOrElse(firebaseApiKeyFromFileOrPublic)
val firebaseAppIdFromFile = (firebaseClientInfo?.get("mobilesdk_app_id") as? String)
    ?: (firebaseReleaseClientInfo?.get("mobilesdk_app_id") as? String) ?: ""
val firebaseAppId = providers.gradleProperty("VIVID_FIREBASE_APP_ID")
    .orElse(providers.environmentVariable("VIVID_FIREBASE_APP_ID"))
    .getOrElse(firebaseAppIdFromFile)
val firebaseDebugAppId = providers.gradleProperty("VIVID_FIREBASE_DEBUG_APP_ID")
    .orElse(providers.environmentVariable("VIVID_FIREBASE_DEBUG_APP_ID"))
    .getOrElse(firebaseAppId)
val firebaseReleaseAppIdFromFile = firebaseReleaseClientInfo?.get("mobilesdk_app_id") as? String ?: ""
val firebaseReleaseAppId = providers.gradleProperty("VIVID_FIREBASE_RELEASE_APP_ID")
    .orElse(providers.environmentVariable("VIVID_FIREBASE_RELEASE_APP_ID"))
    .getOrElse(firebaseReleaseAppIdFromFile)
val firebaseReleaseGoogleWebClientId = providers.gradleProperty("VIVID_GOOGLE_WEB_CLIENT_ID")
    .orElse(providers.environmentVariable("VIVID_GOOGLE_WEB_CLIENT_ID"))
    .getOrElse(firebaseReleaseWebClientIdFromFile.ifBlank { firebaseWebClientIdFromFile })
val androidVersionCode = providers.gradleProperty("VIVID_ANDROID_VERSION_CODE")
    .orElse(providers.environmentVariable("VIVID_ANDROID_VERSION_CODE"))
    .map { it.toInt() }
    .getOrElse(2100051)
val androidVersionName = providers.gradleProperty("VIVID_ANDROID_VERSION_NAME")
    .orElse(providers.environmentVariable("VIVID_ANDROID_VERSION_NAME"))
    .getOrElse("1.0.51")
val firebaseProjectIdFromFileOrPublic = (firebaseProjectInfo?.get("project_id") as? String)
    ?.takeIf { it.isNotBlank() }
    ?: (firebasePublicConfig?.get("projectId") as? String).orEmpty()
val firebaseProjectId = providers.gradleProperty("VIVID_FIREBASE_PROJECT_ID")
    .orElse(providers.environmentVariable("VIVID_FIREBASE_PROJECT_ID"))
    .getOrElse(firebaseProjectIdFromFileOrPublic)
val tmdbApiKey = providers.gradleProperty("VIVID_TMDB_API_KEY").orElse(providers.environmentVariable("VIVID_TMDB_API_KEY")).getOrElse("6a46c44a2b36f3b6c206e5f19cafa558")
val googleWebClientId = providers.gradleProperty("VIVID_GOOGLE_WEB_CLIENT_ID")
    .orElse(providers.environmentVariable("VIVID_GOOGLE_WEB_CLIENT_ID"))
    .getOrElse(firebaseWebClientIdFromFile)
val releaseStoreFile = providers.gradleProperty("VIVID_RELEASE_STORE_FILE")
    .orElse(providers.environmentVariable("VIVID_RELEASE_STORE_FILE")).getOrElse("")
val releaseStorePassword = providers.gradleProperty("VIVID_RELEASE_STORE_PASSWORD")
    .orElse(providers.environmentVariable("VIVID_RELEASE_STORE_PASSWORD")).getOrElse("")
val releaseKeyAlias = providers.gradleProperty("VIVID_RELEASE_KEY_ALIAS")
    .orElse(providers.environmentVariable("VIVID_RELEASE_KEY_ALIAS")).getOrElse("")
val releaseKeyPassword = providers.gradleProperty("VIVID_RELEASE_KEY_PASSWORD")
    .orElse(providers.environmentVariable("VIVID_RELEASE_KEY_PASSWORD")).getOrElse("")

android {
    sourceSets.getByName("main").assets.srcDir(nativeWebAssets)
    namespace = "com.vividcinema.app"
    compileSdk {
        version = release(37) {
            minorApiLevel = 1
        }
    }
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "com.vividcinema.app"
        minSdk = 28
        targetSdk = 36
        versionCode = androidVersionCode
        versionName = androidVersionName
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "TMDB_API_KEY", "\"$tmdbApiKey\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"$googleWebClientId\"")
        buildConfigField("String", "FIREBASE_API_KEY", "\"$firebaseApiKey\"")
        buildConfigField("String", "FIREBASE_PROJECT_ID", "\"$firebaseProjectId\"")
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
    }

    signingConfigs {
        create("release") {
            if (releaseStoreFile.isNotBlank()) {
                storeFile = file(releaseStoreFile)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-dev"
            buildConfigField("String", "FIREBASE_APP_ID", "\"$firebaseDebugAppId\"")
        }
        release {
            signingConfig = signingConfigs.getByName("release")
            buildConfigField("String", "FIREBASE_APP_ID", "\"$firebaseReleaseAppId\"")
            buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"$firebaseReleaseGoogleWebClientId\"")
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

tasks.named("preBuild").configure { dependsOn(copyNativeWebStyles, copyNativeWebSite) }

val validateReleaseConfiguration = tasks.register("validateReleaseConfiguration") {
    doLast {
        require(androidVersionCode > 2_100_000) {
            "Android release versionCode must exceed the legacy direct-distribution APK range."
        }
        require(androidVersionName.matches(Regex("[0-9]+\\.[0-9]+\\.[0-9]+"))) {
            "Android release versionName must use MAJOR.MINOR.PATCH."
        }
        require(firebaseReleaseAppId.isNotBlank()) {
            "A Firebase Android registration for com.vividcinema.app is required before building an installable release APK."
        }
        require(firebaseApiKey.isNotBlank()) {
            "Firebase API key missing: checked Gradle property, VIVID_FIREBASE_API_KEY environment, google-services.json, and repository init.json at ${rootProject.projectDir.parentFile}/init.json (exists=${firebasePublicConfigFile.isFile}, parsed=${firebasePublicConfig != null})."
        }
        require(firebaseProjectId.isNotBlank()) {
            "Firebase project ID missing: checked Gradle property, VIVID_FIREBASE_PROJECT_ID environment, google-services.json, and repository init.json at ${rootProject.projectDir.parentFile}/init.json (exists=${firebasePublicConfigFile.isFile}, parsed=${firebasePublicConfig != null})."
        }
        require(releaseStoreFile.isNotBlank() && file(releaseStoreFile).isFile &&
            releaseStorePassword.isNotBlank() && releaseKeyAlias.isNotBlank() && releaseKeyPassword.isNotBlank()) {
            "A valid existing Vivid Android signing identity is required for an update APK."
        }
    }
}

// AGP versions do not all expose a preReleaseBuild task. Attach validation to
// the guaranteed release assembly lifecycle instead of eagerly looking up that task.
tasks.matching { it.name == "assembleRelease" }.configureEach {
    dependsOn(validateReleaseConfiguration)
}

// AndroidX DataStore 1.2.0 packages libdatastore_shared_counter.so with a
// misaligned 64-bit GNU_RELRO segment. Pin every DataStore module to 1.2.1,
// which carries the 16 KB-compatible native artifact, without changing APIs.
configurations.configureEach {
    resolutionStrategy.eachDependency {
        if (requested.group == "androidx.datastore" && requested.version != "1.2.1") {
            useVersion("1.2.1")
            because("DataStore 1.2.1 fixes the 16 KB GNU_RELRO alignment regression")
        }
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
    implementation("com.squareup.okhttp3:okhttp-dnsoverhttps:4.12.0")
    implementation("org.drewcarlson:torrentsearch:0.11.0")
    implementation("org.drewcarlson:torrentsearch-jvm:0.11.0")
    implementation("io.ktor:ktor-client-okhttp:3.4.0")
    implementation(libs.androidx.core.ktx)
    // Compose can bring in graphics-path transitively. Pin the current stable
    // AndroidX implementation to refresh the packaged native path library.
    implementation("androidx.graphics:graphics-path:1.1.0")
    implementation("androidx.webkit:webkit:1.14.0")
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
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation(platform(libs.androidx.compose.bom))
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    debugImplementation(libs.androidx.compose.ui.tooling)
}

