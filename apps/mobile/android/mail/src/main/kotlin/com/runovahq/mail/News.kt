package com.runovahq.mail

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import androidx.compose.ui.graphics.toArgb
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import com.runovahq.app.design.RunovaTokens
import com.runovahq.app.design.avatarInk
import uniffi.runova_mail.AccountView
import uniffi.runova_mail.Action
import uniffi.runova_mail.MailCoreInterface
import uniffi.runova_mail.MailException
import uniffi.runova_mail.NewLetter
import uniffi.runova_mail.News
import uniffi.runova_mail.ReplyState

private const val CHANNEL = "mail-"
private const val LETTER = 1
private const val HEAD = 2

/** Stands where nothing is known of the mail but that it is there. */
private const val LINE = 3
private const val MORE = 4
private const val WORDS = "words"

/** The notifications of new mail. [isLocked] is the app lock: with it on they tell no word of the mail. */
class NewsBoard(private val context: Context, private val isLocked: () -> Boolean) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    fun show(news: News) {
        if (news.hasAnswer && news.letters.isEmpty()) return
        // Each account has its own, so the phone's settings can keep one of them quiet.
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL + news.account, news.email, NotificationManager.IMPORTANCE_HIGH),
        )
        if (!news.hasAnswer || isLocked()) return manager.notify(news.account, LINE, line(news).build())
        manager.cancel(news.account, LINE)
        for (letter in news.letters.asReversed()) {
            manager.notify(tagOf(letter), LETTER, about(news, letter).build())
        }
        if (news.more > 0u) {
            val left = if (news.more == 1u) "1 more conversation" else "${news.more} more conversations"
            manager.notify(news.account, MORE, child(news).setContentTitle(left).setContentIntent(open(news.account, null)).build())
        }
        // The head of the group is the one that rings, once for all of them.
        val head = line(news).setGroup(news.account).setGroupSummary(true).setNumber(news.badge.toInt())
        manager.notify(news.account, HEAD, head.build())
    }

    private fun blank(account: String) = NotificationCompat.Builder(context, CHANNEL + account)
        .setSmallIcon(R.drawable.ic_notification)
        .setColor(RunovaTokens.Light.primary.toArgb())
        .setCategory(NotificationCompat.CATEGORY_EMAIL)
        .setAutoCancel(true)

    private fun line(news: News) = blank(news.account)
        .setContentTitle("New mail")
        .setContentText(news.email)
        .setContentIntent(open(news.account, null))

    private fun child(news: News) = blank(news.account)
        .setGroup(news.account)
        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
        .setSubText(news.email.takeIf { !news.isOnlyAccount })

    private fun about(news: News, letter: NewLetter): NotificationCompat.Builder {
        val subject = letter.subject.ifBlank { "No subject" }
        return child(news)
            .setContentTitle(letter.sender)
            .setContentText(subject)
            .setStyle(NotificationCompat.BigTextStyle().bigText(listOf(subject, letter.preview).filter(String::isNotBlank).joinToString("\n")))
            .setLargeIcon(face(letter))
            .setWhen(minOf(letter.at, System.currentTimeMillis()))
            .setShowWhen(true)
            .setContentIntent(open(letter.account, letter.thread))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(line(news).build())
            // The phone shows the first three. A watch and a car show all of them.
            .addAction(reply(letter))
            .addAction(button("Archive", Action.ARCHIVE, NotificationCompat.Action.SEMANTIC_ACTION_ARCHIVE, letter))
            .addAction(button("Trash", Action.TRASH, NotificationCompat.Action.SEMANTIC_ACTION_DELETE, letter))
            .addAction(button("Mark as read", Action.READ, NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ, letter))
    }

    private fun open(account: String, thread: String?): PendingIntent = PendingIntent.getActivity(
        context, 0, conversation(context, account, thread), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /** Whoever holds a locked phone can not press it. */
    private fun button(name: String, action: Action, meaning: Int, letter: NewLetter) = NotificationCompat.Action.Builder(
        null, name, PendingIntent.getBroadcast(context, 0, press(context, letter, action.name), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
    ).setSemanticAction(meaning).setShowsUserInterface(false).setAuthenticationRequired(true).build()

    private fun reply(letter: NewLetter) = NotificationCompat.Action.Builder(
        // Android puts the words into it, so this one can be changed.
        null, "Reply", PendingIntent.getBroadcast(context, 0, press(context, letter, REPLY), PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
    ).addRemoteInput(RemoteInput.Builder(WORDS).setLabel("Write an answer").build())
        .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setAuthenticationRequired(true).build()

    /** The letter is dealt with. The head of its group goes with the last of them. */
    fun done(letter: NewLetter) {
        manager.cancel(tagOf(letter), LETTER)
        val others = manager.activeNotifications.filter {
            it.notification.group == letter.account && it.id != HEAD && it.tag != tagOf(letter)
        }
        if (others.isEmpty()) manager.cancel(letter.account, HEAD)
    }

    /** Says what came of a button, where the letter was. */
    fun say(letter: NewLetter, title: String, text: String, more: String? = null) {
        val words = listOfNotNull(text, more).joinToString("\n\n")
        done(letter)
        manager.notify(tagOf(letter), LETTER, word(letter, title, text).setStyle(NotificationCompat.BigTextStyle().bigText(words)).build())
    }

    /**
     * The answer is on its way. Since Android 15 a notification somebody answered stays until the app
     * writes over it, so taking it away is not enough.
     */
    fun sent(letter: NewLetter) {
        done(letter)
        manager.notify(tagOf(letter), LETTER, word(letter, "Sent", "To ${letter.sender}").setSilent(true).setTimeoutAfter(4_000).build())
    }

    private fun word(letter: NewLetter, title: String, text: String) = blank(letter.account)
        .setContentTitle(title)
        .setContentText(text)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setContentIntent(open(letter.account, letter.thread))

    /** Somebody opened the app, where all of it is. */
    fun clear() = manager.cancelAll()

    /** Takes away what is left of accounts that are not on the phone any more. */
    fun tidy(accounts: List<AccountView>) {
        val there = accounts.map { it.id }.toSet()
        for (one in manager.activeNotifications) {
            if (one.tag?.substringBefore('/') !in there) manager.cancel(one.tag, one.id)
        }
        for (channel in manager.notificationChannels) {
            if (channel.id.startsWith(CHANNEL) && channel.id.removePrefix(CHANNEL) !in there) manager.deleteNotificationChannel(channel.id)
        }
    }
}

private fun tagOf(letter: NewLetter) = "${letter.account}/${letter.thread}"

/** The sender as the lists of the app show them. */
private fun face(letter: NewLetter): Bitmap {
    val size = 128
    val picture = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(picture)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = RunovaTokens.Light.avatarInk(letter.tone.toInt()).toArgb() }
    canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint)
    paint.apply {
        color = android.graphics.Color.WHITE
        textAlign = Paint.Align.CENTER
        textSize = size * 0.4f
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    }
    canvas.drawText(letter.initials, size / 2f, size / 2f - (paint.ascent() + paint.descent()) / 2, paint)
    return picture
}

private const val REPLY = "REPLY"

/** What a button of [letter] sends. Its address makes each of them one of its own. */
private fun press(context: Context, letter: NewLetter, action: String) = Intent(context, NewsReceiver::class.java)
    .setAction(action)
    .setData(Uri.Builder().scheme("runova-mail").authority("news").appendPath(letter.account).appendPath(letter.thread).build())
    .putExtra("message", letter.message)
    .putExtra("sender", letter.sender)
    .putExtra("address", letter.address)
    .putExtra("subject", letter.subject)
    .putExtra("at", letter.at)

private fun letterOf(intent: Intent): NewLetter? {
    val (account, thread) = intent.data?.pathSegments?.takeIf { it.size == 2 } ?: return null
    fun text(name: String) = intent.getStringExtra(name).orEmpty()
    return NewLetter(account, thread, text("message"), text("sender"), text("address"), "", 0u, text("subject"), "", intent.getLongExtra("at", 0))
}

/** Does what a button of a notification says. */
suspend fun pressed(intent: Intent, board: NewsBoard, core: MailCoreInterface) {
    val letter = letterOf(intent) ?: return
    if (intent.action == REPLY) {
        val words = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(WORDS)?.toString().orEmpty().trim()
        if (words.isNotEmpty()) answer(letter, words, board, core) else board.done(letter)
        return
    }
    val action = Action.entries.firstOrNull { it.name == intent.action } ?: return
    try {
        core.actOnNews(letter, action)
        board.done(letter)
    } catch (error: MailException.Refused) {
        val title = when (action) {
            Action.ARCHIVE -> "It was not archived"
            Action.TRASH -> "It was not moved to the trash"
            else -> "It was not marked as read"
        }
        board.say(letter, title, error.text)
    }
}

private suspend fun answer(letter: NewLetter, words: String, board: NewsBoard, core: MailCoreInterface) {
    try {
        when (core.replyToNews(letter, words)) {
            ReplyState.SENT -> board.sent(letter)
            ReplyState.WAITING -> board.say(letter, "Your answer goes out when there is a connection", "To ${letter.sender}", words)
            ReplyState.DRAFT -> board.say(letter, "Your answer is in your drafts", "Your mail server could not be reached. Open it to send it.", words)
        }
    } catch (error: MailException.Refused) {
        board.say(letter, "It was not sent", error.text, words)
    }
}

/** A push came. It says which account to look at, and the mail server says the rest. */
suspend fun arrived(data: Map<String, String>, board: NewsBoard, core: MailCoreInterface) {
    if (data["category"] != "mail") return
    // Nothing else in it is worth showing: without an account of this phone there is no mail here.
    data["account"]?.let { core.news(it) }?.let(board::show)
}
