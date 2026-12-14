package com.runovahq.mail

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts.OpenMultipleDocuments
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.lifecycleScope
import com.runovahq.mail.ui.Phone
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.runova_mail.ComposerView
import uniffi.runova_mail.FileOnPhone
import uniffi.runova_mail.MailCoreInterface
import uniffi.runova_mail.MailView
import uniffi.runova_mail.SaveState

private const val SAVING = "saving"
private const val PHOTO = "photo"
private const val ACCOUNT = "account"
private const val LETTER = "letter"

/** Where a link may lead. The last one is how a key gets into an authenticator app. */
private val SCHEMES = setOf("http", "https", "otpauth")

/** Asks where a file goes, with its own name and type. */
private class SaveFile : ActivityResultContract<FileOnPhone, Uri?>() {
    override fun createIntent(context: Context, input: FileOnPhone): Intent =
        Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(input.contentType.ifEmpty { "application/octet-stream" }).putExtra(Intent.EXTRA_TITLE, input.name)

    override fun parseResult(resultCode: Int, intent: Intent?): Uri? = intent?.data
}

/**
 * The phone's own pickers, viewers and sharing. Made in [FragmentActivity.onCreate], which is when a
 * result can be asked for, and given back what it waited for when the activity was made anew.
 */
class AndroidPhone(
    private val activity: FragmentActivity,
    private val core: MailCoreInterface,
    kept: Bundle?,
    view: MailView?,
    private val onUnlock: () -> Unit,
    private val onTurnLock: (Boolean) -> Unit,
    private val uriOf: (File) -> Uri = { FileProvider.getUriForFile(activity, lentBy(activity), it) },
) : Phone {
    private var saving: String? = kept?.getString(SAVING)
    private var photo: String? = kept?.getString(PHOTO)
    private val files: ActivityResultLauncher<Array<String>> =
        activity.registerForActivityResult(OpenMultipleDocuments(), ::attach)
    private val photos = activity.registerForActivityResult(PickMultipleVisualMedia(), ::attach)
    private val camera = activity.registerForActivityResult(TakePicture(), ::tookPhoto)
    private val asking = activity.registerForActivityResult(RequestPermission()) { isAllowed ->
        lookAgain()
        afterAsking?.invoke(isAllowed)
        afterAsking = null
    }
    private var afterAsking: ((Boolean) -> Unit)? = null
    private val places = activity.registerForActivityResult(SaveFile(), ::saveTo)

    override val canBeWoken get() = Waking.isThere
    override var mayNotify by mutableStateOf(NotificationManagerCompat.from(activity).areNotificationsEnabled())
        private set

    init {
        // Somebody may come back from the phone's settings, where they changed it.
        activity.lifecycle.addObserver(LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) lookAgain() })
        // The phone ends apps it needs the memory of, also while somebody takes a photo for a letter.
        val account = kept?.getString(ACCOUNT)
        if (account != null && view?.composer == null) {
            kept.getString(LETTER)?.let { core.editDraft(account, it) } ?: core.write(emptyList(), "", "")
        }
    }

    fun keep(state: Bundle, open: ComposerView?) {
        state.putString(SAVING, saving)
        state.putString(PHOTO, photo)
        val isUntouched = open?.state == SaveState.NEW
        if (open == null || isUntouched && open.isAnswer) return
        state.putString(ACCOUNT, open.account)
        if (!isUntouched) state.putString(LETTER, open.id)
    }

    override fun unlock() = onUnlock()

    override fun turnLock(isOn: Boolean) = onTurnLock(isOn)

    override fun open(file: FileOnPhone) = lend(file) { uri ->
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, file.contentType).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        start(view, "No app on this phone opens ${file.name}.")
    }

    override fun share(file: FileOnPhone) = lend(file) { uri ->
        val send = Intent(Intent.ACTION_SEND).setType(file.contentType).putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData(file.name, arrayOf(file.contentType), ClipData.Item(uri))
        start(Intent.createChooser(send, null), "There is nothing to share it with.")
    }

    override fun save(file: FileOnPhone) {
        saving = file.path
        try {
            places.launch(file)
        } catch (_: ActivityNotFoundException) {
            say("This phone has no place to save files.")
        }
    }

    override fun openLink(address: String) {
        val uri = Uri.parse(address.trim())
        if (uri.scheme?.lowercase() !in SCHEMES) return say("This link can not be opened.")
        start(Intent(Intent.ACTION_VIEW, uri.normalizeScheme()).addCategory(Intent.CATEGORY_BROWSABLE), "No app on this phone opens this.")
    }

    override fun copy(text: String, isSecret: Boolean) {
        val clip = ClipData.newPlainText("Runova Mail", text)
        if (isSecret && Build.VERSION.SDK_INT >= 33) {
            clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
        }
        activity.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
        // Newer phones say so themselves.
        if (Build.VERSION.SDK_INT < 33) say("Copied.")
    }

    override fun pickFiles() = picking { files.launch(arrayOf("*/*")) }

    override fun pickPhotos() = picking { photos.launch(PickVisualMediaRequest()) }

    override fun takePhoto() = picking {
        val file = File(File(activity.cacheDir, "photos").apply { mkdirs() }, "${UUID.randomUUID()}.jpg")
        photo = file.path
        camera.launch(uriOf(file))
    }

    private fun lookAgain() {
        mayNotify = NotificationManagerCompat.from(activity).areNotificationsEnabled()
    }

    override fun askToNotify(then: (Boolean) -> Unit) {
        lookAgain()
        if (mayNotify || Build.VERSION.SDK_INT < 33) return then(mayNotify)
        afterAsking = then
        asking.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun openNotificationSettings() = start(
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName),
        "Open the settings of this phone, and look for Runova Mail under Apps.",
    )

    private fun picking(launch: () -> Unit) = try {
        launch()
    } catch (_: ActivityNotFoundException) {
        say("This phone has no app for that.")
    }

    private fun start(intent: Intent, otherwise: String) = try {
        activity.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        say(otherwise)
    }

    private fun say(text: String) = Toast.makeText(activity, text, Toast.LENGTH_LONG).show()

    /** Copies these into the letter that is open. */
    fun attach(uris: List<Uri>) {
        if (uris.isEmpty()) return
        activity.lifecycleScope.launch {
            for (uri in uris) {
                val picked = withContext(Dispatchers.IO) { pick(activity, uri) }
                if (picked == null) say("One of the files could not be read.") else core.attach(picked.file.path, picked.name, picked.contentType)
            }
        }
    }

    private fun tookPhoto(isTaken: Boolean) {
        val path = photo ?: return
        photo = null
        if (isTaken) core.attach(path, "Photo.jpg", "image/jpeg")
    }

    private fun saveTo(place: Uri?) {
        val path = saving ?: return
        saving = null
        if (place == null) return
        activity.lifecycleScope.launch {
            val isSaved = withContext(Dispatchers.IO) {
                try {
                    val to = activity.contentResolver.openOutputStream(place) ?: return@withContext false
                    to.use { File(path).inputStream().use { from -> from.copyTo(it) } }
                    true
                } catch (_: IOException) {
                    false
                } catch (_: SecurityException) {
                    false
                }
            }
            say(if (isSaved) "Saved." else "It could not be saved there.")
        }
    }

    /**
     * Gives another app a copy to look at. The mail itself is in a place nothing is lent from, and what
     * another app writes into the copy changes no mail.
     */
    private fun lend(file: FileOnPhone, then: (Uri) -> Unit) {
        activity.lifecycleScope.launch {
            val copy = withContext(Dispatchers.IO) {
                try {
                    val folder = File(activity.cacheDir, "lent/${UUID.randomUUID()}").apply { mkdirs() }
                    File(file.path).copyTo(File(folder, File(file.name).name.ifEmpty { "file" }))
                } catch (_: IOException) {
                    null
                }
            }
            if (copy == null) say("There is no room left on this phone.") else then(uriOf(copy))
        }
    }
}
