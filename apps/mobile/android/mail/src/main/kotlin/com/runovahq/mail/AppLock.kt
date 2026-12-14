package com.runovahq.mail

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

private const val SETTING = "app-lock"

/** For what runs with no screen open. */
fun isLockOn(settings: SharedPreferences): Boolean = settings.getBoolean(SETTING, false)

/** How long somebody can be in another app before the mail locks, so picking a file does not lock it. */
const val LOCK_AFTER_MS = 60_000L

/**
 * Whether the app asks for the phone's own unlock before it shows anything. [now] only has to go
 * forward, so changing the phone's clock unlocks nothing.
 */
class AppLock(private val settings: SharedPreferences, private val now: () -> Long) {
    var isOn by mutableStateOf(isLockOn(settings))
        private set
    var isLocked by mutableStateOf(isOn)
        private set
    private var leftAt: Long? = null

    fun turn(on: Boolean) {
        settings.edit().putBoolean(SETTING, on).apply()
        isOn = on
        isLocked = false
    }

    fun left() {
        if (leftAt == null) leftAt = now()
    }

    fun returned() {
        val away = leftAt?.let { now() - it } ?: return
        leftAt = null
        if (isOn && away >= LOCK_AFTER_MS) isLocked = true
    }

    fun unlocked() {
        isLocked = false
    }
}
