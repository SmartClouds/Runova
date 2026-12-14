package com.runovahq.mail

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(sdk = [35], application = android.app.Application::class)
class AppLockTest {
    private var now = 5_000L
    private val settings =
        ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("test", Context.MODE_PRIVATE)

    private fun start() = AppLock(settings) { now }

    private fun away(lock: AppLock, millis: Long) {
        lock.left()
        now += millis
        lock.returned()
    }

    @Test
    fun itIsOffUntilSomebodyTurnsItOn() {
        val lock = start()
        away(lock, 10 * LOCK_AFTER_MS)

        assertFalse(lock.isOn)
        assertFalse(lock.isLocked)
    }

    @Test
    fun theAppStartsLocked() {
        start().turn(true)

        val again = start()
        assertTrue(again.isLocked)
        again.unlocked()
        assertFalse(again.isLocked)
    }

    @Test
    fun itLocksAfterAMinuteAwayAndNotBefore() {
        val lock = start()
        lock.turn(true)
        assertFalse(lock.isLocked)

        away(lock, LOCK_AFTER_MS - 1)
        assertFalse(lock.isLocked)

        away(lock, LOCK_AFTER_MS)
        assertTrue(lock.isLocked)
    }

    @Test
    fun leavingTwiceCountsFromTheFirstTime() {
        val lock = start()
        lock.turn(true)

        lock.left()
        now += LOCK_AFTER_MS - 1
        away(lock, 1)

        assertTrue(lock.isLocked)
    }

    @Test
    fun turningItOffUnlocksForGood() {
        val lock = start()
        lock.turn(true)
        lock.turn(false)

        assertFalse(start().isLocked)
    }
}
