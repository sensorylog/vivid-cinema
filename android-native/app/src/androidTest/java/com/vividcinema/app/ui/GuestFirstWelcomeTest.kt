package com.vividcinema.app.ui

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import org.junit.Rule
import org.junit.Test

class GuestFirstWelcomeTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun firstLaunchOffersAllThreeEntryChoices() {
        composeRule.setContent {
            VividNativeTheme {
                WelcomeScreen(
                    catalog = null,
                    onSignIn = {},
                    onCreateAccount = {},
                    onGuest = {}
                )
            }
        }

        composeRule.onNodeWithText("Create your free account").fetchSemanticsNode()
        composeRule.onNodeWithText("Sign in").fetchSemanticsNode()
        composeRule.onNodeWithText("Continue as Guest").fetchSemanticsNode()
        composeRule.onNodeWithText("MOVIES  ·  SERIES  ·  ANIME").fetchSemanticsNode()
    }
}
