//! A CLI's conversation as a chat on the phone, and copying text out of a terminal.

mod common;

use common::{World, connected, connected_demo};
use runova_ffi::boards::markdown::TextBlockKind;
use runova_ffi::chat_view::{
    ChatBody, ChatPhase, ChatToolKind, ChatToolState, ChatView, ChatWaitingView,
};
use runova_ffi::view::{AgentState, AppView};
use serde_json::{Value, json};
use std::time::Duration;

const FOLLOW: &str = "terminals.follow";
const CHAT: &str = "terminals.chat";

fn terminals() -> Value {
    json!([
        {"sessionId": "t1", "title": "Claude", "projectId": null, "cliId": "claude-code", "status": "idle", "createdAt": 5, "chat": true},
        {"sessionId": "t2", "title": "Terminal", "projectId": null, "cliId": null, "status": null, "createdAt": 6, "chat": false},
        // As a computer with an older Runova lists it.
        {"sessionId": "t3", "title": "Codex", "projectId": null, "cliId": "codex-cli", "status": "idle", "createdAt": 7},
    ])
}

async fn open(world: &World, id: &str) {
    world.computer.answer("terminals.list", terminals());
    world.computer.answer("terminals.write", Value::Null);
    world.engine.load_terminals();
    world.until(|v| v.terminals.len() == 3, "the list").await;
    world.engine.open_terminal(id.into());
    world
        .until(
            |_| world.computer.subscription(FOLLOW).is_some(),
            "following",
        )
        .await;
    world.computer.event(
        FOLLOW,
        json!({"snapshot": {"data": "\u{1b}[?2004h\u{1b}[2J\u{1b}[Hready", "cols": 40, "rows": 5}}),
    );
}

fn chat(view: &AppView) -> Option<&ChatView> {
    view.terminal.as_ref()?.chat.as_ref()
}

fn user(key: &str, text: &str) -> Value {
    json!({"key": key, "kind": "user", "text": text})
}

fn reply(key: &str, text: &str) -> Value {
    json!({"key": key, "kind": "assistant", "text": text})
}

fn event(seq: u64, reset: bool, status: &str, items: Value) -> Value {
    json!({"seq": seq, "reset": reset, "waiting": false, "status": status, "earlier": false, "items": items})
}

/// In the chat, with one message and its answer.
async fn in_chat() -> World {
    let world = connected().await;
    open(&world, "t1").await;
    world.engine.terminal_show_chat(true);
    world
        .until(|_| world.computer.subscription(CHAT).is_some(), "the chat")
        .await;
    world.computer.event(
        CHAT,
        event(
            0,
            true,
            "idle",
            json!([user("a", "fix it"), reply("b", "Done.")]),
        ),
    );
    world
        .until(
            |v| chat(v).is_some_and(|c| c.entries.len() == 2),
            "the conversation",
        )
        .await;
    world
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cli_that_can_be_a_chat_says_so_and_any_other_does_not() {
    let world = connected().await;
    open(&world, "t1").await;
    let can = |view: &AppView| {
        view.terminal
            .as_ref()
            .map(|t| (t.can_chat, t.chat.is_some()))
    };

    assert_eq!(can(&world.latest().unwrap()), Some((true, false)));
    for id in ["t2", "t3"] {
        world.engine.open_terminal(id.into());
        let view = world
            .until(
                |v| v.terminal.as_ref().is_some_and(|t| t.session_id == id),
                "another",
            )
            .await;
        assert_eq!(can(&view), Some((false, false)));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_chat_shows_the_conversation() {
    let world = connected().await;
    open(&world, "t1").await;

    world.engine.terminal_show_chat(true);
    let view = world.until(|v| chat(v).is_some(), "the chat").await;
    assert_eq!(chat(&view).unwrap().phase, ChatPhase::Loading);
    assert_eq!(chat(&view).unwrap().cli_name, "Claude Code");
    world
        .until(|_| world.computer.subscription(CHAT).is_some(), "asked for")
        .await;
    assert_eq!(
        world.computer.params_of(CHAT),
        vec![Some(json!({"sessionId": "t1"}))]
    );

    world.computer.event(
        CHAT,
        event(
            0,
            true,
            "working",
            json!([
                user("a", "fix the **total**"),
                {"key": "t", "kind": "thinking", "text": "Look at the cart."},
                reply("b", "Look at `total`:\n\n```ts\nlet a = 1;\nlet b = 2;\n```"),
                {"key": "n", "kind": "notice", "text": "Interrupted", "tone": "warning"},
                reply("c", "Going on."),
                {"key": "x", "kind": "hologram", "text": "from a newer computer"},
            ]),
        ),
    );
    let view = world
        .until(
            |v| chat(v).is_some_and(|c| c.phase == ChatPhase::Ready),
            "ready",
        )
        .await;

    let chat = chat(&view).unwrap();
    assert_eq!(chat.status, Some(AgentState::Working));
    let keys: Vec<&str> = chat.entries.iter().map(|e| e.key.as_str()).collect();
    assert_eq!(keys, ["a", "t", "b", "n", "c"]);
    // What a person wrote stays as it was written, and only the first part of a reply has the mark.
    assert_eq!(
        chat.entries[0].body,
        ChatBody::You {
            text: "fix the **total**".into(),
            images: 0
        }
    );
    let marks: Vec<bool> = chat.entries.iter().map(|e| e.starts_reply).collect();
    assert_eq!(marks, [false, true, false, false, true]);
    let ends: Vec<bool> = chat.entries.iter().map(|e| e.ends_reply).collect();
    assert_eq!(ends, [false, false, true, false, true]);
    let ChatBody::Reply { blocks } = &chat.entries[2].body else {
        panic!("a reply: {:?}", chat.entries[2]);
    };
    assert_eq!(blocks[1].kind, TextBlockKind::Code);
    assert_eq!(blocks[1].spans[0].text, "let a = 1;\nlet b = 2;");
    // Copied as it was written, so it can be pasted where markdown is read.
    assert!(chat.entries[2].copy.starts_with("Look at `total`:"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_table_in_a_reply_keeps_its_columns() {
    let world = in_chat().await;

    world.computer.event(
        CHAT,
        event(
            1,
            false,
            "idle",
            json!([reply("t", "Sizes:\n\n| File | Lines |\n|---|---|\n| `a.ts` | 12 |\n| longer.ts | 3 |\n\nThat is all.")]),
        ),
    );
    let view = world
        .until(
            |v| chat(v).is_some_and(|c| c.entries.len() == 3),
            "the table",
        )
        .await;

    let ChatBody::Reply { blocks } = &chat(&view).unwrap().entries[2].body else {
        panic!("a reply");
    };
    assert_eq!(blocks.len(), 3, "{blocks:?}");
    assert_eq!(blocks[1].kind, TextBlockKind::Code);
    assert_eq!(
        blocks[1].spans[0].text,
        "File       Lines\n\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}  \u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\na.ts       12\nlonger.ts  3"
    );
    assert_eq!(blocks[2].spans[0].text, "That is all.");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_tool_shows_what_it_did_and_is_updated_in_place() {
    let world = in_chat().await;
    let tool = |status: &str, output: Value| {
        json!({"key": "t1", "kind": "tool", "text": "", "tool": {
            "kind": "shell", "title": "Run the tests", "detail": "pnpm test",
            "status": status, "output": output, "edit": null}})
    };

    world.computer.event(
        CHAT,
        event(1, false, "working", json!([tool("running", Value::Null)])),
    );
    world.computer.event(
        CHAT,
        event(
            2,
            false,
            "working",
            json!([
                tool("ok", json!("35 passed")),
                {"key": "t2", "kind": "tool", "text": "", "tool": {
                    "kind": "edit", "title": "cart.ts", "detail": "/shop/cart.ts", "status": "error",
                    "output": "No match", "edit": {"before": "a\nb", "after": "c"}}},
            ]),
        ),
    );
    let view = world
        .until(
            |v| chat(v).is_some_and(|c| c.entries.len() == 4),
            "both tools",
        )
        .await;

    let entries = &chat(&view).unwrap().entries;
    let ChatBody::Tool { tool } = &entries[2].body else {
        panic!("a tool");
    };
    assert_eq!(
        (tool.kind, tool.state, tool.verb.as_str()),
        (ChatToolKind::Shell, ChatToolState::Done, "Ran")
    );
    assert_eq!(tool.detail.as_deref(), Some("pnpm test"));
    assert_eq!(entries[2].copy, "pnpm test\n\n35 passed");
    let ChatBody::Tool { tool } = &entries[3].body else {
        panic!("a tool");
    };
    assert_eq!(tool.state, ChatToolState::Failed);
    let diff: Vec<(bool, &str)> = tool
        .diff
        .iter()
        .map(|l| (l.added, l.text.as_str()))
        .collect();
    assert_eq!(diff, [(false, "a"), (false, "b"), (true, "c")]);
    assert_eq!(entries[3].copy, "c");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cli_that_has_written_nothing_yet_is_waited_for() {
    let world = connected().await;
    open(&world, "t1").await;
    world.engine.terminal_show_chat(true);
    world
        .until(|_| world.computer.subscription(CHAT).is_some(), "asked for")
        .await;

    world.computer.event(
        CHAT,
        json!({"seq": 0, "reset": true, "waiting": true, "status": "idle", "earlier": false, "items": []}),
    );
    world
        .until(
            |v| chat(v).is_some_and(|c| c.phase == ChatPhase::Waiting),
            "waiting",
        )
        .await;
    // Claude Code writes nothing down before its first message, which is sent from here.
    world.engine.terminal_send("hello".into());
    world
        .until(|v| chat(v).is_some_and(|c| c.sent.len() == 1), "on its way")
        .await;
    world
        .computer
        .event(CHAT, event(1, true, "working", json!([user("a", "hello")])));

    let view = world
        .until(
            |v| chat(v).is_some_and(|c| c.phase == ChatPhase::Ready),
            "ready",
        )
        .await;
    assert_eq!(chat(&view).unwrap().sent, []);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_shows_at_once_until_the_cli_has_it() {
    let world = in_chat().await;

    world.engine.terminal_send("and the tests".into());
    world.engine.terminal_send("then commit".into());
    let view = world
        .until(|v| chat(v).is_some_and(|c| c.sent.len() == 2), "both")
        .await;
    assert_eq!(
        chat(&view).unwrap().sent[0],
        ChatWaitingView {
            key: "sent-1".into(),
            text: "and the tests".into(),
            files: 0
        }
    );
    assert_eq!(
        world.computer.params_of("terminals.write")[0],
        Some(json!({"sessionId": "t1", "data": "and the tests\r"}))
    );

    world.computer.event(
        CHAT,
        event(1, false, "working", json!([user("c", "and the tests")])),
    );
    let view = world
        .until(|v| chat(v).is_some_and(|c| c.sent.len() == 1), "one left")
        .await;
    assert_eq!(chat(&view).unwrap().sent[0].text, "then commit");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_command_or_an_answer_does_not_wait_to_be_written_down() {
    let world = in_chat().await;

    world.engine.terminal_send("/clear".into());
    world.engine.terminal_send("".into());
    world
        .computer
        .event(CHAT, event(1, false, "needs-input", json!([])));
    world
        .until(
            |v| chat(v).is_some_and(|c| c.status == Some(AgentState::NeedsInput)),
            "a question",
        )
        .await;
    world.engine.terminal_send("2".into());
    world
        .until(
            |_| world.computer.params_of("terminals.write").len() == 3,
            "all typed",
        )
        .await;

    assert_eq!(chat(&world.latest().unwrap()).unwrap().sent, []);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_the_cli_never_wrote_down_goes_when_it_is_done() {
    let world = in_chat().await;
    world.engine.terminal_send("!ls".into());
    world
        .until(|v| chat(v).is_some_and(|c| c.sent.len() == 1), "sent")
        .await;

    world
        .computer
        .event(CHAT, event(1, false, "working", json!([])));
    world
        .computer
        .event(CHAT, event(2, false, "done", json!([])));

    world
        .until(|v| chat(v).is_some_and(|c| c.sent.is_empty()), "gone")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_missed_event_starts_the_chat_over() {
    let world = in_chat().await;
    let first = world.computer.subscription(CHAT).unwrap();

    world
        .computer
        .event(CHAT, event(4, false, "idle", json!([reply("z", "lost")])));
    world
        .until(
            |_| {
                world
                    .computer
                    .subscription(CHAT)
                    .is_some_and(|id| id != first)
            },
            "following again",
        )
        .await;
    world.computer.event(
        CHAT,
        event(
            0,
            true,
            "idle",
            json!([
                user("a", "fix it"),
                reply("b", "Done."),
                reply("z", "found")
            ]),
        ),
    );

    let view = world
        .until(
            |v| chat(v).is_some_and(|c| c.entries.len() == 3),
            "all of it",
        )
        .await;
    assert_eq!(chat(&view).unwrap().entries[2].copy, "found");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_chat_that_can_not_be_read_says_why() {
    let world = in_chat().await;

    world
        .computer
        .end_with(CHAT, "failed", "That did not work on this computer.");

    let view = world
        .until(|v| chat(v).is_some_and(|c| c.problem.is_some()), "why")
        .await;
    let chat = chat(&view).unwrap();
    assert_eq!(
        chat.problem.as_deref(),
        Some("That did not work on this computer.")
    );
    assert_eq!(chat.entries.len(), 2, "what was read stays");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_terminal_rests_behind_the_chat_and_is_current_on_the_way_back() {
    let world = in_chat().await;
    let shows = |v: &AppView, text: &str| {
        v.terminal.as_ref().is_some_and(|t| {
            t.frame
                .lines
                .iter()
                .any(|l| l.runs.iter().any(|r| r.text.contains(text)))
        })
    };

    world.computer.bytes(FOLLOW, b"\r\nbehind the chat");
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert!(!shows(&world.latest().unwrap(), "behind the chat"));

    let id = world.computer.subscription(CHAT).unwrap();
    world.engine.terminal_show_chat(false);
    let view = world
        .until(|v| shows(v, "behind the chat"), "the terminal")
        .await;

    assert!(chat(&view).is_none());
    world
        .until(
            |_| world.computer.unsubscribed.lock().unwrap().contains(&id),
            "the chat let go",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_phone_remembers_which_way_was_last_used() {
    let world = in_chat().await;

    world.engine.close_terminal();
    world.until(|v| v.terminal.is_none(), "closed").await;
    world.engine.open_terminal("t1".into());
    world.until(|v| chat(v).is_some(), "a chat again").await;

    // A terminal with no chat is a terminal, and does not change what is remembered.
    world.engine.open_terminal("t2".into());
    world
        .until(
            |v| {
                v.terminal
                    .as_ref()
                    .is_some_and(|t| t.session_id == "t2" && t.chat.is_none())
            },
            "a shell",
        )
        .await;
    world.engine.open_terminal("t1".into());
    world.until(|v| chat(v).is_some(), "still a chat").await;

    world.engine.terminal_show_chat(false);
    world.until(|v| chat(v).is_none(), "the terminal").await;
    world.engine.open_terminal("t1".into());
    world
        .until(
            |v| v.terminal.as_ref().is_some_and(|t| t.can_chat),
            "open again",
        )
        .await;
    assert!(chat(&world.latest().unwrap()).is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cli_opened_again_while_open_is_still_a_chat() {
    let world = in_chat().await;
    let first = world.computer.subscription(CHAT).unwrap();

    // As coming back to it from a notification or after the link was lost does.
    world.engine.open_terminal("t1".into());

    world
        .until(
            |v| {
                chat(v).is_some_and(|c| c.phase == ChatPhase::Loading)
                    && world
                        .computer
                        .subscription(CHAT)
                        .is_some_and(|id| id != first)
            },
            "a new chat",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cli_the_list_does_not_have_yet_becomes_a_chat_once_it_does() {
    let world = in_chat().await;
    world.engine.open_terminal("t9".into());
    world
        .until(
            |v| v.terminal.as_ref().is_some_and(|t| t.session_id == "t9"),
            "the new one",
        )
        .await;
    assert!(chat(&world.latest().unwrap()).is_none());

    world.computer.answer(
        "terminals.list",
        json!([{"sessionId": "t9", "title": "Gemini", "projectId": null, "cliId": "gemini-cli", "status": "idle", "createdAt": 9, "chat": true}]),
    );
    world.engine.load_terminals();

    let view = world.until(|v| chat(v).is_some(), "a chat").await;
    assert_eq!(chat(&view).unwrap().cli_name, "Gemini CLI");
}

#[tokio::test(flavor = "multi_thread")]
async fn all_of_the_terminals_text_can_be_copied_and_holds_still() {
    let world = connected().await;
    open(&world, "t2").await;
    let mut output = String::new();
    for n in 0..20 {
        output.push_str(&format!("\r\nline {n}"));
    }
    world.computer.bytes(FOLLOW, output.as_bytes());
    world
        .until(
            |v| {
                v.terminal.as_ref().is_some_and(|t| {
                    t.frame
                        .lines
                        .iter()
                        .any(|l| l.runs.iter().any(|r| r.text.contains("line 19")))
                })
            },
            "the output",
        )
        .await;

    world.engine.terminal_copy();
    let copying = |v: &AppView| v.terminal.as_ref().and_then(|t| t.copying.clone());
    let view = world.until(|v| copying(v).is_some(), "the text").await;
    let copy = copying(&view).unwrap();
    assert!(copy.text.starts_with("ready\nline 0\n"));
    assert!(copy.text.ends_with("line 19"));
    assert!(copy.text[copy.shown_from as usize..].starts_with("line 15"));

    world.computer.bytes(FOLLOW, b"\r\nlater");
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert_eq!(copying(&world.latest().unwrap()), Some(copy));

    world.engine.terminal_copy_done();
    world
        .until(
            |v| {
                v.terminal.as_ref().is_some_and(|t| {
                    t.copying.is_none()
                        && t.frame
                            .lines
                            .iter()
                            .any(|l| l.runs.iter().any(|r| r.text == "later"))
                })
            },
            "the terminal, current again",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_terminal_that_has_ended_can_still_be_read_and_copied() {
    let world = connected().await;
    open(&world, "t2").await;
    world.computer.end(FOLLOW);
    world
        .until(|v| v.terminal.as_ref().is_some_and(|t| t.ended), "the end")
        .await;

    world.engine.terminal_copy();

    let view = world
        .until(
            |v| v.terminal.as_ref().is_some_and(|t| t.copying.is_some()),
            "the text",
        )
        .await;
    let terminal = view.terminal.unwrap();
    assert_eq!(terminal.copying.unwrap().text, "ready");
    assert!(terminal.ended);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_demo_has_a_chat_that_answers() {
    let demo = connected_demo().await;
    let world = &demo.world;
    world.engine.load_terminals();
    world.until(|v| !v.terminals.is_empty(), "the list").await;
    world.engine.open_terminal("term-shop-claude".into());
    world.engine.terminal_show_chat(true);
    let view = world
        .until(
            |v| chat(v).is_some_and(|c| c.phase == ChatPhase::Ready),
            "the chat",
        )
        .await;
    let before = chat(&view).unwrap().entries.len();
    assert!(before >= 4);

    world.engine.terminal_send("Add a test for it".into());

    let view = world
        .until(
            |v| chat(v).is_some_and(|c| c.entries.len() == before + 2 && c.sent.is_empty()),
            "an answer",
        )
        .await;
    assert_eq!(
        chat(&view).unwrap().entries[before].copy,
        "Add a test for it"
    );
}
