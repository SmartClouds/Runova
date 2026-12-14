package com.runovahq.mail

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking

/**
 * Google's service that wakes the phone. Nothing of it runs until somebody turns notifications on: before
 * that Google does not hear of this app.
 */
object Waking {
    /** False until the app is built with a Firebase project that has Runova Mail in it. */
    val isThere = BuildConfig.FIREBASE_API_KEY.isNotEmpty() && BuildConfig.FIREBASE_APP_ID.isNotEmpty()

    /** A push can start the app with no screen open, so this is done before any screen is. */
    fun prepare(context: Context) {
        if (!isThere || FirebaseApp.getApps(context).isNotEmpty()) return
        FirebaseApp.initializeApp(
            context,
            FirebaseOptions.Builder()
                .setApiKey(BuildConfig.FIREBASE_API_KEY)
                .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                .build(),
        )
    }

    fun turn(isOn: Boolean, onToken: (String) -> Unit) {
        if (!isThere) return
        val google = FirebaseMessaging.getInstance()
        if (isOn) {
            google.isAutoInitEnabled = true
            // A phone without Google's services gets none, and the settings say so.
            google.token.addOnSuccessListener(onToken)
        } else if (google.isAutoInitEnabled) {
            google.isAutoInitEnabled = false
            google.deleteToken()
        }
    }
}

/** Where Google's service hands over what came. Android gives it some seconds, on a thread of its own. */
class PushService : FirebaseMessagingService() {
    private val mail get() = application as MailApplication

    override fun onNewToken(token: String) = mail.engine.core.pushToken(token)

    override fun onMessageReceived(message: RemoteMessage) = runBlocking { arrived(message.data, mail.board, mail.engine.core) }
}

/** The buttons of the notifications. */
class NewsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val mail = context.applicationContext as MailApplication
        val pending = goAsync()
        SCOPE.launch {
            try {
                pressed(intent, mail.board, mail.engine.core)
            } finally {
                pending.finish()
            }
        }
    }

    private companion object {
        val SCOPE = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }
}
