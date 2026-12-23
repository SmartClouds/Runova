package com.runovahq.app

import android.app.Application
import android.content.Intent
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Hearing the phone lock, for "Lock with the phone". */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35], application = Application::class)
class PhoneLockWatcherTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private var locks = 0
    private val watcher = PhoneLockWatcher(app) { locks++ }

    private fun send(action: String) {
        app.sendBroadcast(Intent(action))
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun theScreenGoingOffIsReportedEachTime() {
        watcher.start()
        send(Intent.ACTION_SCREEN_OFF)
        send(Intent.ACTION_SCREEN_OFF)

        assertEquals(2, locks)
    }

    @Test
    fun wakingThePhoneIsNotALock() {
        watcher.start()
        send(Intent.ACTION_SCREEN_ON)

        assertEquals(0, locks)
    }

    @Test
    fun nothingIsHeardBeforeTheStartOrAfterTheStop() {
        send(Intent.ACTION_SCREEN_OFF)
        watcher.start()
        watcher.stop()
        send(Intent.ACTION_SCREEN_OFF)

        assertEquals(0, locks)
    }
}
