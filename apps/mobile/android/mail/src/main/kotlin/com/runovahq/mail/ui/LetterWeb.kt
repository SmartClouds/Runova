package com.runovahq.mail.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color as Paint
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.viewinterop.AndroidView
import com.runovahq.app.design.RunovaTheme
import java.io.ByteArrayInputStream
import java.io.File
import java.net.URI
import kotlinx.coroutines.runBlocking
import uniffi.runova_mail.MailCoreInterface
import uniffi.runova_mail.MailException
import uniffi.runova_mail.Paper

/** The colors a letter without its own is drawn in. */
@Composable
fun paperOf(): Paper {
    val colors = RunovaTheme.colors
    return Paper(colors.background.isDark(), hex(colors.foreground), hex(colors.primary))
}

private fun Color.isDark() = red * 0.3f + green * 0.6f + blue * 0.1f < 0.5f

private fun hex(color: Color): String = String.format("#%06x", color.toArgb() and 0xFFFFFF)

/** A letter as a document of its own. Tests put something they can read in its place. */
class LetterPage(val document: String, val mayLoad: Boolean, val onLink: (String) -> Unit, val onHold: (String) -> Unit)

val LocalLetterPage = staticCompositionLocalOf<@Composable (LetterPage) -> Unit> { { LetterWeb(it) } }

/** What `runova-mail://file/<account>/<message>/<index>` names, or null for anything else. */
internal fun fileAt(address: String): Triple<String, String, Int>? {
    val url = runCatching { URI(address) }.getOrNull() ?: return null
    val parts = url.path.orEmpty().trim('/').split('/')
    if (url.scheme != "runova-mail" || url.host != "file" || parts.size != 3) return null
    val index = parts[2].toIntOrNull() ?: return null
    return Triple(parts[0], parts[1], index)
}

private fun nothing() = WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))

/**
 * Runs nothing and reaches nothing: no scripts, no files of the phone, and no address of its own. The
 * pictures in the letter come from the core, and those from the internet only when somebody asked.
 */
private class Keeper(private val core: MailCoreInterface) : WebViewClient() {
    @Volatile var mayLoad = false
    var onLink: (String) -> Unit = {}

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val scheme = request.url.scheme?.lowercase()
        if (request.hasGesture() && scheme in setOf("http", "https", "mailto")) onLink(request.url.toString())
        return true
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val address = request.url.toString()
        val named = fileAt(address) ?: return if (mayLoad && request.url.scheme == "https") null else nothing()
        val (account, message, index) = named
        return try {
            // The web view asks from a thread of its own that may wait.
            val file = runBlocking { core.file(account, message, index) }
            if (!file.contentType.startsWith("image/")) return nothing()
            WebResourceResponse(file.contentType, null, File(file.path).inputStream())
        } catch (_: MailException) {
            nothing()
        } catch (_: java.io.IOException) {
            nothing()
        }
    }
}

@SuppressLint("ClickableViewAccessibility")
private class Page(context: Context, core: MailCoreInterface) : WebView(context) {
    val keeper = Keeper(core)
    var onHold: (String) -> Unit = {}
    private var shown: String? = null

    init {
        setBackgroundColor(Paint.TRANSPARENT)
        isVerticalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        settings.apply {
            javaScriptEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            builtInZoomControls = true
            displayZoomControls = false
            // One that is wider than the phone is drawn smaller, as a whole.
            useWideViewPort = true
            loadWithOverviewMode = true
            textZoom = (resources.configuration.fontScale * 100).toInt()
        }
        webViewClient = keeper
        setOnLongClickListener {
            val hit = hitTestResult
            val address = hit.extra.takeIf { hit.type == HitTestResult.SRC_ANCHOR_TYPE || hit.type == HitTestResult.EMAIL_TYPE }
            address?.let(onHold)
            // Anything else is text somebody wants to select.
            address != null
        }
    }

    fun show(page: LetterPage) {
        keeper.mayLoad = page.mayLoad
        keeper.onLink = page.onLink
        onHold = page.onHold
        settings.blockNetworkLoads = !page.mayLoad
        if (shown == page.document) return
        shown = page.document
        loadDataWithBaseURL(null, page.document, "text/html", "utf-8", null)
    }
}

@Composable
fun LetterWeb(page: LetterPage) {
    val core = LocalCore.current
    val latest by rememberUpdatedState(page)
    AndroidView(
        { context -> Page(context, core) },
        Modifier.fillMaxWidth(),
        onRelease = { it.destroy() },
        update = { it.show(latest) },
    )
}
