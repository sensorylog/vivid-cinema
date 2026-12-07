package com.vividcinema.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.safeContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import coil.compose.AsyncImage
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.vividcinema.app.data.auth.EmailVerificationRequiredException
import com.vividcinema.app.data.auth.FirebaseAuthRepository
import com.vividcinema.app.data.auth.GoogleSignInRepository
import androidx.compose.ui.platform.LocalContext
import com.vividcinema.app.data.profile.NativeProfileRepository
import com.vividcinema.app.data.catalog.NativeCatalogRepository
import com.vividcinema.app.data.library.NativeLibraryRepository
import com.vividcinema.app.data.premium.NativePremiumRepository
import com.vividcinema.app.data.download.NativeDownloadRepository
import com.vividcinema.app.data.profile.NativeProfile
import kotlinx.coroutines.launch
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.tasks.await

private val VividBackground = Color(0xFF080A0E)
private val VividSurface = Color(0xFF111318)
private val VividAccent = Color(0xFFC7FF55)
private val VividMuted = Color(0xFF92939A)

@Composable
fun VividNativeTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = VividAccent,
            onPrimary = Color(0xFF080A0E),
            background = VividBackground,
            onBackground = Color(0xFFF7F5FA),
            surface = VividSurface,
            onSurface = Color(0xFFF7F5FA),
            surfaceVariant = Color(0xFF191B21),
            onSurfaceVariant = VividMuted,
            secondary = Color(0xFFC7FF55)
        ),
        content = content
    )
}

private enum class AuthMode { SIGN_IN, CREATE_ACCOUNT, RESET_PASSWORD }

@Composable
fun VividApp(
    authRepository: FirebaseAuthRepository?,
    profileRepository: NativeProfileRepository?,
    catalogRepository: NativeCatalogRepository?,
    libraryRepository: NativeLibraryRepository?,
    premiumRepository: NativePremiumRepository?,
    googleWebClientId: String,
    configurationError: String?,
    downloadRepository: NativeDownloadRepository
) {
    var user by remember(authRepository) { mutableStateOf(authRepository?.currentUser) }
    var authRefreshKey by remember { mutableStateOf(0) }
    val context = LocalContext.current
    val appScope = rememberCoroutineScope()
    val googleSignInRepository = remember(context, authRepository, googleWebClientId) {
        if (authRepository != null && googleWebClientId.isNotBlank()) GoogleSignInRepository(context, googleWebClientId, authRepository) else null
    }
    var activeProfile by remember(user?.uid) { mutableStateOf<NativeProfile?>(null) }
    var profileCheckComplete by remember(user?.uid) { mutableStateOf(false) }
    var guestMode by remember { mutableStateOf(false) }
    var entryChoice by remember { mutableStateOf<String?>(null) }
    var returnToGuest by remember { mutableStateOf(false) }
    var pendingGuestResume by remember { mutableStateOf<GuestResumeState?>(null) }

    DisposableEffect(authRepository) {
        if (authRepository == null) {
            onDispose { }
        } else {
            val listener = FirebaseAuth.AuthStateListener { auth -> user = auth.currentUser }
            authRepository.addAuthStateListener(listener)
            onDispose { authRepository.removeAuthStateListener(listener) }
        }
    }

    LaunchedEffect(user?.uid, user?.isEmailVerified, authRefreshKey) {
        if (user == null || user?.isEmailVerified != true || profileRepository == null) {
            activeProfile = null
            profileCheckComplete = true
        } else {
            profileCheckComplete = false
            val restoredId = runCatching { profileRepository.restoreProfileSession() }.getOrNull()
            activeProfile = if (restoredId == null) null else
                runCatching { profileRepository.fetchProfiles().firstOrNull { it.id == restoredId } }.getOrNull()
            profileCheckComplete = true
        }
    }

    Surface(modifier = Modifier.fillMaxSize(), color = VividBackground) {
        Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeContent), contentAlignment = Alignment.TopCenter) {
            Box(Modifier.widthIn(max = 1200.dp).fillMaxSize()) {
        when {
            guestMode -> if (catalogRepository == null) ConfigurationScreen("The Vivid catalogue is temporarily unavailable.") else GuestCinemaScreen(
                catalog = catalogRepository,
                initialResume = pendingGuestResume,
                onSignIn = { resume -> pendingGuestResume = resume; returnToGuest = true; guestMode = false; entryChoice = "sign-in" },
                onCreateAccount = { resume -> pendingGuestResume = resume; returnToGuest = true; guestMode = false; entryChoice = "create-account" }
            )
            user == null && entryChoice == null -> WelcomeScreen(
                catalog = catalogRepository,
                onSignIn = { returnToGuest = false; entryChoice = "sign-in" },
                onCreateAccount = { returnToGuest = false; entryChoice = "create-account" },
                onGuest = { guestMode = true }
            )
            authRepository == null -> ConfigurationScreen(
                message = configurationError ?: "Native account services are not configured."
            )
            user == null -> AuthScreen(authRepository, googleSignInRepository, entryChoice == "create-account", onBack = { guestMode = returnToGuest; returnToGuest = false; entryChoice = null }, onAccountCreated = { entryChoice = "sign-in" })
            user?.isEmailVerified != true -> VerificationScreen(authRepository, user!!) { authRefreshKey++ }
            profileRepository == null || catalogRepository == null || libraryRepository == null || premiumRepository == null ->
                ConfigurationScreen("The secure Vivid services could not be initialized.")
            !profileCheckComplete -> ConfigurationScreen("Restoring your secure Vivid profile session…")
            activeProfile == null -> ProfileChooserScreen(
                repository = profileRepository,
                onSelected = { activeProfile = it },
                onSignOut = {
                    profileRepository.clearSession(user!!.uid)
                    authRepository.signOut()
                    entryChoice = null
                    pendingGuestResume = null
                }
            )
            else -> NativeCinemaScreen(
                profile = activeProfile!!,
                catalog = catalogRepository,
                library = libraryRepository,
                premium = premiumRepository,
                downloads = downloadRepository,
                initialResume = pendingGuestResume,
                profileRepository = profileRepository,
                onSwitchProfile = { activeProfile = null },
                onProfileChanged = {
                    appScope.launch {
                        activeProfile = runCatching { profileRepository.fetchProfiles().firstOrNull { it.id == activeProfile?.id } }.getOrNull()
                    }
                },
                onSignOut = {
                    profileRepository.clearSession(user!!.uid)
                    activeProfile = null
                    authRepository.signOut()
                    entryChoice = null
                    pendingGuestResume = null
                }
            )
        }
            }
        }
    }
}

@Composable
private fun BrandHeader(subtitle: String) {
    Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
        Text("VIVID", color = VividAccent, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 5.sp)
        Text("CINEMA", color = Color.White, fontSize = 36.sp, fontWeight = FontWeight.Black, letterSpacing = 1.sp)
        Text(subtitle, color = VividMuted, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
private fun AuthScreen(repository: FirebaseAuthRepository, googleSignInRepository: GoogleSignInRepository?, createAccountFirst: Boolean = false, onBack: () -> Unit = {}, onAccountCreated: () -> Unit = {}) {
    var mode by remember(createAccountFirst) { mutableStateOf(if (createAccountFirst) AuthMode.CREATE_ACCOUNT else AuthMode.SIGN_IN) }
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var success by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 26.dp, vertical = 34.dp),
        verticalArrangement = Arrangement.Center
    ) {
        TextButton(onClick = onBack) { Text("‹ Back") }
        BrandHeader(
            when (mode) {
                AuthMode.SIGN_IN -> "Your stories. Your screen. Your Vivid."
                AuthMode.CREATE_ACCOUNT -> "Create your Vivid account."
                AuthMode.RESET_PASSWORD -> "We'll help you get back in."
            }
        )
        Spacer(Modifier.height(32.dp))
        Surface(color = VividSurface, shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(22.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(
                    when (mode) {
                        AuthMode.SIGN_IN -> "Welcome back"
                        AuthMode.CREATE_ACCOUNT -> "Join Vivid"
                        AuthMode.RESET_PASSWORD -> "Reset password"
                    },
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold
                )
                if (mode == AuthMode.CREATE_ACCOUNT) {
                    OutlinedTextField(value = name, onValueChange = { name = it }, modifier = Modifier.fillMaxWidth(), label = { Text("Name") }, singleLine = true)
                }
                OutlinedTextField(
                    value = email, onValueChange = { email = it }, modifier = Modifier.fillMaxWidth(),
                    label = { Text("Email address") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email)
                )
                if (mode != AuthMode.RESET_PASSWORD) {
                    OutlinedTextField(
                        value = password, onValueChange = { password = it }, modifier = Modifier.fillMaxWidth(),
                        label = { Text("Password") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password)
                    )
                }
                if (message != null) {
                    Text(message!!, color = if (success) Color(0xFF8BE0B0) else Color(0xFFFF9B9B), style = MaterialTheme.typography.bodySmall)
                }
                Button(
                    onClick = {
                        if (busy) return@Button
                        busy = true
                        message = null
                        success = false
                        scope.launch {
                            try {
                                when (mode) {
                                    AuthMode.SIGN_IN -> repository.signIn(email, password)
                                    AuthMode.CREATE_ACCOUNT -> {
                                        require(name.isNotBlank()) { "Enter your name to create an account." }
                                        require(password.length >= 6) { "Use a password with at least 6 characters." }
                                        repository.createAccount(name, email, password)
                                        onAccountCreated()
                                        success = true
                                        message = "Account created. Check your inbox and verify your email before signing in."
                                        mode = AuthMode.SIGN_IN
                                        password = ""
                                    }
                                    AuthMode.RESET_PASSWORD -> {
                                        repository.sendPasswordReset(email)
                                        success = true
                                        message = "If an account exists for that address, Firebase will send password-reset instructions."
                                    }
                                }
                            } catch (error: Exception) {
                                message = when (error) {
                                    is EmailVerificationRequiredException -> error.message
                                    else -> friendlyAuthError(error)
                                }
                            } finally {
                                busy = false
                            }
                        }
                    },
                    enabled = !busy && email.isNotBlank() && (mode == AuthMode.RESET_PASSWORD || password.isNotBlank()),
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = VividAccent, contentColor = Color(0xFF080A0E))
                ) {
                    Text(
                        if (busy) "Please wait…" else when (mode) {
                            AuthMode.SIGN_IN -> "Sign in"
                            AuthMode.CREATE_ACCOUNT -> "Create account"
                            AuthMode.RESET_PASSWORD -> "Send reset email"
                        },
                        fontWeight = FontWeight.Bold
                    )
                }
                if (mode == AuthMode.SIGN_IN) {
                    Button(
                        enabled = !busy && googleSignInRepository != null,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = {
                            busy = true
                            message = null
                            scope.launch {
                                try {
                                    googleSignInRepository?.signIn()
                                } catch (error: Exception) {
                                    message = friendlyAuthError(error)
                                } finally {
                                    busy = false
                                }
                            }
                        }
                    ) { Text("Continue with Google") }
                    if (googleSignInRepository == null) {
                        Text("Google sign-in will be enabled when the Android OAuth web client ID is configured.", color = VividMuted, style = MaterialTheme.typography.bodySmall)
                    }
                    TextButton(onClick = { mode = AuthMode.RESET_PASSWORD; message = null }) { Text("Forgot password?") }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("New to Vivid?", color = VividMuted)
                        Spacer(Modifier.width(4.dp))
                        TextButton(onClick = { mode = AuthMode.CREATE_ACCOUNT; message = null }) { Text("Create an account") }
                    }
                } else {
                    TextButton(onClick = { mode = AuthMode.SIGN_IN; message = null }) { Text("Back to sign in") }
                }
            }
        }
        Spacer(Modifier.height(22.dp))
        Text(
            "Secure sign-in powered by Firebase. Your Vivid profile and viewing data stay tied to your existing account.",
            color = VividMuted, style = MaterialTheme.typography.bodySmall
        )
    }
}

@Composable
private fun VerificationScreen(repository: FirebaseAuthRepository, user: FirebaseUser, onVerified: () -> Unit) {
    var message by remember { mutableStateOf("Verify your email address before continuing.") }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().padding(28.dp), verticalArrangement = Arrangement.Center) {
        BrandHeader("One quick security step.")
        Spacer(Modifier.height(28.dp))
        Text("Check your inbox", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(10.dp))
        Text("Vivid requires a verified email address before account access. Verify ${user.email ?: "your email"} and then sign in again.", color = VividMuted)
        Spacer(Modifier.height(20.dp))
        Text(message, color = VividAccent)
        Spacer(Modifier.height(12.dp))
        Button(onClick = {
            scope.launch {
                try {
                    repository.sendVerificationEmail(user)
                    message = "A new Vivid verification email has been sent."
                } catch (error: Exception) {
                    message = friendlyAuthError(error)
                }
            }
        }) { Text("Resend Vivid verification email") }
        TextButton(onClick = {
            scope.launch {
                try {
                    val refreshed = repository.refreshCurrentUser()
                    if (refreshed?.isEmailVerified == true) onVerified()
                    else message = "Vivid hasn't received the verification yet. Open the email link, then check again."
                } catch (error: Exception) { message = friendlyAuthError(error) }
            }
        }) { Text("I've verified my email") }
        TextButton(onClick = { repository.signOut() }) { Text("Sign out") }
    }
}

@Composable
private fun ProfileSecurityGate(repository: FirebaseAuthRepository, user: FirebaseUser) {
    Column(Modifier.fillMaxSize().padding(28.dp), verticalArrangement = Arrangement.Center) {
        BrandHeader("Your account is ready.")
        Spacer(Modifier.height(28.dp))
        Text("Welcome, ${user.displayName?.takeIf { it.isNotBlank() } ?: user.email.orEmpty()}", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        Text(
            "Your account is signed in and verified. Vivid is preparing the secure profile-selection step. Your catalogue and personal library will stay locked until the server confirms an active profile session.",
            color = VividMuted, style = MaterialTheme.typography.bodyLarge
        )
        Spacer(Modifier.height(24.dp))
        TextButton(onClick = { repository.signOut() }) { Text("Sign out") }
    }
}

@Composable
private fun ConfigurationScreen(message: String) {
    Column(Modifier.fillMaxSize().padding(28.dp), verticalArrangement = Arrangement.Center) {
        BrandHeader("A native experience, built properly.")
        Spacer(Modifier.height(24.dp))
        Text("Firebase setup required", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(10.dp))
        Text(message, color = VividMuted)
        Spacer(Modifier.height(14.dp))
        Text(
            "No demo account or fake sign-in is enabled. Once the Android app is registered in the existing Firebase project, the native authentication flow will activate.",
            color = VividMuted, style = MaterialTheme.typography.bodySmall
        )
    }
}

private fun friendlyAuthError(error: Exception): String {
    val code = error.message.orEmpty()
    return when {
        code.contains("network", ignoreCase = true) -> "Connection problem. Check your internet and try again."
        code.contains("invalid-credential", ignoreCase = true) -> "Email or password is incorrect."
        code.contains("too-many-requests", ignoreCase = true) -> "Too many attempts. Please wait and try again."
        code.contains("email-already-in-use", ignoreCase = true) -> "An account already exists for this email."
        code.contains("weak-password", ignoreCase = true) -> "Choose a stronger password."
        code.contains("invalid-email", ignoreCase = true) -> "Enter a valid email address."
        else -> error.message?.takeIf { it.isNotBlank() } ?: "Authentication could not be completed. Please try again."
    }
}


@Composable
internal fun WelcomeScreen(
    catalog: NativeCatalogRepository?,
    onSignIn: () -> Unit,
    onCreateAccount: () -> Unit,
    onGuest: () -> Unit
) {
    var titles by remember { mutableStateOf<List<com.vividcinema.app.data.catalog.CinemaTitle>>(emptyList()) }
    LaunchedEffect(catalog) {
        if (catalog != null) {
            val artwork = coroutineScope {
                val filmsAndSeries = async { runCatching { catalog.trending().titles }.getOrDefault(emptyList()) }
                val anime = async { runCatching { catalog.anime().titles }.getOrDefault(emptyList()) }
                filmsAndSeries.await().take(12) + anime.await().take(12)
            }
            titles = artwork.distinctBy { it.mediaType + ":" + it.id }.take(24)
        }
    }

    // The artwork wall uses real catalogue poster URLs and the established Vivid
    // palette. Rotation is intentionally subtle; reduced-motion users get a static wall.
    val posterRows = remember(titles) {
        if (titles.isEmpty()) emptyList()
        else List(3) { row -> titles.filterIndexed { index, _ -> index % 3 == row }.ifEmpty { titles }.take(8) }
    }
    val context = LocalContext.current
    val reduceMotion = remember(context) {
        runCatching {
            android.provider.Settings.Global.getFloat(
                context.contentResolver,
                android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
                1f
            ) == 0f
        }.getOrDefault(false)
    }

    Box(Modifier.fillMaxSize().background(VividBackground)) {
        if (posterRows.isNotEmpty()) {
            Column(
                modifier = Modifier.fillMaxSize().padding(vertical = 18.dp),
                verticalArrangement = Arrangement.spacedBy((-22).dp)
            ) {
                posterRows.forEachIndexed { row, posters ->
                    LazyRow(
                        modifier = Modifier.weight(1f)
                            .then(if (reduceMotion) Modifier else Modifier.graphicsLayer {
                                rotationZ = if (row == 1) 5.5f else -5.5f
                                scaleX = 1.16f
                                scaleY = 1.12f
                                translationX = if (row == 1) 22.dp.toPx() else (-22).dp.toPx()
                            }),
                        horizontalArrangement = Arrangement.spacedBy(9.dp),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp)
                    ) {
                        items(posters, key = { it.mediaType + ":" + it.id }) { title ->
                            AsyncImage(
                                model = title.posterUrl.ifBlank { title.backdropUrl },
                                contentDescription = null,
                                modifier = Modifier.width(104.dp).fillMaxSize()
                                    .clip(RoundedCornerShape(13.dp)),
                                contentScale = androidx.compose.ui.layout.ContentScale.Crop
                            )
                        }
                    }
                }
            }
        } else {
            // Keep the first-launch experience composed and branded while artwork loads.
            Box(Modifier.fillMaxSize().background(
                Brush.linearGradient(listOf(Color(0xFF171D27), VividBackground, Color(0xFF10151C)))
            ))
        }

        // Layered scrims make poster imagery the full-screen canvas without sacrificing
        // contrast or touch-target readability on OLED and low-brightness displays.
        Box(Modifier.fillMaxSize().background(
            Brush.verticalGradient(
                0f to Color(0xCC030509),
                0.34f to Color(0x5510141B),
                0.62f to Color(0xB8030509),
                1f to Color(0xF5030509)
            )
        ))
        Box(Modifier.fillMaxSize().background(
            Brush.horizontalGradient(listOf(Color(0x66030509), Color.Transparent, Color(0x66030509)))
        ))

        Column(
            modifier = Modifier.fillMaxSize()
                .verticalScroll(rememberScrollState())
                .windowInsetsPadding(WindowInsets.safeContent)
                .padding(horizontal = 22.dp, vertical = 26.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Column(
                modifier = Modifier.widthIn(max = 520.dp).fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    "V I V I D",
                    color = VividAccent,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Black,
                    letterSpacing = 6.sp
                )
                Text(
                    "CINEMA",
                    color = Color.White,
                    fontSize = 42.sp,
                    lineHeight = 46.sp,
                    fontWeight = FontWeight.Black,
                    letterSpacing = 1.5.sp
                )
                Text(
                    "Stories worth staying in for.",
                    color = Color.White,
                    fontSize = 23.sp,
                    lineHeight = 29.sp,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    "MOVIES  ·  SERIES  ·  ANIME",
                    color = Color(0xFFF4F2ED),
                    style = MaterialTheme.typography.labelMedium,
                    letterSpacing = 2.sp
                )
                Spacer(Modifier.height(12.dp))
                Surface(
                    color = Color(0xF20B0E13),
                    contentColor = Color.White,
                    shape = RoundedCornerShape(28.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        Modifier.padding(horizontal = 22.dp, vertical = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text(
                            "Your next favourite is waiting.",
                            color = Color.White,
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            "Join Vivid or step inside as a guest. Browse first — no account needed.",
                            color = VividMuted,
                            style = MaterialTheme.typography.bodyMedium
                        )
                        Button(
                            onClick = onCreateAccount,
                            modifier = Modifier.fillMaxWidth().height(54.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = VividAccent,
                                contentColor = Color(0xFF080A0E)
                            ),
                            shape = RoundedCornerShape(16.dp)
                        ) { Text("Create your free account", fontWeight = FontWeight.Bold) }
                        Button(
                            onClick = onSignIn,
                            modifier = Modifier.fillMaxWidth().height(52.dp),
                            shape = RoundedCornerShape(16.dp)
                        ) { Text("Sign in") }
                        TextButton(onClick = onGuest, modifier = Modifier.fillMaxWidth().height(48.dp)) {
                            Text("Continue as Guest", color = Color.White, fontWeight = FontWeight.SemiBold)
                        }
                        Text(
                            "Vivid is free to explore. Anime Premium is optional.",
                            color = VividMuted,
                            style = MaterialTheme.typography.labelSmall
                        )
                    }
                }
            }
        }
    }
}
