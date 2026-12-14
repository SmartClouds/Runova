package com.runovahq.mail

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.WindowManager
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import com.runovahq.app.design.RunovaTheme
import com.runovahq.mail.ui.LockState
import com.runovahq.mail.ui.MailRoot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.launch
import uniffi.runova_mail.ThreadRef

private const val ALLOWED = BIOMETRIC_WEAK or DEVICE_CREDENTIAL

class MainActivity : FragmentActivity() {
    private val engine get() = (application as MailApplication).engine
    private val board get() = (application as MailApplication).board
    private val appLock get() = sharedLock(this)
    private var lockProblem by mutableStateOf<String?>(null)
    private var isAsking = false
    private lateinit var phone: AndroidPhone

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        phone = AndroidPhone(
            this,
            engine.core,
            savedInstanceState,
            engine.view.value,
            onUnlock = { confirm("Unlock Runova Mail") { appLock.unlocked() } },
            onTurnLock = { on ->
                confirm(if (on) "Turn on app lock" else "Turn off app lock") {
                    appLock.turn(on)
                    hideFromRecents()
                }
            },
        )
        hideFromRecents()
        // Made anew, it would write the same letter again.
        if (savedInstanceState == null) follow(intent)
        lifecycleScope.launch(Dispatchers.IO) { tidyCopies(cacheDir, System.currentTimeMillis()) }
        lifecycleScope.launch {
            // Turned on here, or on before: the address Google gives this phone may be another one now.
            engine.view.mapNotNull { it?.push?.isOn }.distinctUntilChanged().collect { Waking.turn(it, engine.core::pushToken) }
        }
        lifecycleScope.launch {
            engine.view.mapNotNull { it?.accounts }.distinctUntilChangedBy { all -> all.map { it.id } }.collect(board::tidy)
        }
        setContent {
            val view by engine.view.collectAsState()
            RunovaTheme {
                val lock = LockState(appLock.isOn, appLock.isLocked, lockProblem)
                MailRoot(view, lock, engine.core, phone, BuildConfig.VERSION_NAME)
            }
        }
    }

    override fun onStart() {
        super.onStart()
        appLock.returned()
        board.clear()
        engine.core.resume()
    }

    override fun onStop() {
        super.onStop()
        if (isChangingConfigurations) return
        appLock.left()
        engine.core.pause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        follow(intent)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        phone.keep(outState, engine.view.value?.composer)
    }

    /** Does what another app, the browser or a notification wants. The lock, when it is on, stays before it. */
    private fun follow(intent: Intent) {
        when (val wanted = wantedBy(intent, lentBy(this))) {
            is Wanted.Link -> engine.core.writeToLink(wanted.address)
            is Wanted.Letter -> {
                engine.core.write(wanted.to, wanted.subject, wanted.text)
                phone.attach(wanted.files)
            }
            is Wanted.SignedIn -> engine.core.pushCallback(wanted.link)
            is Wanted.Conversation -> {
                engine.core.switchAccount(wanted.account)
                wanted.thread?.let { engine.core.openThread(ThreadRef(wanted.account, it)) }
            }
            null -> Unit
        }
    }

    /** A locked app shows nothing of itself among the recent apps either. */
    private fun hideFromRecents() {
        if (Build.VERSION.SDK_INT >= 33) {
            setRecentsScreenshotEnabled(!appLock.isOn)
        } else if (appLock.isOn) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    /** Runs [then] once the phone says it is its owner: a fingerprint, a face or the screen lock. */
    private fun confirm(title: String, then: () -> Unit) {
        if (isAsking) return
        lockProblem = null
        val able = BiometricManager.from(this).canAuthenticate(ALLOWED)
        if (able == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED || able == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) {
            // With no screen lock on the phone there is nothing left to ask for.
            if (appLock.isOn) then() else lockProblem = "Set a screen lock on this phone first."
            return
        }
        isAsking = true
        val prompt = BiometricPrompt.PromptInfo.Builder().setTitle(title).setAllowedAuthenticators(ALLOWED).build()
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                isAsking = false
                then()
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                isAsking = false
            }
        }
        BiometricPrompt(this, mainExecutor, callback).authenticate(prompt)
    }

    private companion object {
        var lock: AppLock? = null

        /** One for the process, so turning the phone does not lock or unlock anything. */
        fun sharedLock(context: Context): AppLock = lock ?: AppLock(
            mailSettings(context.applicationContext),
            SystemClock::elapsedRealtime,
        ).also { lock = it }
    }
}
