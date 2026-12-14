package com.runovahq.mail.ui

import java.time.LocalDateTime
import java.time.ZoneOffset
import java.util.Locale
import uniffi.runova_mail.AccountView
import uniffi.runova_mail.Can
import uniffi.runova_mail.CardView
import uniffi.runova_mail.ComposerView
import uniffi.runova_mail.FileKind
import uniffi.runova_mail.FileView
import uniffi.runova_mail.Going
import uniffi.runova_mail.IdentityView
import uniffi.runova_mail.LabelView
import uniffi.runova_mail.LetterView
import uniffi.runova_mail.Line
import uniffi.runova_mail.LineKind
import uniffi.runova_mail.MailView
import uniffi.runova_mail.MailboxView
import uniffi.runova_mail.NoticeView
import uniffi.runova_mail.PersonView
import uniffi.runova_mail.PlaceKind
import uniffi.runova_mail.PlaceView
import uniffi.runova_mail.PreferencesView
import uniffi.runova_mail.PushAccountView
import uniffi.runova_mail.PushState
import uniffi.runova_mail.PushView
import uniffi.runova_mail.ReaderView
import uniffi.runova_mail.RichText
import uniffi.runova_mail.RowView
import uniffi.runova_mail.Run
import uniffi.runova_mail.SaveState
import uniffi.runova_mail.SearchView
import uniffi.runova_mail.SignInStep
import uniffi.runova_mail.SignInView

/** Monday, December 14, 2026, 10:30. */
val NOW = at("2026-12-14T10:30")

fun at(moment: String): Long = LocalDateTime.parse(moment).toInstant(ZoneOffset.UTC).toEpochMilli()

val times = Times(is24Hours = true, Locale.US, ZoneOffset.UTC) { NOW }

val sam = AccountView("1", "sam@example.com", "Sam Reed", "mail.example.com", "SR", 0u, true, false, 3u)
val kim = AccountView("2", "kim@example.com", "Kim Vos", "mail.example.com", "KV", 2u, false, false, 5u)

val trips = LabelView("l1", "Trips", "teal", "label:l1", false)
val invoices = LabelView("l2", "Invoices", "orange", "label:l2", false)

val INBOX = Can(archive = true, trash = true, spam = true, moveAway = true, mark = true, notSpam = false, restore = false, delete = false)
val AWAY = Can(archive = false, trash = false, spam = false, moveAway = true, mark = true, notSpam = false, restore = true, delete = true)

private fun place(
    id: String, kind: PlaceKind, title: String, count: UInt = 0u, depth: UInt = 0u, moveTo: String? = null, isActive: Boolean = false,
) = PlaceView(id, kind, title, depth, count, isActive, moveTo)

fun places(active: String = "inbox") = listOf(
    place("inbox", PlaceKind.INBOX, "Inbox", 3u, moveTo = "f1"),
    place("starred", PlaceKind.STARRED, "Starred"),
    place("drafts", PlaceKind.DRAFTS, "Drafts", 1u),
    place("sent", PlaceKind.SENT, "Sent"),
    place("archive", PlaceKind.ARCHIVE, "Archive", moveTo = "f2"),
    place("spam", PlaceKind.SPAM, "Spam", 12u),
    place("trash", PlaceKind.TRASH, "Trash"),
    place("all", PlaceKind.ALL, "All mail"),
    place("folder:f7", PlaceKind.FOLDER, "House", moveTo = "f7"),
    place("folder:f8", PlaceKind.FOLDER, "Garden", 2u, 1u, "f8"),
).map { it.copy(isActive = it.id == active) }

fun row(
    thread: String,
    who: String,
    subject: String,
    snippet: String,
    moment: String,
    initials: String = who.take(1),
    tone: UInt = 1u,
    count: UInt = 1u,
    isUnread: Boolean = false,
    isStarred: Boolean = false,
    hasFiles: Boolean = false,
    going: Going? = null,
    labels: List<LabelView> = emptyList(),
    draft: String? = null,
    of: String? = null,
    account: String = "1",
) = RowView(
    account, thread, who, initials, tone, subject, snippet, at(moment), count, isUnread, isStarred, hasFiles, going, labels, draft, of,
)

val rows = listOf(
    row("a", "Noor Haddad", "Keys for the house in Porto", "Hi Sam, the keys are in the box next to the door. The code is", "2026-12-14T09:41", "NH", 2u, 3u, isUnread = true, hasFiles = true, labels = listOf(trips)),
    row("b", "Example Power", "Your invoice for November", "The amount of 84.20 will be taken on December 21. You do not", "2026-12-14T08:02", "EP", 4u, isUnread = true, labels = listOf(invoices)),
    row("c", "me, Lee", "Saturday", "Shall we meet at ten? I bring the bread.", "2026-12-13T19:20", "L", 3u, 2u, isStarred = true),
    row("d", "Workshop team", "Notes from Thursday and what is next for the print shop in spring", "Thank you all for coming. Here is what we said about the", "2026-12-10T16:05", "WT", 5u),
    row("e", "City library", "Two books are due", "You can extend them once more on our site.", "2026-11-30T07:00", "CL", 0u),
)

fun mailbox(
    rows: List<RowView> = com.runovahq.mail.ui.rows,
    place: String = "inbox",
    can: Can = INBOX,
    change: MailboxView.() -> MailboxView = { this },
): MailboxView {
    val places = places(place)
    val active = places.first { it.isActive }
    return MailboxView(
        place, active.kind, active.title, places, listOf(invoices, trips), rows, hasMore = false, isUnreadOnly = false, can = can,
        isLoading = false, isRefreshing = false, isOffline = false, isCatchingUp = false,
    ).change()
}

fun mailView(
    accounts: List<AccountView> = listOf(sam, kim),
    signIn: SignInView? = null,
    mailbox: MailboxView? = if (accounts.isEmpty()) null else mailbox(),
    reader: ReaderView? = null,
    search: SearchView? = null,
    composer: ComposerView? = null,
    notice: NoticeView? = null,
    preferences: PreferencesView = PreferencesView(10u, false, emptyList()),
    push: PushView = push(),
) = MailView(accounts, mailbox, search, reader, composer, notice, preferences, push, signIn)

fun push(
    isOn: Boolean = false,
    states: List<PushState> = emptyList(),
    isBusy: Boolean = false,
    problem: String? = null,
    hasToken: Boolean = true,
) = PushView(
    isOn, if (isOn) "sam@runova.example" else null, isBusy, problem, hasToken,
    listOf(sam, kim).zip(states) { who, state ->
        PushAccountView(who.id, who.email, state, if (state == PushState.FAILED) "That is too many phones." else null)
    },
)

fun signIn(
    step: SignInStep,
    server: String = "mail.example.com",
    busy: Boolean = false,
    problem: String? = null,
    canCancel: Boolean = false,
) = SignInView(step, if (step == SignInStep.EMAIL) "" else "sam@example.com", server, busy, problem, canCancel)

val me = PersonView("Sam Reed", "sam@example.com", "SR", 0u, true)
val noor = PersonView("Noor Haddad", "noor@example.org", "NH", 2u, false)
val lee = PersonView("Lee", "lee@example.org", "L", 3u, false)

fun card(
    id: String, from: PersonView, snippet: String, moment: String, opens: Boolean = false, going: Going? = null,
    change: CardView.() -> CardView = { this },
) = CardView(
    id, from, if (from.isMe) "Noor" else "me, Lee", snippet, at(moment), isRead = true, isStarred = false, going = going,
    sendAt = null, problem = null, hasFiles = false, opens = opens,
).change()

fun reader(
    letters: List<CardView> = listOf(
        card("m1", me, "Hello Noor, where do we find the keys?", "2026-12-12T18:00"),
        card("m2", noor, "Hi Sam, the keys are in the box next to the door.", "2026-12-14T09:41", opens = true) { copy(hasFiles = true) },
    ),
    can: Can = INBOX,
    change: ReaderView.() -> ReaderView = { this },
) = ReaderView(
    "1", "a", "Keys for the house in Porto", listOf(trips), false, letters, 0u, "m2", can, false, null, null, "b",
).change()

val pdf = FileView(0, "House rules.pdf", "application/pdf", 248_000, FileKind.PDF)
val picture = FileView(1, "The door, seen from the street.jpg", "image/jpeg", 3_400_000, FileKind.IMAGE)

fun letter(id: String = "m2", change: LetterView.() -> LetterView = { this }) = LetterView(
    id, "Keys for the house in Porto", noor, listOf(me, lee), emptyList(), emptyList(), emptyList(), at("2026-12-14T09:41"),
    "Hi Sam, the keys are in the box next to the door.", isWhite = false, hasHiddenPictures = false, warning = null,
    files = emptyList(), failures = emptyList(), isDelivered = false,
).change()

fun plain(text: String) = Run(text, false, false, false, false, null)

fun rich(vararg lines: Line) = RichText(lines.toList())

fun line(text: String, kind: LineKind = LineKind.PLAIN) = Line(kind, if (text.isEmpty()) emptyList() else listOf(plain(text)))

val home = IdentityView("i1", "sam@example.com", "Sam Reed", true, rich(line("Sam")), false)
val office = IdentityView("i2", "office@example.com", "The office", false, rich(), true)

fun composer(change: ComposerView.() -> ComposerView = { this }) = ComposerView(
    "1", "d1", isLoading = false, from = "sam@example.com", identities = listOf(home), to = emptyList(), cc = emptyList(),
    bcc = emptyList(), subject = "", text = rich(line("")), revision = 0u, hasKept = false, hasQuote = false, files = emptyList(),
    takesFilesAlong = false, isAnswer = false, state = SaveState.NEW, problem = null, doubt = null,
).change()
