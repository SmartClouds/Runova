package com.runovahq.mail

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.core.content.IntentCompat
import java.io.File
import java.io.IOException
import java.util.UUID
import uniffi.runova_mail.PersonInput

/** What another app wants written. */
sealed interface Wanted {
    data class Link(val address: String) : Wanted

    /** What the browser brought back from a sign-in to Runova. */
    data class SignedIn(val link: String) : Wanted

    /** A notification was tapped. Without a [thread] it was about more than one. */
    data class Conversation(val account: String, val thread: String?) : Wanted

    data class Letter(val to: List<PersonInput>, val subject: String, val text: String, val files: List<Uri>) : Wanted
}

private const val OPEN = "com.runovahq.mail.OPEN"

/** Opens the app at a conversation. The address makes it another one than that of the next conversation. */
fun conversation(context: Context, account: String, thread: String?): Intent = Intent(context, MainActivity::class.java)
    .setAction(OPEN)
    .setData(Uri.Builder().scheme("runova-mail").authority("open").appendPath(account).apply { thread?.let(::appendPath) }.build())
    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)

/** The authority of the files this app lends to others. */
fun lentBy(context: Context): String = "${context.packageName}.files"

/**
 * Reads what another app sent. [own] is this app's own authority: a letter never takes a file of the
 * mail app along because another app named it, nor one by its place on the phone.
 */
fun wantedBy(intent: Intent, own: String): Wanted? {
    // From the list of recent apps it would be written a second time.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
    return try {
        read(intent, own)
    } catch (_: RuntimeException) {
        // Another app can put things in it that this one can not read.
        null
    }
}

private fun read(intent: Intent, own: String): Wanted? = when (intent.action) {
    Intent.ACTION_VIEW, Intent.ACTION_SENDTO -> when (intent.data?.scheme?.lowercase()) {
        "mailto" -> Wanted.Link(intent.data.toString())
        "com.runovahq.mail" -> if (intent.action == Intent.ACTION_VIEW) Wanted.SignedIn(intent.data.toString()) else null
        else -> null
    }
    OPEN -> intent.data?.pathSegments?.takeIf { it.isNotEmpty() }?.let { Wanted.Conversation(it[0], it.getOrNull(1)) }
    Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
        val files = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            else -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        }
        Wanted.Letter(
            intent.getStringArrayExtra(Intent.EXTRA_EMAIL).orEmpty().filterNotNull().map { PersonInput(null, it) },
            intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty(),
            intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty(),
            files.filter { it.scheme == ContentResolver.SCHEME_CONTENT && it.authority?.substringAfterLast('@') != own },
        )
    }
    else -> null
}

/** A file somebody picked, copied to where the core can read it. */
class Picked(val file: File, val name: String, val contentType: String)

/** More than a letter can have is not copied to the end. The core says why it does not take it. */
private const val MOST_BYTES = 21L * 1024 * 1024

/** Copies what is behind [uri]. Null when it can not be read. Not for the main thread. */
fun pick(context: Context, uri: Uri): Picked? = try {
    val resolver = context.contentResolver
    val type = resolver.getType(uri) ?: "application/octet-stream"
    val name = nameOf(resolver, uri) ?: "file.${MimeTypeMap.getSingleton().getExtensionFromMimeType(type) ?: "bin"}"
    val folder = File(context.cacheDir, "picked").apply { mkdirs() }
    val copy = File(folder, UUID.randomUUID().toString())
    resolver.openInputStream(uri)?.use { from ->
        copy.outputStream().use { to ->
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (total < MOST_BYTES) {
                val read = from.read(buffer)
                if (read < 0) break
                to.write(buffer, 0, read)
                total += read
            }
        }
        Picked(copy, name, type)
    }
} catch (_: IOException) {
    null
} catch (_: RuntimeException) {
    // What goes wrong in the other app comes out here as whatever it is.
    null
}

private fun nameOf(resolver: ContentResolver, uri: Uri): String? =
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { found ->
        if (found.moveToFirst() && !found.isNull(0)) found.getString(0).takeIf { it.isNotBlank() } else null
    }

/** Throws away what was lent or picked more than a day ago. */
fun tidyCopies(cache: File, now: Long) {
    for (folder in listOf("lent", "photos", "picked")) {
        for (file in File(cache, folder).listFiles().orEmpty()) {
            if (now - file.lastModified() > 24 * 60 * 60 * 1000) file.deleteRecursively()
        }
    }
}
