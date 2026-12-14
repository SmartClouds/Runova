package com.runovahq.mail

import java.nio.file.Files
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import uniffi.runova_mail.MailView
import uniffi.runova_mail.SecureStore
import uniffi.runova_mail.SignInStep

private class Memory : SecureStore {
    private val values = ConcurrentHashMap<String, String>()

    override fun `get`(key: String): String? = values[key]

    override fun `set`(key: String, value: String) {
        values[key] = value
    }

    override fun `remove`(key: String) {
        values.remove(key)
    }
}

/** The real core, through the generated bindings. */
class CoreBridgeTest {
    private val engine = MailEngine(Memory(), "1.0.0", "Test phone", Files.createTempDirectory("mail").toFile())

    private fun until(isSo: (MailView) -> Boolean): MailView = runBlocking {
        withTimeout(10_000) { engine.view.first { it != null && isSo(it) }!! }
    }

    @Test
    fun aNewPhoneIsAskedForAnEmailAddress() {
        val signIn = until { it.signIn != null }.signIn!!

        assertEquals(SignInStep.EMAIL, signIn.step)
        assertFalse(signIn.canCancel)
    }

    @Test
    fun theCoreAnswersWhatTheScreenSends() {
        until { it.signIn != null }

        engine.core.submitEmail("nobody")

        assertEquals(SignInStep.EMAIL, until { it.signIn?.problem != null }.signIn!!.step)
    }

    @Test
    fun aDateIsWrittenAsSomebodyReadsIt() {
        assertTrue(engine.writtenDate(1_796_083_200_000), engine.writtenDate(1_796_083_200_000).contains("2026"))
    }
}
