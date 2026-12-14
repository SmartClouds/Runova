package com.runovahq.mail

import android.app.Activity
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import androidx.core.content.IntentCompat
import androidx.fragment.app.FragmentActivity
import com.runovahq.mail.ui.FakeCore
import com.runovahq.mail.ui.composer
import com.runovahq.mail.ui.mailView
import java.io.ByteArrayOutputStream
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowToast
import uniffi.runova_mail.FileOnPhone
import uniffi.runova_mail.MailView
import uniffi.runova_mail.SaveState

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class AndroidPhoneTest {
    @get:Rule val folder = TemporaryFolder()

    private val fake = FakeCore()
    private val asked = mutableListOf<String>()
    private val lent = mutableListOf<File>()
    private val screen = Robolectric.buildActivity(FragmentActivity::class.java).create()
    private val activity: FragmentActivity = screen.get()
    private val phone = phone(null).also { screen.start().resume() }

    /** The app again, as the phone makes it with what was [kept] of it. */
    private fun again(kept: Bundle, view: MailView?) {
        phone(kept, view, Robolectric.buildActivity(FragmentActivity::class.java).create().get())
    }

    private fun phone(kept: Bundle?, view: MailView? = null, activity: FragmentActivity = this.activity) = AndroidPhone(activity, fake.core, kept, view, { asked += "unlock" }, { asked += "lock $it" }) { file ->
        // The real one only knows the paths of a phone, and not those of Windows.
        lent += file
        Uri.parse("content://${lentBy(activity)}/lent/").buildUpon().appendPath(file.name).build()
    }

    private fun file(name: String = "House rules.pdf", type: String = "application/pdf"): FileOnPhone {
        val kept = folder.newFile().apply { writeText("Be kind.") }
        return FileOnPhone(kept.path, name, type)
    }

    /** The copies are made beside the main thread. */
    private fun started(): Intent {
        repeat(200) {
            shadowOf(Looper.getMainLooper()).idle()
            shadowOf(activity).nextStartedActivity?.let { return it }
            Thread.sleep(10)
        }
        error("Nothing was started.")
    }

    private fun until(isDone: () -> Boolean) {
        repeat(200) {
            shadowOf(Looper.getMainLooper()).idle()
            if (isDone()) return
            Thread.sleep(10)
        }
        error("It did not happen.")
    }

    private fun answer(request: Intent, result: Intent?) {
        shadowOf(activity).receiveResult(request, Activity.RESULT_OK, result)
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun anotherAppSeesACopyOfOneFile() {
        val file = file()
        phone.open(file)
        val intent = started()

        val uri = intent.data!!
        assertEquals(Intent.ACTION_VIEW, intent.action)
        assertEquals("application/pdf", intent.type)
        assertEquals(lentBy(activity), uri.authority)
        assertEquals("House rules.pdf", uri.lastPathSegment)
        assertTrue(intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        assertEquals(0, intent.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        // Not the mail itself, so what the other app does to it changes no mail.
        assertNotEquals(File(file.path), lent.single())
        assertEquals("Be kind.", lent.single().readText())
    }

    @Test
    fun aNameFromALetterDoesNotLeaveItsFolder() {
        phone.open(file("../../../databases/x.pdf"))
        assertEquals("x.pdf", started().data!!.lastPathSegment)
        assertEquals(File(activity.cacheDir, "lent").canonicalFile, lent.single().canonicalFile.parentFile!!.parentFile)
    }

    @Test
    fun aFileIsShared() {
        phone.share(file())
        val chooser = started()
        assertEquals(Intent.ACTION_CHOOSER, chooser.action)
        val send = IntentCompat.getParcelableExtra(chooser, Intent.EXTRA_INTENT, Intent::class.java)!!
        assertEquals(Intent.ACTION_SEND, send.action)
        assertEquals("House rules.pdf", IntentCompat.getParcelableExtra(send, Intent.EXTRA_STREAM, Uri::class.java)!!.lastPathSegment)
    }

    @Test
    fun aFileIsSavedWhereSomebodyWants() {
        val written = ByteArrayOutputStream()
        val place = Uri.parse("content://documents/1")
        shadowOf(activity.contentResolver).registerOutputStream(place, written)

        phone.save(file())
        val request = started()
        assertEquals(Intent.ACTION_CREATE_DOCUMENT, request.action)
        assertEquals("House rules.pdf", request.getStringExtra(Intent.EXTRA_TITLE))
        answer(request, Intent().setData(place))

        until { ShadowToast.getTextOfLatestToast() == "Saved." }
        assertEquals("Be kind.", written.toString())
    }

    @Test
    fun onlyLinksThatAreSafeAreOpened() {
        phone.openLink("HTTPS://example.org/a")
        val intent = started()
        assertEquals("https://example.org/a", intent.dataString)
        assertTrue(Intent.CATEGORY_BROWSABLE in intent.categories)

        for (bad in listOf("intent://x#Intent;end", "file:///data/mail.db", "javascript:alert(1)", "content://a/1", "tel:1", "example.org", "")) {
            phone.openLink(bad)
            shadowOf(Looper.getMainLooper()).idle()
            assertNull(bad, shadowOf(activity).nextStartedActivity)
        }
        assertEquals("This link can not be opened.", ShadowToast.getTextOfLatestToast())
    }

    @Test
    fun aSecretIsCopiedAsOne() {
        val clipboard = activity.getSystemService(ClipboardManager::class.java)
        phone.copy("lee@example.org", isSecret = false)
        assertEquals("lee@example.org", clipboard.primaryClip!!.getItemAt(0).text)
        assertNull(clipboard.primaryClip!!.description.extras)

        phone.copy("AAAA BBBB", isSecret = true)
        assertTrue(clipboard.primaryClip!!.description.extras.getBoolean(ClipDescription.EXTRA_IS_SENSITIVE))
    }

    @Test
    fun pickedFilesGoIntoTheLetter() {
        val uri = Uri.parse("content://documents/2")
        shadowOf(activity.contentResolver).registerInputStream(uri, "a".byteInputStream())
        phone.pickFiles()
        answer(started(), Intent().setData(uri))
        until { fake.asked.isNotEmpty() }

        val (what, path) = fake.asked.single().split(' ')
        assertEquals("attach", what)
        assertEquals("a", File(path).readText())
    }

    @Test
    fun aFileThatCanNotBeReadIsSaid() {
        phone.attach(listOf(Uri.parse("content://nowhere/1")))
        until { ShadowToast.getTextOfLatestToast() == "One of the files could not be read." }
        assertEquals(emptyList<String>(), fake.asked)
    }

    @Test
    fun aPhotoIsTakenAlsoWhenTheAppWasMadeAnewMeanwhile() {
        phone.takePhoto()
        val request = started()
        assertEquals("android.media.action.IMAGE_CAPTURE", request.action)
        val kept = Bundle().also { phone.keep(it, null) }
        assertNotEquals(null, kept.getString("photo"))
        answer(request, null)
        assertEquals(listOf("attach ${kept.getString("photo")} Photo.jpg image/jpeg"), fake.asked)
    }

    @Test
    fun theOpenLetterIsOpenAgainWhenThePhoneEndedTheApp() {
        val open = composer { copy(state = SaveState.SAVED) }
        val kept = Bundle().also { phone.keep(it, open) }
        again(kept, mailView())
        assertEquals(listOf("editDraft 1 d1"), fake.asked)
    }

    @Test
    fun aLetterWithNothingInItStartsAgain() {
        val kept = Bundle().also { phone.keep(it, composer()) }
        again(kept, null)
        assertEquals(listOf("write []  "), fake.asked)
        // What an untouched answer was about is not known any more.
        val answer = Bundle().also { phone.keep(it, composer { copy(isAnswer = true) }) }
        again(answer, null)
        assertEquals(1, fake.asked.size)
    }

    @Test
    fun turningThePhoneOpensNothingTwice() {
        val open = composer { copy(state = SaveState.SAVED) }
        val kept = Bundle().also { phone.keep(it, open) }
        again(kept, mailView(composer = open))
        again(Bundle().also { phone.keep(it, null) }, mailView())
        assertEquals(emptyList<String>(), fake.asked)
    }

    @Test
    fun theLockIsForTheActivity() {
        phone.unlock()
        phone.turnLock(true)
        assertEquals(listOf("unlock", "lock true"), asked)
    }
}
