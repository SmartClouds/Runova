package com.runovahq.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.core.content.ContextCompat

/**
 * Hears the phone lock, for "Lock with the phone". Android tells apps when the screen goes off but
 * not when the lock screen comes up (only system apps may listen for that), and it can hold the lock
 * back for some seconds after the screen times out. So the screen going off is what counts.
 */
class PhoneLockWatcher(private val context: Context, private val onLocked: () -> Unit) {
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_SCREEN_OFF) onLocked()
        }
    }

    fun start() {
        ContextCompat.registerReceiver(
            context,
            receiver,
            IntentFilter(Intent.ACTION_SCREEN_OFF),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    fun stop() = context.unregisterReceiver(receiver)
}
