package com.vividcinema.app

import android.graphics.Color
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NativeDisplayCutoutTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<MainActivity>()

    @Test
    fun edgeToEdgeWindowExposesTransparentBarsAndDisplayCutoutInsets() {
        composeRule.waitForIdle()
        composeRule.runOnUiThread {
            val window = composeRule.activity.window
            assertEquals(Color.TRANSPARENT, window.statusBarColor)
            assertEquals(Color.TRANSPARENT, window.navigationBarColor)
            val insets = requireNotNull(window.decorView.rootWindowInsets) {
                "The Android window must expose system window insets."
            }
            assertNotNull(
                "The notched Pixel emulator must report its display cutout to the app.",
                insets.displayCutout
            )
        }
    }
}
