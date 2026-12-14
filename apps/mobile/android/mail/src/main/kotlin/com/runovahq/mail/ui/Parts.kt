package com.runovahq.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaShape
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass

@Composable
fun RoundButton(icon: String, label: String, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Box(
        Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(36.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.05f)),
            contentAlignment = Alignment.Center,
        ) { RunovaIcon(icon, size = 14.dp, color = colors.foreground.copy(alpha = 0.88f)) }
    }
}

/** Asks before something that can not be taken back. [about] is what it is about, or null when closed. */
@Composable
fun <T : Any> MailDialog(
    about: T?,
    title: (T) -> String,
    detail: (T) -> String,
    action: String,
    onDismiss: () -> Unit,
    onConfirm: (T) -> Unit,
) {
    // What it was about, so the words stay while it fades.
    var last by remember { mutableStateOf(about) }
    if (about != null) last = about
    val shown = last ?: return
    BackHandler(about != null, onDismiss)
    AnimatedVisibility(about != null, enter = fadeIn(tween(160)), exit = fadeOut(tween(140))) {
        Box(
            Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.6f))
                .clickable(interactionSource = null, indication = null, onClick = onDismiss),
            contentAlignment = Alignment.Center,
        ) {
            val colors = RunovaTheme.colors
            val shape = RoundedCornerShape(RunovaShape.lg + 8.dp)
            Column(
                Modifier
                    .animateEnterExit(scaleIn(tween(200), initialScale = 0.94f), scaleOut(tween(140), targetScale = 0.97f))
                    .padding(24.dp).widthIn(max = 420.dp).fillMaxWidth()
                    .clip(shape).background(colors.popover).runovaGlass(shape)
                    .clickable(interactionSource = null, indication = null) {}
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                RunovaText(title(shown), style = RunovaType.title)
                RunovaText(detail(shown), color = colors.mutedForeground)
                Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RunovaButton("Cancel", onDismiss, Modifier.weight(1f), kind = ButtonKind.Soft)
                    RunovaButton(
                        action,
                        {
                            onDismiss()
                            onConfirm(shown)
                        },
                        Modifier.weight(1f),
                        kind = ButtonKind.Danger,
                    )
                }
            }
        }
    }
}
