package com.runovahq.mail

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import com.runovahq.app.platform.SealedPreferences
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import uniffi.runova_mail.MailConfig
import uniffi.runova_mail.MailCore
import uniffi.runova_mail.MailListener
import uniffi.runova_mail.MailView
import uniffi.runova_mail.SecureStore

/** Keeps sign-ins sealed with a key that stays in the Android Keystore. */
private class KeystoreStore(context: Context) : SecureStore {
    private val sealed = SealedPreferences(context, "mail-secure", "runova-mail-secure-store")

    override fun `get`(key: String): String? = sealed.get(key)

    override fun `set`(key: String, value: String) = sealed.set(key, value)

    override fun `remove`(key: String) = sealed.remove(key)
}

/** The core and what it last said. There is one in a process, whoever asks for it first. */
class MailEngine(secure: SecureStore, version: String, deviceName: String, data: File) : MailListener {
    private val shown = MutableStateFlow<MailView?>(null)
    val view: StateFlow<MailView?> = shown
    val core = MailCore(MailConfig("android", version, deviceName, data.path), secure, this)

    override fun onView(view: MailView) {
        shown.value = view
    }

    override fun writtenDate(at: Long): String = WRITTEN.format(Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()))

    private companion object {
        val WRITTEN: DateTimeFormatter = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.FULL, FormatStyle.SHORT)
    }
}

fun mailSettings(context: Context): SharedPreferences = context.getSharedPreferences("mail-settings", Context.MODE_PRIVATE)

class MailApplication : Application() {
    val board by lazy { NewsBoard(this) { isLockOn(mailSettings(this)) } }

    override fun onCreate() {
        super.onCreate()
        Waking.prepare(this)
    }

    val engine: MailEngine by lazy {
        MailEngine(
            KeystoreStore(this),
            BuildConfig.VERSION_NAME,
            "${Build.MANUFACTURER} ${Build.MODEL}",
            File(noBackupFilesDir, "mail"),
        )
    }
}
