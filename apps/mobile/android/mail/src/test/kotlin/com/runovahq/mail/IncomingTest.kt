package com.runovahq.mail

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.provider.OpenableColumns
import androidx.test.core.app.ApplicationProvider
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver
import uniffi.runova_mail.PersonInput

private const val OWN = "com.runovahq.mail.files"

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class IncomingTest {
    @get:Rule val folder = TemporaryFolder()

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun send(vararg files: String) = Intent(Intent.ACTION_SEND_MULTIPLE)
        .putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(files.map(Uri::parse)))

    private fun filesOf(intent: Intent) = (wantedBy(intent, OWN) as Wanted.Letter).files.map(Uri::toString)

    @Test
    fun anAddressIsWrittenTo() {
        val address = "mailto:kim@example.org?subject=Hi%20there"
        assertEquals(Wanted.Link(address), wantedBy(Intent(Intent.ACTION_VIEW, Uri.parse(address)), OWN))
        assertEquals(Wanted.Link(address), wantedBy(Intent(Intent.ACTION_SENDTO, Uri.parse(address)), OWN))
        assertEquals(Wanted.Link("MAILTO:kim@example.org"), wantedBy(Intent(Intent.ACTION_VIEW, Uri.parse("MAILTO:kim@example.org")), OWN))
    }

    @Test
    fun aSignInToRunovaComesBack() {
        val link = "com.runovahq.mail:/auth/callback?code=c&state=s"
        assertEquals(Wanted.SignedIn(link), wantedBy(Intent(Intent.ACTION_VIEW, Uri.parse(link)), OWN))
        assertNull(wantedBy(Intent(Intent.ACTION_SENDTO, Uri.parse(link)), OWN))
    }

    @Test
    fun aNotificationOpensItsConversation() {
        assertEquals(Wanted.Conversation("1", "a"), wantedBy(conversation(context, "1", "a"), OWN))
        assertEquals(Wanted.Conversation("1", null), wantedBy(conversation(context, "1", null), OWN))
    }

    @Test
    fun whatIsSharedBecomesALetter() {
        val photo = Uri.parse("content://media/external/images/1")
        val intent = Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, photo)
            .putExtra(Intent.EXTRA_EMAIL, arrayOf("kim@example.org")).putExtra(Intent.EXTRA_SUBJECT, "Photo").putExtra(Intent.EXTRA_TEXT, "Look")
        assertEquals(Wanted.Letter(listOf(PersonInput(null, "kim@example.org")), "Photo", "Look", listOf(photo)), wantedBy(intent, OWN))
        assertEquals(Wanted.Letter(emptyList(), "", "", emptyList()), wantedBy(Intent(Intent.ACTION_SEND), OWN))
    }

    @Test
    fun severalFilesComeAlong() {
        assertEquals(listOf("content://a/1", "content://b/2"), filesOf(send("content://a/1", "content://b/2")))
    }

    @Test
    fun noFileOfThisAppIsTakenAlong() {
        val hostile = send(
            "file:///data/data/com.runovahq.mail/files/mail.db",
            "FILE:///data/data/com.runovahq.mail/files/mail.db",
            "content://$OWN/lent/a.pdf",
            "content://0@$OWN/lent/a.pdf",
            "content://com.runovahq.mail%2Efiles/lent/a.pdf",
            "/data/data/com.runovahq.mail/files/mail.db",
            "android.resource://com.runovahq.mail/1",
            "content://good/1",
        )
        assertEquals(listOf("content://good/1"), filesOf(hostile))

        val one = Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, Uri.parse("file:///data/data/com.runovahq.mail/files/mail.db"))
        assertEquals(emptyList<String>(), filesOf(one))
    }

    @Test
    fun whatDoesNotFitIsLeft() {
        val names = Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_EMAIL, arrayOf("kim@example.org", null)).putExtra(Intent.EXTRA_STREAM, "words")
        val letter = wantedBy(names, OWN) as Wanted.Letter
        assertEquals(listOf(PersonInput(null, "kim@example.org")), letter.to)
        assertEquals(emptyList<Uri>(), letter.files)
    }

    @Test
    fun nothingElseIsWanted() {
        assertNull(wantedBy(Intent(Intent.ACTION_MAIN), OWN))
        assertNull(wantedBy(Intent(), OWN))
        assertNull(wantedBy(Intent(Intent.ACTION_VIEW, Uri.parse("https://example.org")), OWN))
        assertNull(wantedBy(Intent(Intent.ACTION_VIEW), OWN))
    }

    @Test
    fun aLetterIsNotWrittenTwiceFromTheRecentApps() {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("mailto:kim@example.org")).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        assertNull(wantedBy(intent, OWN))
    }

    /** Another app that lends a file, with whatever name and type it says. */
    private class Lender(private val named: String?, private val type: String?, private val isBroken: Boolean = false) : ContentProvider() {
        override fun onCreate() = true

        override fun query(uri: Uri, columns: Array<String>?, where: String?, values: Array<String>?, order: String?): Cursor {
            check(!isBroken) { "The other app fell over." }
            return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME)).apply { addRow(arrayOf(named)) }
        }

        override fun getType(uri: Uri) = type

        override fun insert(uri: Uri, values: ContentValues?) = null

        override fun delete(uri: Uri, where: String?, values: Array<String>?) = 0

        override fun update(uri: Uri, values: ContentValues?, where: String?, all: Array<String>?) = 0
    }

    private fun lend(lender: Lender, content: InputStream): Uri {
        ShadowContentResolver.registerProviderInternal("lender", lender)
        val uri = Uri.parse("content://lender/1")
        shadowOf(context.contentResolver).registerInputStream(uri, content)
        return uri
    }

    @Test
    fun aPickedFileIsCopied() {
        val picked = pick(context, lend(Lender("../../House rules.pdf", "application/pdf"), "Be kind.".byteInputStream()))!!
        assertEquals("Be kind.", picked.file.readText())
        assertEquals("application/pdf", picked.contentType)
        // The name is only words. Where the copy is does not follow from it.
        assertEquals("../../House rules.pdf", picked.name)
        assertEquals(File(context.cacheDir, "picked").canonicalFile, picked.file.canonicalFile.parentFile)
    }

    @Test
    fun aFileWithoutANameGetsOne() {
        val picked = pick(context, lend(Lender(null, null), ByteArrayInputStream(ByteArray(3))))!!
        assertEquals("file.bin", picked.name)
        assertEquals("application/octet-stream", picked.contentType)
    }

    @Test
    fun aFileThatHasNoEndIsCutOff() {
        val endless = object : InputStream() {
            override fun read() = 1

            override fun read(into: ByteArray, from: Int, count: Int) = count
        }
        val picked = pick(context, lend(Lender("a", "b/c"), endless))!!
        // Over the 20 MB of a letter, so the core sees that it is too much.
        assertTrue(picked.file.length() in 20_971_521..25_000_000)
        picked.file.delete()
    }

    @Test
    fun anotherAppThatFallsOverTakesNothingWithIt() {
        assertNull(pick(context, lend(Lender("a", "b/c", isBroken = true), ByteArrayInputStream(ByteArray(3)))))
    }

    @Test
    fun copiesAreGoneAfterADay() {
        val now = 2_000_000_000_000
        fun file(name: String, hours: Long) = File(folder.root, name).apply {
            parentFile!!.mkdirs()
            writeText("a")
            setLastModified(now - hours * 60 * 60 * 1000)
        }
        val old = listOf(file("photos/a", 25), file("picked/b", 25))
        val kept = listOf(file("picked/c", 23), file("other/d", 400))
        val lent = file("lent/x/e.pdf", 25)
        lent.parentFile!!.setLastModified(now - 25 * 60 * 60 * 1000)

        tidyCopies(folder.root, now)

        assertTrue((old + lent).none { it.exists() })
        assertTrue(kept.all { it.exists() })
        tidyCopies(File(folder.root, "nowhere"), now)
        assertFalse(File(folder.root, "nowhere").exists())
    }
}
