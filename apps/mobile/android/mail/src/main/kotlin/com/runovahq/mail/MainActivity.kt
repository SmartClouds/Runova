package com.runovahq.mail

import android.content.Context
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.fragment.app.FragmentActivity
import com.runovahq.app.design.RunovaTheme
import com.runovahq.mail.ui.LockIntents
import com.runovahq.mail.ui.LockState
import com.runovahq.mail.ui.MailIntents
import com.runovahq.mail.ui.MailRoot

private const val ALLOWED = BIOMETRIC_WEAK or DEVICE_CREDENTIAL

class MainActivity : FragmentActivity() {
    private val engine get() = (application as MailApplication).engine
    private val appLock get() = sharedLock(this)
    private var lockProblem by mutableStateOf<String?>(null)
    private var isAsking = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        val intents = mailIntents()
        hideFromRecents()
        setContent {
            val view by engine.view.collectAsState()
            RunovaTheme {
                val lock = LockState(appLock.isOn, appLock.isLocked, lockProblem)
                MailRoot(view, lock, remember { intents }, BuildConfig.VERSION_NAME)
            }
        }
    }

    override fun onStart() {
        super.onStart()
        appLock.returned()
        engine.core.resume()
    }

    override fun onStop() {
        super.onStop()
        if (isChangingConfigurations) return
        appLock.left()
        engine.core.pause()
    }

    private fun mailIntents(): MailIntents {
        val core = engine.core
        return MailIntents(
            startSignIn = core::startSignIn,
            signInAgain = core::signInAgain,
            cancelSignIn = core::cancelSignIn,
            back = core::back,
            submitEmail = core::submitEmail,
            submitServer = core::submitServer,
            submitPassword = core::submitPassword,
            submitCode = core::submitCode,
            submitNewPassword = core::submitNewPassword,
            switchAccount = core::switchAccount,
            signOut = core::signOut,
            lock = LockIntents(
                unlock = { confirm("Unlock Runova Mail") { appLock.unlocked() } },
                turn = { on ->
                    confirm(if (on) "Turn on app lock" else "Turn off app lock") {
                        appLock.turn(on)
                        hideFromRecents()
                    }
                },
            ),
        )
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
            context.applicationContext.getSharedPreferences("mail-settings", Context.MODE_PRIVATE),
            SystemClock::elapsedRealtime,
        ).also { lock = it }
    }
}
