package com.vividcinema.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val VividBackground = Color(0xFF090B10)
private val VividSurface = Color(0xFF141821)
private val VividPrimary = Color(0xFF8B5CF6)
private val VividOnPrimary = Color(0xFFFFFFFF)
private val VividText = Color(0xFFF5F6FA)
private val VividMuted = Color(0xFF9AA3B2)

private val VividColorScheme = darkColorScheme(
    primary = VividPrimary,
    onPrimary = VividOnPrimary,
    background = VividBackground,
    onBackground = VividText,
    surface = VividSurface,
    onSurface = VividText,
    onSurfaceVariant = VividMuted
)

@Composable
fun VividTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = VividColorScheme, content = content)
}
