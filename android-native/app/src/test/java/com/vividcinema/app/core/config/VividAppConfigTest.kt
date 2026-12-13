package com.vividcinema.app.core.config

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VividAppConfigTest {
    @Test fun nativeIdentityMatchesExistingVividPackage() {
        assertEquals("com.vividcinema.app", VividAppConfig.APPLICATION_ID)
    }
    @Test fun nativeDownloadEngineIsEnabledForAndroidOfflinePlayback() {
        assertTrue(VividAppConfig.DOWNLOAD_ENGINE_ENABLED)
    }
    @Test fun androidSixteenIsTheReleaseCompatibilityTarget() {
        assertEquals(36, VividAppConfig.ANDROID_TARGET_API)
    }
}
