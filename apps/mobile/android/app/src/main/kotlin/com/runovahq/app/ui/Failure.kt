package com.runovahq.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconButton
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.FailureKind
import uniffi.runova_ffi.describeFailure

/**
 * Something that went wrong, as a card: an icon for the kind of failure, a short title and the
 * core's plain words. The raw text from a library never reaches the screen, since the core
 * describes it first.
 */
@Composable
fun FailureCard(
    message: String,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    onRetry: (() -> Unit)? = null,
) {
    val failure = remember(message) { describeFailure(message) }
    val colors = RunovaTheme.colors
    val (icon, tone) = when (failure.kind) {
        FailureKind.OFFLINE -> RunovaIcons.Network to BadgeTone.Warning
        FailureKind.SERVER -> RunovaIcons.Server to BadgeTone.Danger
        FailureKind.GENERAL -> RunovaIcons.Warning to BadgeTone.Danger
    }
    val ink = if (tone == BadgeTone.Warning) colors.warning else colors.destructive
    val shape = RoundedCornerShape(16.dp)
    Column(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.card)
            .background(ink.copy(alpha = 0.07f))
            .border(1.dp, ink.copy(alpha = 0.3f), shape)
            .padding(start = 14.dp, top = 14.dp, end = 4.dp, bottom = 14.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RunovaIconTile(icon, tone, size = 40.dp)
            Column(Modifier.weight(1f).padding(top = 1.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                RunovaText(failure.title, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold))
                RunovaText(failure.message, style = RunovaType.small, color = colors.mutedForeground)
            }
            RunovaIconButton(RunovaIcons.Close, "Dismiss", onDismiss)
        }
        // Trying again only helps when Runova could not be reached.
        if (onRetry != null && failure.kind != FailureKind.GENERAL) {
            RetryPill(onRetry, ink, Modifier.padding(start = 52.dp))
        }
    }
}

/** Try again as a small pill in the card's own colour, so it reads as part of the card. */
@Composable
private fun RetryPill(onClick: () -> Unit, ink: Color, modifier: Modifier = Modifier) {
    Row(
        modifier
            .height(30.dp)
            .clip(CircleShape)
            .background(ink.copy(alpha = 0.14f))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        RunovaIcon(RunovaIcons.Refresh, size = 11.dp, color = ink)
        RunovaText(
            "Try again",
            style = RunovaType.small.copy(fontWeight = FontWeight.SemiBold),
            color = ink,
            maxLines = 1,
        )
    }
}
