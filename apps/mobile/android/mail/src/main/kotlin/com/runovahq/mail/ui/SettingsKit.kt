package com.runovahq.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaSkeleton
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import uniffi.runova_mail.MailException

/** A page of the settings. Its lines stay short on a tablet. */
@Composable
internal fun Page(
    title: String,
    onBack: () -> Unit,
    subtitle: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    BackHandler(onBack = onBack)
    RunovaScreen(title, subtitle, onBack, trailing) {
        Column(
            Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp, vertical = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(Modifier.widthIn(max = 600.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp), content = content)
        }
    }
}

/** Rows that belong together, on one piece of glass. */
@Composable
internal fun Group(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title != null) RunovaSectionTitle(title, Modifier.padding(start = 8.dp).semantics { heading() })
        Column(
            Modifier.fillMaxWidth().runovaGlass(RoundedCornerShape(16.dp)).animateContentSize().padding(vertical = 4.dp),
            content = content,
        )
    }
}

/** One row of a [Group]. */
@Composable
internal fun SettingRow(
    title: String,
    detail: String? = null,
    icon: String? = null,
    tone: BadgeTone = BadgeTone.Primary,
    lead: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    onClick: (() -> Unit)? = null,
) {
    val colors = RunovaTheme.colors
    val tappable = if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier
    Row(
        Modifier.fillMaxWidth().then(tappable).heightIn(min = 58.dp)
            .padding(start = 14.dp, end = if (trailing != null) 8.dp else 14.dp, top = 9.dp, bottom = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (lead != null) lead() else if (icon != null) RunovaIconTile(icon, tone)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            RunovaText(title, style = RunovaType.labelStrong, maxLines = 2)
            if (!detail.isNullOrEmpty()) RunovaText(detail, style = RunovaType.small, color = colors.mutedForeground)
        }
        if (trailing != null) {
            trailing()
        } else if (onClick != null) {
            RunovaIcon(RunovaIcons.Forward, size = 11.dp, color = colors.mutedForeground.copy(alpha = 0.7f))
        }
    }
}

/** A row that holds something to fill in, rather than a title. */
@Composable
internal fun GroupBody(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp),
    content = content,
)

@Composable
internal fun GroupLine() = Box(
    Modifier.padding(horizontal = 14.dp).fillMaxWidth().height(1.dp).background(RunovaTheme.colors.foreground.copy(alpha = 0.07f)),
)

@Composable
internal fun Hint(text: String) =
    RunovaText(text, Modifier.padding(horizontal = 8.dp), RunovaType.small, RunovaTheme.colors.mutedForeground)

/** One of a few, as chips. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun <T> Choices(items: List<Pair<T, String>>, chosen: T, onChoose: (T) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((value, name) in items) {
            val isOn = value == chosen
            RunovaChip(
                name,
                { onChoose(value) },
                Modifier.semantics { selected = isOn },
                icon = if (isOn) RunovaIcons.Check else null,
                tone = if (isOn) ChipTone.Primary else ChipTone.Soft,
            )
        }
    }
}

/** A field with its name above it. */
@Composable
internal fun Named(
    name: String,
    value: String,
    onValue: (String) -> Unit,
    example: String,
    isSecret: Boolean = false,
    autofill: ContentType? = null,
    onDone: (() -> Unit)? = null,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaText(name, Modifier.padding(start = 4.dp), RunovaType.small, RunovaTheme.colors.mutedForeground)
        RunovaTextField(value, onValue, example, secure = isSecret, label = name, autofill = autofill, onDone = onDone)
    }
}

/** Something that only the server knows, and is read when its page opens. */
internal class Remote<T> {
    var value by mutableStateOf<T?>(null)
    var problem by mutableStateOf<String?>(null)
    var round by mutableIntStateOf(0)
        private set

    /** Reads it again, for what changed. What is there stays until the answer comes. */
    fun again() {
        problem = null
        round += 1
    }
}

@Composable
internal fun <T : Any> rememberRemote(key: Any, read: suspend () -> T): Remote<T> {
    val remote = remember(key) { Remote<T>() }
    LaunchedEffect(remote, remote.round) {
        try {
            remote.value = read()
            remote.problem = null
        } catch (error: MailException.Refused) {
            remote.problem = error.text
        }
    }
    return remote
}

/** Draws it once it is there, and before that where it will be, or why it is not. */
@Composable
internal fun <T : Any> Loaded(remote: Remote<T>, rows: Int = 3, content: @Composable (T) -> Unit) {
    val value = remote.value
    val problem = remote.problem
    when {
        value != null -> content(value)
        problem != null -> Group {
            GroupBody {
                Problem(problem)
                RunovaChip("Try again", remote::again, icon = RunovaIcons.Refresh)
            }
        }
        else -> Group {
            Column(Modifier.shimmer()) {
                repeat(rows) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        RunovaSkeleton(Modifier.fillMaxWidth(0.45f))
                        RunovaSkeleton(Modifier.fillMaxWidth(0.75f))
                    }
                }
            }
        }
    }
}

/** Asks for the password again where the server wants it, and then goes on with what was asked of it. */
@Composable
internal fun ProofForm(account: String, hasTwoFactor: Boolean, asking: Asking) {
    val core = LocalCore.current
    MailForm(asking.takeIf { it.needsProof }, { "Is it you?" }, asking::forget) {
        var password by remember { mutableStateOf("") }
        var code by remember { mutableStateOf("") }
        val proving = rememberAsking()
        val go = {
            if (password.isNotEmpty()) proving.ask {
                core.stepUp(account, password, code)
                asking.retry()
            }
        }
        RunovaText("This changes how your account is protected, so your password is needed once more.", color = RunovaTheme.colors.mutedForeground)
        RunovaTextField(
            password, { password = it }, "Password",
            secure = true, label = "Password", autofill = ContentType.Password, onDone = go,
        )
        if (hasTwoFactor) {
            RunovaTextField(code, { code = it }, "Code from your authenticator app", label = "Code", autofill = ContentType.SmsOtpCode, onDone = go)
        }
        Problem(proving.problem)
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaButton("Cancel", asking::forget, Modifier.weight(1f), kind = ButtonKind.Soft)
            RunovaButton(
                if (proving.isBusy || asking.isBusy) "Checking…" else "Go on",
                go,
                Modifier.weight(1f),
                enabled = password.isNotEmpty() && !proving.isBusy && !asking.isBusy,
            )
        }
    }
}
