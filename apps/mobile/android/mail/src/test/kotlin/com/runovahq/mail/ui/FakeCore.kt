package com.runovahq.mail.ui

import java.lang.reflect.Proxy
import kotlin.coroutines.Continuation
import kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED
import kotlin.coroutines.intrinsics.intercepted
import kotlin.coroutines.resumeWithException
import uniffi.runova_mail.FileOnPhone
import uniffi.runova_mail.MailCoreInterface
import uniffi.runova_mail.MailException

/**
 * Stands where the core does. It writes down what it was asked, such as `openThread 1/a`, and answers with
 * what a test put into [answers] under the name of the method. A lambda there decides by what it was given.
 */
class FakeCore {
    val asked = mutableListOf<String>()
    val answers = mutableMapOf<String, Any>("letter" to letter(), "suggest" to emptyList<Any>())

    /** These never answer, so a screen shows what it shows while it waits. */
    val silent = mutableSetOf<String>()

    /** What screens ask by themselves, which no test is about unless it says so. */
    private val quiet = setOf("letter", "below", "profile", "signIns", "identities", "senders", "rules", "suggest", "loadMore")

    val core: MailCoreInterface = Proxy.newProxyInstance(
        javaClass.classLoader, arrayOf(MailCoreInterface::class.java),
    ) { _, method, all ->
        val waits = all?.lastOrNull() is Continuation<*>
        val given = all.orEmpty().toList().let { if (waits) it.dropLast(1) else it }
        when (method.name) {
            "toString" -> return@newProxyInstance "FakeCore"
            "hashCode" -> return@newProxyInstance 1
            "equals" -> return@newProxyInstance given[0] === this
        }
        // Calls that take an unsigned number carry a suffix in their name.
        val name = method.name.substringBefore('-')
        if (name !in quiet) asked += (listOf(name) + given.map(::shortly)).joinToString(" ")
        if (name in silent) return@newProxyInstance COROUTINE_SUSPENDED
        when (val answer = answers[name]) {
            is MailException -> {
                // Thrown out of a proxy it would arrive wrapped in another one.
                @Suppress("UNCHECKED_CAST") (all!!.last() as Continuation<Any?>).intercepted().resumeWithException(answer)
                COROUTINE_SUSPENDED
            }
            is Function1<*, *> -> @Suppress("UNCHECKED_CAST") (answer as (List<Any?>) -> Any?)(given)
            // Asked for something that may not be there, it is not.
            null -> if (name == "news") null else Unit
            else -> answer
        }
    } as MailCoreInterface

    fun refuses(name: String, text: String, slug: String = "internal", fields: Map<String, String> = emptyMap()) {
        answers[name] = MailException.Refused(text, slug, fields)
    }
}

private fun shortly(value: Any?): String = when (value) {
    is uniffi.runova_mail.NewLetter -> "${value.account}/${value.thread}"
    is uniffi.runova_mail.ThreadRef -> "${value.account}/${value.thread}"
    is uniffi.runova_mail.PersonInput -> listOfNotNull(value.name, value.address).joinToString(":")
    is uniffi.runova_mail.RichText -> wordsOf(value)
    is List<*> -> value.joinToString(",", "[", "]") { shortly(it) }
    else -> value.toString()
}

/** Text with its marks as signs: `- one`, `*bold*`, `_slanted_`, `~underlined~`, `=struck=`, `[words](link)`. */
fun wordsOf(text: uniffi.runova_mail.RichText): String = text.lines.joinToString("|") { line ->
    val lead = when (line.kind) {
        uniffi.runova_mail.LineKind.PLAIN -> ""
        uniffi.runova_mail.LineKind.BULLET -> "- "
        uniffi.runova_mail.LineKind.NUMBER -> "1. "
        uniffi.runova_mail.LineKind.QUOTE -> "> "
    }
    lead + line.runs.joinToString("") { run ->
        var words = run.text
        if (run.bold) words = "*$words*"
        if (run.italic) words = "_${words}_"
        if (run.underline) words = "~$words~"
        if (run.strike) words = "=$words="
        run.link?.let { "[$words]($it)" } ?: words
    }
}

/** The phone of a test: writes down what it was asked. */
class FakePhone(private val asked: MutableList<String>) : Phone {
    override fun unlock() = note("unlock")

    override fun turnLock(isOn: Boolean) = note("lock $isOn")

    override fun open(file: FileOnPhone) = note("open ${file.name}")

    override fun share(file: FileOnPhone) = note("share ${file.name}")

    override fun save(file: FileOnPhone) = note("save ${file.name}")

    override fun openLink(address: String) = note("link $address")

    override fun copy(text: String, isSecret: Boolean) = note(if (isSecret) "copy secret $text" else "copy $text")

    override fun pickFiles() = note("pickFiles")

    override fun pickPhotos() = note("pickPhotos")

    override fun takePhoto() = note("takePhoto")

    override var canBeWoken = true
    override var mayNotify = true

    /** Whether somebody says yes when the phone asks. */
    var allows = true

    override fun askToNotify(then: (Boolean) -> Unit) {
        note("askToNotify")
        mayNotify = allows
        then(allows)
    }

    override fun openNotificationSettings() = note("notificationSettings")

    private fun note(what: String) {
        asked += what
    }
}
