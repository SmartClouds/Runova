package com.runovahq.mail.ui

import androidx.compose.runtime.staticCompositionLocalOf
import uniffi.runova_mail.FileOnPhone
import uniffi.runova_mail.MailCoreInterface

/** What only the phone can do. Everything about mail is asked of the core. */
interface Phone {
    fun unlock()

    fun turnLock(isOn: Boolean)

    fun open(file: FileOnPhone)

    fun share(file: FileOnPhone)

    fun save(file: FileOnPhone)

    fun openLink(address: String)

    /** What [isSecret] is not shown while it is copied. */
    fun copy(text: String, isSecret: Boolean = false)

    /** These go into the letter that is open. */
    fun pickFiles()

    fun pickPhotos()

    fun takePhoto()
}

val LocalCore = staticCompositionLocalOf<MailCoreInterface> { error("The core is given at the root.") }
val LocalPhone = staticCompositionLocalOf<Phone> { error("The phone is given at the root.") }
