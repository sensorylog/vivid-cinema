package com.vividcinema.app

import android.graphics.Color
import android.view.WindowInsets
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NativeDisplayCutoutTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<MainActivity>()

    @Test
    fun edgeToEdgeWindowExposesTransparentBarsAndSystemBarInsets() {
        composeRule.waitForIdle()
        composeRule.runOnUiThread {
            val window = composeRule.activity.window
            assertEquals(Color.TRANSPARENT, window.statusBarColor)
            assertEquals(Color.TRANSPARENT, window.navigationBarColor)
            val insets = requireNotNull(window.decorView.rootWindowInsets) {
                "The Android window must expose system window insets."
            }
            val systemBarInsets = insets.getInsets(
                WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars()
            )
            assertEquals("The status bar inset must be exposed to the app.", true, systemBarInsets.top > 0)
            assertEquals("The navigation bar inset must be exposed to the app.", true, systemBarInsets.bottom > 0)
        }
    }
}
