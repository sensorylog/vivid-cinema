package com.vividcinema.app.ui

import android.app.Application
import android.content.Context
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.vividcinema.app.data.auth.VividAuthRepository
import com.vividcinema.app.data.catalog.TmdbRepository
import com.vividcinema.app.data.library.LibraryStore
import com.vividcinema.app.data.library.CloudLibraryRepository
import com.vividcinema.app.data.news.NewsRepository
import com.vividcinema.app.data.profile.ProfileRepository
import com.vividcinema.app.data.watchrooms.WatchRoomsRepository
import com.vividcinema.app.data.watchrooms.WatchRoomVoiceSession
import com.vividcinema.app.data.watchrooms.WatchRoomSummary
import com.vividcinema.app.data.watchrooms.WatchRoomLobby
import com.vividcinema.app.data.watchrooms.WatchRoomPlaybackSnapshot
import com.vividcinema.app.domain.model.VividProfile
import com.vividcinema.app.domain.model.NewsStory
import com.vividcinema.app.domain.model.MediaDetails
import com.vividcinema.app.domain.model.MediaTitle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext

data class VividUiState(
    val loading: Boolean = false, val error: String? = null,
    val trending: List<MediaTitle> = emptyList(), val movies: List<MediaTitle> = emptyList(),
    val series: List<MediaTitle> = emptyList(), val results: List<MediaTitle> = emptyList(),
    val saved: List<MediaTitle> = emptyList(), val selected: MediaTitle? = null,
    val recommendations: List<MediaTitle> = emptyList(), val details: MediaDetails? = null, val news: List<NewsStory> = emptyList(), val profiles: List<VividProfile> = emptyList(), val accountEmail: String? = null,
    val busy: Boolean = false, val message: String? = null, val activeProfileId: String = "default",
    val watchRooms: List<WatchRoomSummary> = emptyList(), val watchRoomLobby: WatchRoomLobby? = null,
    val watchRoomSearchResults: List<MediaTitle> = emptyList(), val watchRoomPlayback: WatchRoomPlaybackSnapshot? = null,
    val watchRoomInviteCode: String? = null, val watchRoomBusy: Boolean = false,
    val watchRoomError: String? = null, val watchRoomMessage: String? = null,
    val watchRoomVoiceConnected: Boolean = false, val watchRoomVoiceMuted: Boolean = false,
    val watchRoomVoiceStatus: String? = null
)

class VividViewModel(app: Application) : AndroidViewModel(app) {
    private val catalog = TmdbRepository()
    private val library = LibraryStore(app)
    private val newsRepository = NewsRepository()
    private val auth = VividAuthRepository(app)
    private val profilesRepository = ProfileRepository(auth.firebaseAuth)
    private val cloudLibrary = CloudLibraryRepository(auth.firebaseAuth)
    private val watchRoomsRepository = WatchRoomsRepository(auth.firebaseAuth)
    private val watchRoomVoiceSession = WatchRoomVoiceSession(app)
    private val libraryOwner: String get() = auth.currentUser?.uid ?: "guest"
    private var cachedAppCheckToken: String? = null
    private var cachedAppCheckExpiry: Long = 0L

    fun cacheAppCheckToken(token: String, expiresAt: Long) {
        if (token.isNotBlank() && expiresAt > System.currentTimeMillis()) {
            cachedAppCheckToken = token
            cachedAppCheckExpiry = expiresAt
        }
    }
    fun cachedAppCheckToken(): Pair<String, Long>? {
        val token = cachedAppCheckToken
        return if (!token.isNullOrBlank() && cachedAppCheckExpiry > System.currentTimeMillis() + 30_000) {
            token to cachedAppCheckExpiry
        } else {
            clearCachedAppCheckToken()
            null
        }
    }
    fun clearCachedAppCheckToken() {
        cachedAppCheckToken = null
        cachedAppCheckExpiry = 0L
    }

    // Signed-in profile context is untrusted until the server validates its session.
    private val initialProfileId = if (auth.currentUser == null) library.activeProfileId("guest") else "default"
    private val mutable = MutableStateFlow(VividUiState(
        saved = library.all(libraryOwner, initialProfileId),
        accountEmail = auth.currentUser?.email,
        activeProfileId = initialProfileId
    ))
    val state: StateFlow<VividUiState> = mutable

    fun loadHome() = load {
        val data = withContext(Dispatchers.IO) {
            coroutineScope {
                val trending = async { catalog.trending() }
                val movies = async { catalog.popularMovies() }
                val series = async { catalog.popularTv() }
                listOf(trending, movies, series).awaitAll()
            }
        }
        mutable.value = mutable.value.copy(loading = false, trending = data[0], movies = data[1], series = data[2], saved = library.all(libraryOwner, mutable.value.activeProfileId), error = null)
    }
    fun loadProfiles() = load {
        val profiles = withContext(Dispatchers.IO) { profilesRepository.list() }
        val claimedProfileId = withContext(Dispatchers.IO) {
            auth.currentUser?.getIdToken(false)?.await()?.claims?.get("profileId") as? String
        }
        val activeSessionValid = claimedProfileId != null &&
            profiles.any { it.id == claimedProfileId && !it.isKids } &&
            withContext(Dispatchers.IO) { profilesRepository.validateProfileSession(claimedProfileId) }
        // A cached local profile ID is never treated as proof of an active server session.
        // If the session expired, the user must explicitly select/unlock the profile again.
        val activeId = claimedProfileId.takeIf { activeSessionValid } ?: "default"
        library.setActiveProfileId(activeId, libraryOwner)
        val savedItems = if (activeSessionValid) syncCloudLibrary(activeId) else library.all(libraryOwner, activeId)
        mutable.value = mutable.value.copy(loading = false, profiles = profiles, activeProfileId = activeId, saved = savedItems, error = null)
    }
    fun createProfile(name: String) = load {
        val profiles = withContext(Dispatchers.IO) { profilesRepository.create(name) }
        mutable.value = mutable.value.copy(loading = false, profiles = profiles, message = "Profile created", error = null)
    }

    fun updateProfile(profileId: String, name: String, avatarId: String) {
        viewModelScope.launch {
            mutable.value = mutable.value.copy(busy = true, error = null, message = null)
            try {
                val profiles = withContext(Dispatchers.IO) { profilesRepository.update(profileId, name, avatarId) }
                mutable.value = mutable.value.copy(busy = false, profiles = profiles, message = "Profile updated.", error = null)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(busy = false, error = e.message ?: "Vivid could not update this profile.")
            }
        }
    }

    fun deleteProfile(profileId: String) {
        if (profileId == mutable.value.activeProfileId) {
            mutable.value = mutable.value.copy(error = "Switch to another profile before deleting this one.")
            return
        }
        viewModelScope.launch {
            mutable.value = mutable.value.copy(busy = true, error = null, message = null)
            try {
                val profiles = withContext(Dispatchers.IO) { profilesRepository.delete(profileId) }
                mutable.value = mutable.value.copy(busy = false, profiles = profiles, message = "Profile deleted.", error = null)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(busy = false, error = e.message ?: "Vivid could not delete this profile.")
            }
        }
    }

    fun setProfilePin(profileId: String, newPin: String, currentPin: String) {
        viewModelScope.launch {
            mutable.value = mutable.value.copy(busy = true, error = null, message = null)
            try {
                withContext(Dispatchers.IO) {
                    profilesRepository.setPin(profileId, newPin, currentPin, profileId == mutable.value.activeProfileId)
                }
                val profiles = withContext(Dispatchers.IO) { profilesRepository.list() }
                mutable.value = mutable.value.copy(busy = false, profiles = profiles, message = "Profile PIN saved.", error = null)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(busy = false, error = e.message ?: "Vivid could not save this profile PIN.")
            }
        }
    }

    fun resetProfilePin(profileId: String) {
        val accountUid = auth.currentUser?.uid
        if (accountUid.isNullOrBlank()) {
            mutable.value = mutable.value.copy(error = "Sign in again before resetting a profile PIN.")
            return
        }
        viewModelScope.launch {
            mutable.value = mutable.value.copy(busy = true, error = null, message = null)
            try {
                withContext(Dispatchers.IO) { profilesRepository.resetPin(profileId) }
                val customToken = withContext(Dispatchers.IO) { profilesRepository.selectProfile(profileId) }
                val credential = auth.firebaseAuth.signInWithCustomToken(customToken).await()
                if (credential.user?.uid != accountUid) {
                    throw IllegalStateException("The reset profile session did not match this Vivid account.")
                }
                val profiles = withContext(Dispatchers.IO) { profilesRepository.list() }
                library.setActiveProfileId(profileId, libraryOwner)
                val savedItems = syncCloudLibrary(profileId)
                mutable.value = mutable.value.copy(
                    busy = false,
                    profiles = profiles,
                    activeProfileId = profileId,
                    saved = savedItems,
                    accountEmail = auth.currentUser?.email,
                    message = "PIN reset. You can set a new PIN in profile settings.",
                    error = null
                )
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(
                    busy = false,
                    error = e.message ?: "Vivid could not reset this profile PIN. Sign out and sign in again, then retry."
                )
            }
        }
    }

    fun removeProfilePin(profileId: String, currentPin: String) {
        viewModelScope.launch {
            mutable.value = mutable.value.copy(busy = true, error = null, message = null)
            try {
                withContext(Dispatchers.IO) { profilesRepository.removePin(profileId, currentPin) }
                val profiles = withContext(Dispatchers.IO) { profilesRepository.list() }
                mutable.value = mutable.value.copy(busy = false, profiles = profiles, message = "Profile PIN removed.", error = null)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(busy = false, error = e.message ?: "Vivid could not remove this profile PIN.")
            }
        }
    }
    fun loadNews() = load {
        val stories = withContext(Dispatchers.IO) { newsRepository.latest() }
        mutable.value = mutable.value.copy(loading = false, news = stories, error = null)
    }
    fun loadWatchRooms(appCheckToken: String) {
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null, watchRoomMessage = null)
            try {
                val rooms = withContext(Dispatchers.IO) { watchRoomsRepository.dashboard(appCheckToken) }
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRooms = rooms, watchRoomError = null)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "Watch Rooms could not be loaded.")
            }
        }
    }
    fun createWatchRoom(name: String, filmTitle: String, appCheckToken: String) {
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null, watchRoomInviteCode = null)
            try {
                val created = withContext(Dispatchers.IO) { watchRoomsRepository.createRoom(name, filmTitle, appCheckToken) }
                val rooms = withContext(Dispatchers.IO) { watchRoomsRepository.dashboard(appCheckToken) }
                val lobby = withContext(Dispatchers.IO) { watchRoomsRepository.lobby(created.roomId, appCheckToken) }
                val playback = fetchWatchRoomPlaybackSnapshot(created.roomId, appCheckToken)
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRooms = rooms, watchRoomLobby = lobby, watchRoomPlayback = playback, watchRoomInviteCode = created.inviteCode, watchRoomMessage = "Your Watch Room is ready.")
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "The Watch Room could not be created.")
            }
        }
    }
    fun joinWatchRoom(inviteCode: String, appCheckToken: String) {
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null)
            try {
                val roomId = withContext(Dispatchers.IO) { watchRoomsRepository.redeemInvitation(inviteCode, appCheckToken) }
                val lobby = withContext(Dispatchers.IO) { watchRoomsRepository.lobby(roomId, appCheckToken) }
                val playback = fetchWatchRoomPlaybackSnapshot(roomId, appCheckToken)
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomLobby = lobby, watchRoomPlayback = playback, watchRoomError = null, watchRoomMessage = "Joined " + lobby.name)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "That invitation could not be used.")
            }
        }
    }
    fun openWatchRoom(roomId: String, appCheckToken: String) {
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null)
            try {
                val lobby = withContext(Dispatchers.IO) { watchRoomsRepository.lobby(roomId, appCheckToken) }
                val playback = withContext(Dispatchers.IO) { watchRoomsRepository.playbackSnapshot(roomId, appCheckToken) }
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomLobby = lobby, watchRoomPlayback = playback, watchRoomError = null)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "This Watch Room could not be opened.")
            }
        }
    }
    fun searchWatchRoomTitles(query: String) {
        if (query.isBlank()) {
            mutable.value = mutable.value.copy(watchRoomSearchResults = emptyList(), watchRoomError = null)
            return
        }
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null)
            try {
                val results = withContext(Dispatchers.IO) { catalog.search(query).take(12) }
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomSearchResults = results)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "Vivid could not search for that title.")
            }
        }
    }

    fun addWatchRoomQueueItem(item: MediaTitle, appCheckToken: String) {
        val roomId = mutable.value.watchRoomLobby?.roomId ?: return
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null)
            try {
                withContext(Dispatchers.IO) {
                    watchRoomsRepository.addQueueItem(
                        roomId = roomId,
                        title = item.title,
                        contentId = item.id.toString(),
                        mediaType = item.mediaType,
                        posterPath = item.posterPath.orEmpty(),
                        releaseDate = item.releaseDate,
                        appCheckToken = appCheckToken
                    )
                }
                val lobby = withContext(Dispatchers.IO) { watchRoomsRepository.lobby(roomId, appCheckToken) }
                mutable.value = mutable.value.copy(
                    watchRoomBusy = false,
                    watchRoomLobby = lobby,
                    watchRoomSearchResults = emptyList(),
                    watchRoomMessage = "Added " + item.title + " to the screening queue."
                )
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "That title could not be added to the queue.")
            }
        }
    }

    fun startWatchRoomScreening(itemId: String, appCheckToken: String) {
        val roomId = mutable.value.watchRoomLobby?.roomId ?: return
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null)
            try {
                withContext(Dispatchers.IO) {
                    watchRoomsRepository.startScreening(roomId, itemId, 1, 1, appCheckToken)
                }
                val lobby = withContext(Dispatchers.IO) { watchRoomsRepository.lobby(roomId, appCheckToken) }
                val playback = withContext(Dispatchers.IO) { watchRoomsRepository.playbackSnapshot(roomId, appCheckToken) }
                mutable.value = mutable.value.copy(
                    watchRoomBusy = false,
                    watchRoomLobby = lobby,
                    watchRoomPlayback = playback,
                    watchRoomMessage = "Screening started: " + (lobby.activeScreening?.title ?: "Vivid title")
                )
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "The screening could not be started.")
            }
        }
    }

    private suspend fun fetchWatchRoomPlaybackSnapshot(roomId: String, appCheckToken: String): WatchRoomPlaybackSnapshot {
        val startedAt = System.currentTimeMillis()
        val snapshot = withContext(Dispatchers.IO) { watchRoomsRepository.playbackSnapshot(roomId, appCheckToken) }
        val finishedAt = System.currentTimeMillis()
        val midpoint = (startedAt + finishedAt) / 2
        return snapshot.copy(clockOffsetMs = snapshot.serverTime - midpoint)
    }

    fun selectWatchRoomPlayer(playerId: String, providerId: String, appCheckToken: String) {
        val roomId = mutable.value.watchRoomLobby?.roomId ?: return
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null, watchRoomMessage = null)
            try {
                withContext(Dispatchers.IO) {
                    watchRoomsRepository.setPlayerSelection(roomId, playerId, providerId, appCheckToken)
                }
                val lobby = withContext(Dispatchers.IO) { watchRoomsRepository.lobby(roomId, appCheckToken) }
                mutable.value = mutable.value.copy(
                    watchRoomBusy = false,
                    watchRoomLobby = lobby,
                    watchRoomMessage = "Shared player changed to " + playerId.uppercase() + " · " + providerId + ".",
                    watchRoomError = null
                )
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(
                    watchRoomBusy = false,
                    watchRoomError = e.message ?: "The shared player could not be changed."
                )
            }
        }
    }

    fun publishWatchRoomPlayback(
        eventType: String,
        status: String,
        position: Double,
        duration: Double,
        appCheckToken: String
    ) {
        val lobby = mutable.value.watchRoomLobby ?: return
        val screening = lobby.activeScreening ?: return
        val currentRevision = mutable.value.watchRoomPlayback?.playback?.revision ?: 0L
        viewModelScope.launch {
            try {
                var result = withContext(Dispatchers.IO) {
                    watchRoomsRepository.publishPlayback(
                        lobby.roomId, screening, lobby.selectedProviderId, eventType, status,
                        position, duration, currentRevision, appCheckToken
                    )
                }
                if (!result.accepted && result.reason == "stale-revision") {
                    val fresh = fetchWatchRoomPlaybackSnapshot(lobby.roomId, appCheckToken)
                    result = withContext(Dispatchers.IO) {
                        watchRoomsRepository.publishPlayback(
                            lobby.roomId, screening, lobby.selectedProviderId, eventType, status,
                            position, duration, fresh.playback?.revision ?: 0L, appCheckToken
                        )
                    }
                }
                val latest = fetchWatchRoomPlaybackSnapshot(lobby.roomId, appCheckToken)
                mutable.value = mutable.value.copy(watchRoomPlayback = latest)
                if (!result.accepted && result.reason !in setOf("rate-limited", "stale-revision")) {
                    mutable.value = mutable.value.copy(watchRoomError = "Vivid rejected this playback update. Refresh the screening and try again.")
                }
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomError = e.message ?: "The shared playback state could not be updated.")
            }
        }
    }

    fun refreshWatchRoomPlayback(appCheckToken: String) {
        val roomId = mutable.value.watchRoomLobby?.roomId ?: return
        viewModelScope.launch {
            try {
                val playback = withContext(Dispatchers.IO) { watchRoomsRepository.playbackSnapshot(roomId, appCheckToken) }
                mutable.value = mutable.value.copy(watchRoomPlayback = playback)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomError = e.message ?: "The room playback state could not be refreshed.")
            }
        }
    }

    fun refreshWatchRoom(appCheckToken: String) {
        val roomId = mutable.value.watchRoomLobby?.roomId ?: return
        openWatchRoom(roomId, appCheckToken)
    }
    fun sendWatchRoomMessage(message: String, appCheckToken: String) {
        val roomId = mutable.value.watchRoomLobby?.roomId ?: return
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null)
            try {
                withContext(Dispatchers.IO) { watchRoomsRepository.sendMessage(roomId, message, appCheckToken) }
                val lobby = withContext(Dispatchers.IO) { watchRoomsRepository.lobby(roomId, appCheckToken) }
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomLobby = lobby, watchRoomError = null)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "Your message could not be sent.")
            }
        }
    }
    fun createWatchRoomInvite(appCheckToken: String) {
        val roomId = mutable.value.watchRoomLobby?.roomId ?: return
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null)
            try {
                val invite = withContext(Dispatchers.IO) { watchRoomsRepository.createInvitation(roomId, appCheckToken) }
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomInviteCode = invite, watchRoomMessage = "Invitation created.")
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "An invitation could not be created.")
            }
        }
    }
    fun leaveWatchRoom(appCheckToken: String) {
        val roomId = mutable.value.watchRoomLobby?.roomId ?: return
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomBusy = true, watchRoomError = null)
            try {
                watchRoomVoiceSession.leave()
                withContext(Dispatchers.IO) { watchRoomsRepository.leaveRoom(roomId, appCheckToken) }
                val rooms = withContext(Dispatchers.IO) { watchRoomsRepository.dashboard(appCheckToken) }
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRooms = rooms, watchRoomLobby = null, watchRoomPlayback = null, watchRoomInviteCode = null, watchRoomMessage = "You left the room.", watchRoomVoiceConnected = false, watchRoomVoiceMuted = false, watchRoomVoiceStatus = null)
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomBusy = false, watchRoomError = e.message ?: "You could not leave this room.")
            }
        }
    }
    fun setWatchRoomVoiceStatus(message: String) {
        mutable.value = mutable.value.copy(watchRoomVoiceStatus = message)
    }

    fun joinWatchRoomVoice(appCheckToken: String) {
        val roomId = mutable.value.watchRoomLobby?.roomId ?: return
        if (mutable.value.watchRoomVoiceConnected) return
        viewModelScope.launch {
            mutable.value = mutable.value.copy(watchRoomVoiceStatus = "Connecting to room voice…")
            try {
                val credentials = withContext(Dispatchers.IO) {
                    watchRoomsRepository.voiceCredentials(roomId, appCheckToken)
                }
                watchRoomVoiceSession.join(credentials.url, credentials.token)
                mutable.value = mutable.value.copy(
                    watchRoomVoiceConnected = true,
                    watchRoomVoiceMuted = false,
                    watchRoomVoiceStatus = "Voice connected. Movie playback is independent."
                )
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(
                    watchRoomVoiceConnected = false,
                    watchRoomVoiceMuted = false,
                    watchRoomVoiceStatus = e.message ?: "Voice calling is unavailable right now."
                )
            }
        }
    }

    fun setWatchRoomVoiceMuted(muted: Boolean) {
        if (!mutable.value.watchRoomVoiceConnected) return
        viewModelScope.launch {
            try {
                watchRoomVoiceSession.setMuted(muted)
                mutable.value = mutable.value.copy(
                    watchRoomVoiceMuted = muted,
                    watchRoomVoiceStatus = if (muted) "Your microphone is muted." else "Your microphone is on."
                )
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(watchRoomVoiceStatus = e.message ?: "Microphone setting could not be changed.")
            }
        }
    }

    fun leaveWatchRoomVoice() {
        viewModelScope.launch {
            runCatching { watchRoomVoiceSession.leave() }
            mutable.value = mutable.value.copy(
                watchRoomVoiceConnected = false,
                watchRoomVoiceMuted = false,
                watchRoomVoiceStatus = "You left the voice call."
            )
        }
    }

    fun closeWatchRoomView() {
        mutable.value = mutable.value.copy(watchRoomLobby = null, watchRoomInviteCode = null, watchRoomError = null, watchRoomMessage = null, watchRoomSearchResults = emptyList(), watchRoomPlayback = null)
    }
    fun clearWatchRoomMessages() {
        mutable.value = mutable.value.copy(watchRoomError = null, watchRoomMessage = null, watchRoomInviteCode = null)
    }
    fun loadForYou() = load {
        val picks = withContext(Dispatchers.IO) { catalog.forYou(library.all(libraryOwner, mutable.value.activeProfileId)) }
        mutable.value = mutable.value.copy(loading = false, results = picks, error = null)
    }
    fun loadCategory(category: String) = load {
        val items = withContext(Dispatchers.IO) {
            when (category) {
                "Movies" -> catalog.popularMovies()
                "TV Series" -> catalog.popularTv()
                "Anime" -> catalog.anime()
                "Top Rated" -> catalog.topRated()
                else -> catalog.trending()
            }
        }
        mutable.value = mutable.value.copy(loading = false, results = items, error = null)
    }
    fun search(query: String) {
        if (query.isBlank()) { mutable.value = mutable.value.copy(results = emptyList(), error = null); return }
        load { val items = withContext(Dispatchers.IO) { catalog.search(query) }; mutable.value = mutable.value.copy(loading = false, results = items, error = null) }
    }
    fun select(item: MediaTitle) {
        mutable.value = mutable.value.copy(selected = item, recommendations = emptyList(), details = null, error = null)
        viewModelScope.launch {
            val pair = withContext(Dispatchers.IO) {
                coroutineScope {
                    val recommendations = async { runCatching { catalog.similar(item) }.getOrDefault(emptyList()) }
                    val details = async { runCatching { catalog.details(item) }.getOrNull() }
                    recommendations.await() to details.await()
                }
            }
            if (mutable.value.selected?.id == item.id && mutable.value.selected?.mediaType == item.mediaType) {
                mutable.value = mutable.value.copy(recommendations = pair.first, details = pair.second)
            }
        }
    }
    fun clearSelection() { mutable.value = mutable.value.copy(selected = null, recommendations = emptyList(), details = null) }
    fun selectProfile(profileId: String, pin: String? = null) {
        val profile = mutable.value.profiles.firstOrNull { it.id == profileId } ?: return
        if (profile.isKids) {
            mutable.value = mutable.value.copy(message = "Kids profiles are not available while Kids Mode is paused.")
            return
        }
        viewModelScope.launch {
            val accountUid = auth.currentUser?.uid
            mutable.value = mutable.value.copy(busy = true, error = null, message = null)
            try {
                val customToken = withContext(Dispatchers.IO) { profilesRepository.selectProfile(profileId, pin) }
                val credential = auth.firebaseAuth.signInWithCustomToken(customToken).await()
                if (accountUid.isNullOrBlank() || credential.user?.uid != accountUid) {
                    throw IllegalStateException("The selected profile session did not match this Vivid account.")
                }
                library.setActiveProfileId(profileId, libraryOwner)
                val syncedLibrary = syncCloudLibrary(profileId)
                mutable.value = mutable.value.copy(
                    busy = false,
                    activeProfileId = profileId,
                    saved = syncedLibrary,
                    accountEmail = auth.currentUser?.email,
                    message = "Switched to " + profile.name,
                    error = null
                )
            } catch (e: Exception) {
                mutable.value = mutable.value.copy(busy = false, error = e.message ?: "Vivid could not switch profiles.")
            }
        }
    }
    fun toggleSaved(item: MediaTitle) {
        val profileId = mutable.value.activeProfileId
        val added = library.toggle(item, libraryOwner, profileId)
        mutable.value = mutable.value.copy(
            saved = library.all(libraryOwner, profileId),
            message = if (added) "Added to this profile's library" else "Removed from this profile's library",
            error = null
        )
        if (profileId != "default" && auth.currentUser != null) {
            viewModelScope.launch {
                try {
                    withContext(Dispatchers.IO) {
                        if (added) cloudLibrary.save(profileId, item) else cloudLibrary.remove(profileId, item)
                    }
                    mutable.value = mutable.value.copy(message = "Library synced to your Vivid account.")
                } catch (error: Exception) {
                    mutable.value = mutable.value.copy(error = error.message ?: "This change is saved on this device, but cloud sync failed.")
                }
            }
        }
    }

    private suspend fun syncCloudLibrary(profileId: String): List<MediaTitle> = withContext(Dispatchers.IO) {
        val localItems = library.all(libraryOwner, profileId)
        val cloudItems = cloudLibrary.load(profileId)
        if (cloudItems.isEmpty()) {
            // First sign-in migration: seed an empty cloud library from this profile's local saves.
            localItems.forEach { cloudLibrary.save(profileId, it) }
            localItems
        } else {
            // Once cloud data exists it is authoritative, so removals on another device stay removed.
            library.replace(cloudItems, libraryOwner, profileId)
            cloudItems
        }
    }
    fun signIn(email: String, password: String) = authAction { auth.signIn(email, password); "Signed in successfully" }
    fun signInWithGoogle(context: Context) = authAction { auth.signInWithGoogle(context); "Signed in with Google" }
    fun signUp(email: String, password: String) = authAction { auth.signUp(email, password); "Account created. Check your inbox and verify your email before signing in." }
    fun resendVerification(email: String, password: String) = authAction { auth.resendVerification(email, password) }
    fun resetPassword(email: String) = authAction { auth.resetPassword(email); "Password reset email sent" }
    fun signOut() {
        clearCachedAppCheckToken()
        viewModelScope.launch { runCatching { watchRoomVoiceSession.leave() } }
        auth.signOut()
        library.setActiveProfileId("default", "guest")
        mutable.value = mutable.value.copy(
            accountEmail = null, profiles = emptyList(), activeProfileId = "default",
            saved = library.all("guest", "default"), message = "Signed out",
            watchRooms = emptyList(), watchRoomLobby = null, watchRoomInviteCode = null,
            watchRoomBusy = false, watchRoomError = null, watchRoomMessage = null,
            watchRoomVoiceConnected = false, watchRoomVoiceMuted = false, watchRoomVoiceStatus = null
        )
    }
    override fun onCleared() {
        watchRoomVoiceSession.release()
        super.onCleared()
    }

    private fun authAction(action: suspend () -> String) {
        viewModelScope.launch {
            mutable.value = mutable.value.copy(busy = true, error = null, message = null)
            try { val result = action(); mutable.value = mutable.value.copy(busy = false, accountEmail = auth.currentUser?.email, message = result) }
            catch (e: Exception) { mutable.value = mutable.value.copy(busy = false, error = e.message ?: "Account request failed.") }
        }
    }
    private fun load(block: suspend () -> Unit) {
        viewModelScope.launch {
            mutable.value = mutable.value.copy(loading = true, error = null)
            try { block() } catch (e: Exception) { mutable.value = mutable.value.copy(loading = false, error = e.message ?: "Vivid could not load this section.") }
        }
    }
}
