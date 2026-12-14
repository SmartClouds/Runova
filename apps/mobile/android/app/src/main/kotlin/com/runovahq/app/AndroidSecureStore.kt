package com.runovahq.app

import android.content.Context
import com.runovahq.app.platform.SealedPreferences
import uniffi.runova_ffi.SecureStore

/** Values sealed with an AES key that stays in the Android Keystore. */
class AndroidSecureStore(context: Context) : SecureStore {
    private val sealed = SealedPreferences(context, "runova-secure", "runova-secure-store")

    override fun `get`(key: String): String? = sealed.get(key)

    override fun `set`(key: String, value: String) = sealed.set(key, value)

    override fun `remove`(key: String) = sealed.remove(key)
}
