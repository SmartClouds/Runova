package com.runovahq.app.ui

import android.content.ClipboardManager
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.AgentState
import uniffi.runova_ffi.ChatBody
import uniffi.runova_ffi.ChatDiffLine
import uniffi.runova_ffi.ChatEntryView
import uniffi.runova_ffi.ChatPhase
import uniffi.runova_ffi.ChatTone
import uniffi.runova_ffi.ChatToolKind
import uniffi.runova_ffi.ChatToolState
import uniffi.runova_ffi.ChatToolView
import uniffi.runova_ffi.ChatView
import uniffi.runova_ffi.ChatWaitingView
import uniffi.runova_ffi.CursorView
import uniffi.runova_ffi.FrameView
import uniffi.runova_ffi.LineView
import uniffi.runova_ffi.RunView
import uniffi.runova_ffi.TerminalCopyView
import uniffi.runova_ffi.TerminalView
import uniffi.runova_ffi.TextBlock
import uniffi.runova_ffi.TextBlockKind
import uniffi.runova_ffi.TextSpan

@OptIn(ExperimentalRoborazziApi::class)
private val CHAT_SHOTS = RoborazziOptions(compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f))

private fun span(text: String, bold: Boolean = false, code: Boolean = false) = TextSpan(text, bold, false, code, false, null)

private fun block(kind: TextBlockKind, vararg spans: TextSpan, marker: String? = null) =
    TextBlock(kind, if (kind == TextBlockKind.LIST_ITEM) 1u else 0u, marker, spans.toList())

private fun you(key: String, text: String, images: UInt = 0u) = ChatEntryView(key, ChatBody.You(text, images), false, text)

private fun reply(key: String, text: String, starts: Boolean = false) =
    ChatEntryView(key, ChatBody.Reply(listOf(block(TextBlockKind.PARAGRAPH, span(text)))), starts, text)

private fun tool(
    key: String,
    kind: ChatToolKind,
    verb: String,
    title: String,
    state: ChatToolState = ChatToolState.DONE,
    output: String? = null,
    diff: List<ChatDiffLine> = emptyList(),
    copy: String = title,
) = ChatEntryView(key, ChatBody.Tool(ChatToolView(kind, verb, title, null, state, output, diff)), false, copy)

private const val CODE = "return sum * (1 - discount);"

private val conversation = listOf(
    you("1", "The total is wrong when a discount code is used. Can you fix it?", 1u),
    ChatEntryView("2", ChatBody.Thinking("The discount may be the price to pay."), true, "The discount may be the price to pay."),
    tool("3", ChatToolKind.READ, "Read", "total.ts"),
    tool(
        "4", ChatToolKind.EDIT, "Edited", "total.ts",
        diff = listOf(ChatDiffLine(false, "return sum * discount;"), ChatDiffLine(true, CODE)), copy = CODE,
    ),
    tool("5", ChatToolKind.SHELL, "Ran", "pnpm test", output = "Tests  35 passed (35)", copy = "pnpm test\n\nTests  35 passed (35)"),
    ChatEntryView(
        "6",
        ChatBody.Reply(
            listOf(
                block(TextBlockKind.PARAGRAPH, span("Fixed. The discount was used as the price to pay:")),
                block(TextBlockKind.CODE, span(CODE)),
                block(TextBlockKind.LIST_ITEM, span("All "), span("35 tests", bold = true), span(" pass"), marker = "\u2022"),
                block(TextBlockKind.LIST_ITEM, span("Only "), span("total.ts", code = true), span(" changed"), marker = "\u2022"),
            ),
        ),
        false,
        "Fixed. The discount was used as the price to pay:\n\n```ts\n$CODE\n```",
        endsReply = true,
    ),
)

private val frame = FrameView(
    40u, 2u, CursorView(1u, 0u),
    listOf(LineView(listOf(RunView("Welcome back, Sam", null, null, false, false, false, false, false)))),
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w393dp-h852dp-xxhdpi")
class TerminalChatTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val asked = mutableListOf<String>()
    private var shown by mutableStateOf(terminal())

    private fun chat(
        entries: List<ChatEntryView> = conversation,
        status: AgentState? = AgentState.IDLE,
        phase: ChatPhase = ChatPhase.READY,
        sent: List<ChatWaitingView> = emptyList(),
        earlier: Boolean = false,
        problem: String? = null,
    ) = ChatView(phase, "Claude Code", status, earlier, entries, sent, problem)

    private fun terminal(chat: ChatView? = null, canChat: Boolean = true, copying: TerminalCopyView? = null) =
        TerminalView("t1", "Fix the total", "Shop \u00b7 Claude Code", frame, false, false, null, emptyList(), null, canChat, chat, copying)

    private fun show(terminal: TerminalView, dark: Boolean = true) {
        shown = terminal
        val intents = AppIntents(
            terminalInput = { asked += "key $it" },
            composer = ComposerIntents(send = { asked += "send $it" }),
            showChat = { asked += "chat $it" },
            copyTerminal = { asked += "copy" },
            copyTerminalDone = { asked += "copied" },
            closeTerminal = { asked += "close" },
        )
        compose.setContent {
            RunovaTheme(dark = dark) {
                Box(Modifier.background(RunovaTheme.colors.card)) { TerminalScreen(shown, emptyList(), null, intents) }
            }
        }
    }

    private fun tap(name: String) = compose.onNodeWithContentDescription(name).performClick()

    private fun clipboard() =
        (compose.activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip?.getItemAt(0)?.text?.toString()

    @OptIn(ExperimentalRoborazziApi::class)
    private fun snapshot(name: String) {
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", CHAT_SHOTS)
    }

    // ---- Switching ----

    @Test
    fun aCliSwitchesToAChatAndBack() {
        show(terminal())
        compose.onNodeWithText("CLI").assertIsSelected()

        compose.onNodeWithText("Chat").performClick()
        shown = terminal(chat())
        compose.waitForIdle()
        compose.onNodeWithText("Chat").assertIsSelected()
        compose.onNodeWithText("Welcome back, Sam").assertDoesNotExist()
        compose.onNodeWithText("CLI").performClick()

        assertEquals(listOf("chat true", "chat false"), asked)
    }

    @Test
    fun aPlainTerminalHasNothingToSwitch() {
        show(terminal(canChat = false))

        compose.onNodeWithText("Chat").assertDoesNotExist()
        compose.onNodeWithText("Welcome back, Sam").assertExists()
    }

    // ---- The chat ----

    @Test
    fun theChatReadsAsAConversation() {
        show(terminal(chat()))

        compose.onNodeWithText("Fixed. The discount was used as the price to pay:").assertExists()
        // The terminal's keys and text size are for the terminal.
        compose.onNodeWithText("Esc").assertDoesNotExist()
        compose.onNodeWithContentDescription("Text size").assertDoesNotExist()
        snapshot("chat")
    }

    @Test
    fun theChatInTheLight() {
        show(terminal(chat()), dark = false)
        snapshot("chat-light")
    }

    @Test
    fun aMessageIsSentFromTheChat() {
        show(terminal(chat()))

        compose.onNode(hasSetTextAction()).performTextInput("and the tests")
        tap("Send")

        assertEquals(listOf("send and the tests"), asked)
    }

    @Test
    fun aMessageOnItsWaySaysSo() {
        show(terminal(chat(status = AgentState.WORKING, sent = listOf(ChatWaitingView("s1", "then commit", 1u)))))

        compose.onNodeWithText("then commit").assertExists()
        compose.onNodeWithText("Queued").assertExists()
        snapshot("chat-working")

        shown = terminal(chat(sent = listOf(ChatWaitingView("s1", "then commit", 0u))))
        compose.waitForIdle()
        compose.onNodeWithText("Sending").assertExists()
    }

    @Test
    fun workUnderWayCanBeStopped() {
        show(terminal(chat(status = AgentState.WORKING)))

        compose.onNodeWithText("Stop").performClick()

        assertEquals(listOf("key \u001b"), asked)
    }

    @Test
    fun aQuestionIsAnsweredOrLookedAtInTheCli() {
        show(terminal(chat(status = AgentState.NEEDS_INPUT)))
        compose.onNodeWithText("Claude Code is asking you something").assertExists()
        snapshot("chat-question")

        compose.onNodeWithText("Allow").performClick()
        compose.onNodeWithText("Deny").performClick()
        compose.onNodeWithText("See it in the CLI").performClick()

        assertEquals(listOf("key \r", "key \u001b", "chat false"), asked)
    }

    @Test
    fun aToolOpensToShowWhatItDid() {
        show(terminal(chat()))
        compose.onNodeWithText("Tests  35 passed (35)").assertDoesNotExist()

        tap("Ran pnpm test")
        compose.onNodeWithText("Tests  35 passed (35)").assertExists()
        tap("Edited total.ts")
        compose.onNodeWithText("return sum * discount;", substring = true).assertExists()
        snapshot("chat-tools")
        tap("Ran pnpm test")
        compose.onNodeWithText("Tests  35 passed (35)").assertDoesNotExist()
    }

    @Test
    fun aChatWithNothingInItInvitesTheFirstMessage() {
        show(terminal(chat(entries = emptyList(), phase = ChatPhase.WAITING)))

        compose.onNodeWithText("What should we build?").assertExists()
        snapshot("chat-empty")
    }

    @Test
    fun aChatThatStoppedLeadsToTheCli() {
        show(terminal(chat(problem = "This chat stopped. The terminal still has everything.")))

        compose.onNodeWithText("This chat stopped. The terminal still has everything.").assertExists()
        compose.onNodeWithText("Show the CLI").performClick()

        assertEquals(listOf("chat false"), asked)
    }

    @Test
    fun aNewMessageComesIntoViewUnlessSomeoneIsReadingFurtherUp() {
        val long = List(40) { reply("r$it", "part $it") }
        show(terminal(chat(long)))
        compose.onNodeWithText("part 39").assertExists()

        shown = terminal(chat(long + reply("new", "the newest")))
        compose.waitForIdle()
        compose.onNodeWithText("the newest").assertExists()

        compose.onNodeWithContentDescription("Conversation").performTouchInput {
            down(center)
            moveBy(androidx.compose.ui.geometry.Offset(0f, 900f))
            up()
        }
        compose.waitForIdle()
        shown = terminal(chat(long + reply("new", "the newest") + reply("later", "even newer")))
        compose.waitForIdle()
        compose.onNodeWithText("even newer").assertDoesNotExist()
        compose.onNodeWithText("Jump to latest").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("even newer").assertExists()
    }

    @Test
    fun aLongConversationSaysThereIsMore() {
        show(terminal(chat(listOf(reply("a", "hello", true)), earlier = true)))

        compose.onNodeWithText("Earlier messages are in the CLI on your computer.").assertExists()
    }

    @Test
    fun aNoticeStandsOnItsOwn() {
        show(terminal(chat(listOf(ChatEntryView("n", ChatBody.Notice("Interrupted", ChatTone.WARNING), false, "Interrupted")))))

        compose.onNodeWithText("Interrupted").assertExists()
    }

    // ---- Copying ----

    @Test
    fun aMessageAReplyAndItsCodeAreCopiedWithOneTap() {
        show(terminal(chat()))

        tap("Copy reply")
        assertEquals(conversation[5].copy, clipboard())
        compose.onNodeWithText("Copied").assertExists()

        tap("Copy code")
        assertEquals(CODE, clipboard())

        compose.onNodeWithContentDescription("Conversation").performScrollToIndex(5)
        tap("Copy your message")
        assertEquals("The total is wrong when a discount code is used. Can you fix it?", clipboard())
    }

    @Test
    fun whatAToolPrintedIsCopied() {
        show(terminal(chat()))
        tap("Ran pnpm test")

        tap("Copy output")

        assertEquals("pnpm test\n\nTests  35 passed (35)", clipboard())
    }

    @Test
    fun theTerminalsTextIsPickedFromThePageOrByHoldingIt() {
        show(terminal())

        tap("Copy text")
        compose.onNodeWithContentDescription("Terminal screen").performTouchInput { longClick() }

        assertEquals(listOf("copy", "copy"), asked)
    }

    private fun texts(view: View): List<TextView> = when (view) {
        is TextView -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { texts(view.getChildAt(it)) }
        else -> emptyList()
    }

    @Test
    fun allOfTheTerminalsTextCanBeSelectedOrCopiedAtOnce() {
        val text = (1..200).joinToString("\n") { "line $it of what the build printed" }
        show(terminal(copying = TerminalCopyView(text, text.indexOf("line 120").toUInt())))
        compose.waitForIdle()

        val field = texts(compose.activity.window.decorView).single()
        assertEquals(text, field.text.toString())
        assertTrue(field.isTextSelectable)
        // It opens where the terminal was, not at the start of its history.
        val scroller = field.parent as View
        val top = field.layout.getLineForVertical(scroller.scrollY)
        assertEquals("line 120 is at the top", 119, top)
        snapshot("terminal-copy")

        compose.onNodeWithText("Copy all").performClick()
        assertEquals(text, clipboard())
        compose.onNodeWithText("Copied").assertExists()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertEquals(listOf("copied"), asked)
    }

    @Test
    fun everyPartToCopyHasAName() {
        show(terminal(chat()))
        compose.onAllNodesWithContentDescription("Copy reply").onFirst().assertExists()
    }
}
