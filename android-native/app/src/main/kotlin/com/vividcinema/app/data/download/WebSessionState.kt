package com.vividcinema.app.data.download

/** In-memory bridge session. Tokens are never written to disk or WebView storage. */
class WebSessionState {
    @Volatile var idToken: String? = null
        private set
    @Volatile var profileId: String? = null
        private set

    fun update(token: String?, profile: String?) {
        val acceptedToken = token?.takeIf { it.length in 20..8192 }
        idToken = acceptedToken
        profileId = if (acceptedToken == null) null else profile?.takeIf { PROFILE_ID.matches(it) }
    }

    fun clear() {
        idToken = null
        profileId = null
    }

    companion object {
        private val PROFILE_ID = Regex("[A-Za-z0-9_-]{1,64}")
    }
}
