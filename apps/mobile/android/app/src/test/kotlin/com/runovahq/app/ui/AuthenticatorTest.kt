package com.runovahq.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.longClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.AddCodeItem
import uniffi.runova_ffi.AddCodesView
import uniffi.runova_ffi.CodeConflictView
import uniffi.runova_ffi.CodeDetailView
import uniffi.runova_ffi.CodeGroupState
import uniffi.runova_ffi.CodeGroupView
import uniffi.runova_ffi.CodeRef
import uniffi.runova_ffi.CodeRowView
import uniffi.runova_ffi.CodeTargetView
import uniffi.runova_ffi.CodesIntent
import uniffi.runova_ffi.CodesScreen
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.Section
import uniffi.runova_ffi.RevealedCodeKeyView
import uniffi.runova_ffi.SetUpCodesView
import uniffi.runova_ffi.UnlockCodesView

/** The Codes page on Android (E184): live codes, adding them, one code's sheet, and keys. */

private const val NOW = 1_800_000_000_000L
private const val MINE = 7L
private const val TEAM = 8L

private fun code(
    id: String,
    issuer: String,
    account: String,
    code: String,
    secondsLeft: Int = 12,
    scope: Long = MINE,
    tint: UInt = 0u,
    favorite: Boolean = false,
    next: String? = "654321",
    hotp: Boolean = false,
    broken: Boolean = false,
    digits: UInt = 6u,
) = CodeRowView(
    id = id,
    scopeId = scope,
    issuer = issuer,
    account = account,
    initial = issuer.take(1).uppercase(),
    tint = tint,
    code = code,
    nextCode = if (hotp) null else next,
    hotp = hotp,
    period = 30u,
    validUntilMs = if (hotp) null else NOW + secondsLeft * 1000L,
    digits = digits,
    favorite = favorite,
    broken = broken,
)

private val github = code("a", "GitHub", "octocat", "123456", favorite = true)
private val cloudflare = code("b", "Cloudflare", "sam@example.com", "802113", secondsLeft = 4, tint = 3u)
private val bank = code("c", "Bank", "sam", "449021", hotp = true, tint = 5u)
private val figma = code("d", "Figma", "design@example.com", "11447602", scope = TEAM, tint = 2u, digits = 8u)

private fun mine(vararg rows: CodeRowView, state: CodeGroupState = CodeGroupState.OPEN, waiting: UInt = 0u) =
    CodeGroupView(MINE, "Mine", false, true, state, waiting, rows.toList())

private fun team(vararg rows: CodeRowView, canWrite: Boolean = true, state: CodeGroupState = CodeGroupState.OPEN, waiting: UInt = 0u) =
    CodeGroupView(TEAM, "Design team", true, canWrite, state, waiting, rows.toList())

/** Just one code, so a sheet over it names nothing twice. */
private val single = CodesScreen(onShow = true, groups = listOf(CodeGroupView(MINE, "Mine", false, true, CodeGroupState.OPEN, 0u, listOf(github))))

private val listed = CodesScreen(
    onShow = true,
    groups = listOf(mine(github, cloudflare, bank), team(figma)),
    syncLine = "Synced just now",
)

private val targets = listOf(CodeTargetView(MINE, "Mine", false), CodeTargetView(TEAM, "Design team", true))

private val detail = CodeDetailView(
    id = "a",
    scopeId = MINE,
    issuer = "GitHub",
    account = "octocat",
    place = "Mine",
    hotp = false,
    favorite = true,
    canEdit = true,
    moveTo = listOf(CodeTargetView(TEAM, "Design team", true)),
    hasPassword = false,
)

private val WORDS =
    "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title"
        .split(" ")

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class AuthenticatorTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private val asked = mutableListOf<CodesIntent>()
    private val copied = mutableListOf<CodeRowView>()
    private var screen by mutableStateOf(listed)
    private var tab by mutableStateOf("vault")
    private var scans = 0
    private var pictures = 0

    private fun show(codes: CodesScreen, dark: Boolean = true) {
        screen = codes
        val intents = CodesIntents(
            act = { asked += it },
            copy = { copied += it },
            pickPicture = { pictures++ },
        )
        compose.setContent {
            CompositionLocalProvider(LocalMotion provides false, LocalCodeClock provides { NOW }) {
                RunovaTheme(dark) {
                    AppRoot(appView(codes = screen), tab, { tab = it }, AppIntents(codes = intents))
                }
            }
        }
    }

    private fun snapshot(name: String) {
        compose.waitForIdle()
        compose.onRoot().captureRoboImage(
            "src/test/snapshots/$name.png",
            RoborazziOptions(compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f)),
        )
    }

    /** Scrolls to it first when it sits in something that scrolls. */
    private fun tap(text: String) {
        val node = compose.onNodeWithText(text)
        runCatching { node.performScrollTo() }
        node.performClick()
    }
    private fun tapLabel(label: String) = compose.onNodeWithContentDescription(label).performClick()

    // ---- The list ----

    @Test
    fun theVaultTabShowsEachCodeGroupedAndReadyToRead() {
        show(listed)

        compose.onNodeWithText("Synced just now").assertExists()
        compose.onNodeWithText("123 456").assertExists()
        compose.onNodeWithText("1144 7602").assertExists()
        compose.onNodeWithText("Design team").assertExists()
        compose.onNodeWithContentDescription("GitHub code 1 2 3 4 5 6, 12 seconds left").assertExists()
        snapshot("codes-list")
    }

    @Test
    fun theListInLight() {
        show(listed, dark = false)
        snapshot("codes-list-light")
    }

    @Test
    fun tappingACodeCopiesItAndSaysSo() {
        show(listed)

        tap("123 456")

        assertEquals(listOf(github), copied)
        assertEquals(listOf<CodesIntent>(CodesIntent.Copied(MINE, "a")), asked)
        compose.onNodeWithText("Copied").assertExists()
    }

    @Test
    fun theNextCodeShowsOnlyWhenThisOneIsAboutToEnd() {
        show(listed)

        // Cloudflare's ends in 4 seconds, GitHub's in 12.
        compose.onNodeWithText("Next 654 321", useUnmergedTree = true).assertExists()
        compose.onNodeWithContentDescription("Cloudflare code 8 0 2 1 1 3, 4 seconds left").assertExists()
        assertEquals(1, compose.onAllNodes(androidx.compose.ui.test.hasText("Next 654 321")).fetchSemanticsNodes().size)
    }

    @Test
    fun aLongPressOrItsButtonOpensTheCodesSheet() {
        show(listed)

        compose.onNodeWithText("123 456").performTouchInput { longClick() }
        tapLabel("More about Cloudflare")

        assertEquals(
            listOf<CodesIntent>(CodesIntent.Open(MINE, "a"), CodesIntent.Open(MINE, "b")),
            asked,
        )
    }

    @Test
    fun aCounterCodeHasANextButtonAndNoRing() {
        show(listed)

        tapLabel("Next code for Bank")

        assertEquals(listOf<CodesIntent>(CodesIntent.Next(MINE, "c")), asked)
        compose.onNodeWithContentDescription("Bank code 4 4 9 0 2 1").assertExists()
    }

    @Test
    fun aKeyThatDoesNotReadSaysSo() {
        show(CodesScreen(onShow = true, groups = listOf(mine(code("x", "Old site", "me", "", broken = true)))))

        compose.onNodeWithText("This key can't be read.").assertExists()
    }

    @Test
    fun searchingAsksTheCore() {
        show(listed)

        compose.onNodeWithText("Search codes").performTextInput("git")

        assertTrue(asked.contains(CodesIntent.Search("git")))
    }

    @Test
    fun aFarOffClockAndChangesMadeTwiceAreSaid() {
        show(
            listed.copy(
                clockWarning = "Your phone's clock is 2 minutes off, so codes may be refused.",
                conflicts = listOf(CodeConflictView(MINE, "a", "GitHub", false, true)),
            ),
        )

        compose.onNodeWithText("Your phone's clock is 2 minutes off, so codes may be refused.").assertExists()
        compose.onNodeWithText("GitHub changed here and on another device").assertExists()
        snapshot("codes-conflict")
        tap("Keep mine")
        tap("Take theirs")

        assertEquals(
            listOf<CodesIntent>(CodesIntent.KeepMine(MINE, "a"), CodesIntent.TakeTheirs(MINE, "a")),
            asked,
        )
    }

    @Test
    fun offlineTheCodesStillShow() {
        show(listed.copy(offline = true, syncLine = "Offline. Codes still work."))

        compose.onNodeWithText("Offline. Codes still work.").assertExists()
        compose.onNodeWithText("123 456").assertExists()
    }

    // ---- Adding ----

    @Test
    fun withNothingYetThePageOffersEveryWayToAdd() {
        show(CodesScreen(onShow = true, groups = listOf(mine())))

        compose.onNodeWithText("Add your first code").assertExists()
        compose.onNodeWithText("Moving from Google Authenticator?", substring = true).assertExists()
        snapshot("codes-empty")
        tap("From a picture")
        tap("Type the key")
        compose.onNodeWithText("Site or app").assertIsDisplayed()

        assertEquals(1, pictures)
    }

    @Test
    fun theEmptyPageInLight() {
        show(CodesScreen(onShow = true, groups = listOf(mine())), dark = false)
        snapshot("codes-empty-light")
    }

    @Test
    fun aTypedKeyGoesToTheCoreWithItsSettings() {
        show(listed)

        tapLabel("Add a code")
        tap("Type the key")
        compose.onNodeWithText("Site or app").performTextInput("Example")
        compose.onNodeWithText("Account or email").performTextInput("alice")
        compose.onNodeWithText("Key").performTextInput("JBSW Y3DP EHPK 3PXP")
        tap("Advanced")
        tap("8 digits")
        tap("60 s")
        tap("SHA-256")
        snapshot("codes-type")
        tap("Add")

        assertEquals(
            CodesIntent.Type("Example", "alice", "JBSW Y3DP EHPK 3PXP", false, 8u, 60u, "SHA256"),
            asked.last(),
        )
    }

    @Test
    fun whatWasReadIsCheckedAgainstTheSiteBeforeItIsSaved() {
        show(
            single.copy(
                adding = AddCodesView(
                    items = listOf(
                        AddCodeItem("Example", "alice@example.com", "287082", false, false),
                        AddCodeItem("GitHub", "octocat", "123456", false, true),
                    ),
                    skipped = 1u,
                    targets = targets,
                    target = MINE,
                ),
            ),
        )

        compose.onNodeWithText("Add 2 codes").assertExists()
        compose.onNodeWithText("287 082").assertExists()
        compose.onNodeWithText("Already saved").assertExists()
        compose.onNodeWithText("1 code in the export can't be used here.").assertExists()
        snapshot("codes-add")
        tap("Design team")
        tap("Save")

        assertEquals(
            listOf<CodesIntent>(CodesIntent.ChooseTarget(TEAM), CodesIntent.SaveAdding),
            asked,
        )
    }

    @Test
    fun theAddSheetInLight() {
        show(
            single.copy(
                adding = AddCodesView(
                    listOf(AddCodeItem("Example", "alice@example.com", "287082", false, false)),
                    0u,
                    targets,
                    MINE,
                ),
            ),
            dark = false,
        )
        snapshot("codes-add-light")
    }

    // ---- One code ----

    @Test
    fun theCodesSheetRenamesSharesShowsTheKeyAndDeletes() {
        show(single.copy(detail = detail))

        compose.onNodeWithText("In Mine").assertExists()
        snapshot("codes-detail")
        tap("Share with Design team")
        tap("Show the key")
        tap("Delete")

        assertEquals(
            listOf<CodesIntent>(
                CodesIntent.Move(MINE, "a", TEAM),
                CodesIntent.Reveal(MINE, "a"),
                CodesIntent.Delete(MINE, "a"),
            ),
            asked,
        )
    }

    @Test
    fun aRenameIsSentOnlyWhenSaved() {
        show(single.copy(detail = detail))

        compose.onNodeWithContentDescription("Name").performTextInput(" work")
        tap("Save changes")

        assertEquals(CodesIntent.Rename(MINE, "a", "GitHub work", "octocat"), asked.single())
    }

    @Test
    fun aTeamsViewerSeesTheCodeButChangesNothing() {
        show(single.copy(detail = detail.copy(scopeId = TEAM, place = "Design team", canEdit = false, moveTo = emptyList())))

        compose.onNodeWithText("You can see this team's codes but not change them.").assertExists()
        compose.onNodeWithText("Delete").assertDoesNotExist()
        compose.onNodeWithText("Save changes").assertDoesNotExist()
    }

    @Test
    fun theKeyShowsWithItsCodeForAnotherAppAndHides() {
        show(
            single.copy(
                detail = detail,
                revealed = RevealedCodeKeyView(
                    "a", MINE, "GitHub", "octocat", "JBSW Y3DP EHPK 3PXP",
                    "otpauth://totp/GitHub:octocat?secret=JBSWY3DPEHPK3PXP&issuer=GitHub",
                ),
            ),
        )

        compose.onNodeWithText("JBSW Y3DP EHPK 3PXP").assertExists()
        compose.onNodeWithContentDescription("QR code of the key").assertExists()
        snapshot("codes-key")
        tap("Hide the key")

        assertEquals(listOf<CodesIntent>(CodesIntent.HideKey), asked)
    }

    @Test
    fun deletingAsksFirstAndSaysWhatGoesWithIt() {
        show(single.copy(detail = detail.copy(hasPassword = true), confirmDelete = CodeRef(MINE, "a")))

        compose.onNodeWithText("Delete GitHub?").assertExists()
        compose.onNodeWithText("The password saved with it goes too.", substring = true).assertExists()
        tap("Keep it")

        assertEquals(listOf<CodesIntent>(CodesIntent.DeleteAnswer(false)), asked)
    }

    // ---- Keys ----

    @Test
    fun aLockedGroupAsksForItsPassphrase() {
        show(
            CodesScreen(
                onShow = true,
                groups = listOf(mine(state = CodeGroupState.NEEDS_KEY, waiting = 3u), team(state = CodeGroupState.NEEDS_KEY, waiting = 1u)),
            ),
        )

        compose.onNodeWithText("Type your passphrase once to bring 3 codes to this phone.").assertExists()
        snapshot("codes-locked")
        tapLabel("Unlock Mine")
        tapLabel("Unlock Design team")

        assertEquals(
            listOf<CodesIntent>(CodesIntent.AskUnlock(MINE), CodesIntent.AskUnlock(TEAM)),
            asked,
        )
    }

    @Test
    fun theLockedPageInLight() {
        show(CodesScreen(onShow = true, groups = listOf(mine(state = CodeGroupState.NEEDS_KEY, waiting = 3u))), dark = false)
        snapshot("codes-locked-light")
    }

    @Test
    fun theUnlockSheetSendsWhatWasTyped() {
        show(single.copy(unlock = UnlockCodesView(MINE, "Mine", false, false, "That passphrase doesn't open these codes.")))

        compose.onNodeWithText("That passphrase doesn't open these codes.").assertExists()
        compose.onNodeWithText("Passphrase or recovery phrase").performTextInput("violet lantern orbit 42")
        snapshot("codes-unlock")
        tap("Unlock")

        assertEquals(listOf<CodesIntent>(CodesIntent.Unlock("violet lantern orbit 42")), asked)
    }

    @Test
    fun anAccountWithNoKeySetsOneUpAndShowsItsPhraseOnce() {
        show(CodesScreen(onShow = true, groups = listOf(mine(state = CodeGroupState.NO_KEY_YET))))

        tap("Set up encryption")
        assertEquals(listOf<CodesIntent>(CodesIntent.AskSetUp), asked)

        screen = screen.copy(setUp = SetUpCodesView(false, null, emptyList()))
        compose.onNodeWithText("Passphrase").performTextInput("violet lantern orbit 42")
        compose.onNodeWithText("Type it again").performTextInput("violet lantern orbit 42")
        tap("Set up")
        assertEquals(CodesIntent.SetUp("violet lantern orbit 42", "violet lantern orbit 42"), asked.last())

        screen = screen.copy(setUp = SetUpCodesView(false, null, WORDS))
        compose.onNodeWithContentDescription("Word 24, title").assertExists()
        snapshot("codes-phrase")
        tap("I wrote it down")
        assertEquals(CodesIntent.SetUpDone, asked.last())
    }

    @Test
    fun aPictureOfACodeIsReadOnThePhone() {
        val link = "otpauth://totp/GitHub:octocat?secret=JBSWY3DPEHPK3PXP&issuer=GitHub"
        val size = 300
        val matrix = QRCodeWriter().encode(link, BarcodeFormat.QR_CODE, size, size)
        val pixels = IntArray(size * size) { if (matrix[it % size, it / size]) 0xFF000000.toInt() else 0xFFFFFFFF.toInt() }

        assertEquals(link, readQrPicture(pixels, size, size))
        assertEquals(null, readQrPicture(IntArray(size * size) { 0xFFFFFFFF.toInt() }, size, size))
    }

    @Test
    fun aComputersVaultPageOpensOnPasswordsAndHasTheCodesBeside() {
        val opened = mutableListOf<Section?>()
        val connected = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, "483921", true, null)
        screen = listed
        compose.setContent {
            CompositionLocalProvider(LocalMotion provides false, LocalCodeClock provides { NOW }) {
                RunovaTheme(true) {
                    AppRoot(
                        appView(connection = connected, codes = screen),
                        "vault",
                        {},
                        AppIntents(codes = CodesIntents(act = { asked += it }), openSection = { opened += it }),
                    )
                }
            }
        }

        assertEquals(Section.VAULT, opened.last())
        compose.onNodeWithText("123 456").assertDoesNotExist()
        tap("Codes")
        compose.waitForIdle()
        assertEquals(Section.CODES, opened.last())
        compose.onNodeWithText("123 456").assertExists()
        snapshot("codes-on-a-computer")
    }

    // ---- The tab and the back key ----

    @Test
    fun theVaultTabSitsBetweenBoardsAndMonitors() {
        assertEquals(listOf("systems", "boards", "vault", "monitors", "inbox", "account"), AppTabs.map { it.id })
    }

    @Test
    fun theKeyClosesTheCodesSheetThenGoesBackToTheFirstTab() {
        show(single.copy(detail = detail))

        compose.pressBack()
        assertEquals(listOf<CodesIntent>(CodesIntent.CloseDetail), asked)

        screen = listed
        compose.waitForIdle()
        compose.pressBack()
        assertEquals("systems", tab)
        assertFalse(scans > 0)
    }
}
