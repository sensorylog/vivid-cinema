package com.vividcinema.app

import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import org.junit.Assert.assertEquals
import org.junit.Test

class MainActivityLaunchTest {
    @Test
    fun activityRemainsResumedAfterNativeBootstrap() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            Thread.sleep(4_000)
            scenario.onActivity { activity ->
                assertEquals(false, activity.isFinishing)
                assertEquals(false, activity.isDestroyed)
            }
            scenario.moveToState(Lifecycle.State.RESUMED)
            scenario.onActivity { activity ->
                assertEquals(false, activity.isFinishing)
                assertEquals(false, activity.isDestroyed)
            }
        }
    }
}
