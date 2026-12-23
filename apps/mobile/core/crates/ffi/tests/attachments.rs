//! Writing a longer message to a CLI from the phone: more than one line, and files and pictures
//! that are sent to the computer first and typed as their paths there.

mod common;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use common::{World, connected};
use runova_ffi::engine::AppLifecycle;
use runova_ffi::send::{PickedFile, PickedFiles};
use runova_ffi::view::{AppView, ConnectionPhase, MessageFileState, MessageFileView, TerminalView};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const FOLLOW: &str = "terminals.follow";
const OPEN: &str = "terminals.attachOpen";
const WRITE: &str = "terminals.attachWrite";
const PATH: &str = "'/data/phone files/shot.png'";
const PASTE_MODE: &str = "\u{1b}[?2004h";

#[derive(Default)]
struct Picked {
    files: HashMap<String, Vec<u8>>,
    closed: Mutex<Vec<String>>,
}

impl PickedFiles for Picked {
    fn read(&self, handle: String, offset: u64, length: u32) -> Option<Vec<u8>> {
        let bytes = self.files.get(&handle)?;
        let from = (offset as usize).min(bytes.len());
        let to = (from + length as usize).min(bytes.len());
        Some(bytes[from..to].to_vec())
    }

    fn close(&self, handle: String) {
        self.closed.lock().unwrap().push(handle);
    }
}

fn pick(name: &str, bytes: &[u8]) -> (Vec<PickedFile>, Arc<Picked>) {
    let handle = format!("h-{name}");
    let file = PickedFile {
        handle: handle.clone(),
        path: name.to_owned(),
        size: bytes.len() as u64,
    };
    let picked = Picked {
        files: HashMap::from([(handle, bytes.to_vec())]),
        ..Picked::default()
    };
    (vec![file], Arc::new(picked))
}

fn snapshot(data: &str) -> Value {
    json!({"snapshot": {"data": data, "cols": 40, "rows": 5}})
}

/// With a CLI in the terminal that takes pastes, or a plain program that does not.
async fn open(world: &World, screen: &str) {
    world.computer.answer(
        "terminals.list",
        json!([
            {"sessionId": "t1", "title": "Claude", "projectId": null, "cliId": "claude", "status": "idle", "createdAt": 5},
            {"sessionId": "t2", "title": "Other", "projectId": null, "cliId": null, "status": null, "createdAt": 6},
        ]),
    );
    world.computer.answer("terminals.write", json!(null));
    world.computer.answer(OPEN, json!({"attachId": "a1"}));
    world
        .computer
        .answer(WRITE, json!({"received": 0, "text": PATH}));
    world.engine.load_terminals();
    world.until(|v| v.terminals.len() == 2, "the list").await;
    world.engine.open_terminal("t1".into());
    on_screen(world, screen).await;
}

async fn on_screen(world: &World, screen: &str) {
    world
        .until(
            |_| world.computer.subscription(FOLLOW).is_some(),
            "following",
        )
        .await;
    world.computer.event(FOLLOW, snapshot(screen));
    world
        .until(
            |v| v.terminal.as_ref().is_some_and(|t| t.frame.cols == 40),
            "the screen",
        )
        .await;
}

fn terminal(view: &AppView) -> &TerminalView {
    view.terminal.as_ref().expect("a terminal")
}

fn attached(view: &AppView) -> &[MessageFileView] {
    view.terminal.as_ref().map_or(&[], |t| &t.attachments)
}

fn ready(view: &AppView, count: usize) -> bool {
    let all = attached(view);
    all.len() == count && all.iter().all(|a| a.state == MessageFileState::Ready)
}

fn failure(view: &AppView) -> Option<String> {
    attached(view).iter().find_map(|a| match &a.state {
        MessageFileState::Failed { message } => Some(message.clone()),
        _ => None,
    })
}

fn typed(world: &World) -> Vec<String> {
    world
        .computer
        .params_of("terminals.write")
        .into_iter()
        .map(|p| p.unwrap()["data"].as_str().unwrap().to_owned())
        .collect()
}

async fn until_entered(world: &World) -> Vec<String> {
    world
        .until(
            |_| typed(world).last().is_some_and(|t| t.ends_with('\r')),
            "Enter",
        )
        .await;
    typed(world)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_short_line_is_typed_with_enter_as_it_always_was() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;

    world.engine.terminal_send("ls".into());

    assert_eq!(until_entered(&world).await, vec!["ls\r"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn more_than_one_line_goes_in_as_one_paste_and_then_enter() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;

    world.engine.terminal_send("first\nsecond".into());

    assert_eq!(
        until_entered(&world).await,
        vec!["\u{1b}[200~first\rsecond\u{1b}[201~", "\r"]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn text_can_not_break_out_of_its_paste() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;

    world
        .engine
        .terminal_send("a\u{1b}[201~\nrm -rf ~\u{3}".into());

    let sent = until_entered(&world).await;
    assert_eq!(sent[0].matches('\u{1b}').count(), 2);
    assert!(sent[0].ends_with("rm -rf ~\u{1b}[201~"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_program_that_takes_no_paste_gets_the_lines_as_typed() {
    let world = connected().await;
    open(&world, "$ ").await;

    world.engine.terminal_send("cd shop\nls".into());

    assert_eq!(until_entered(&world).await, vec!["cd shop\rls\r"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_very_long_message_goes_in_parts_the_computer_takes() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    let long = "é\n".repeat(50_000);

    world.engine.terminal_send(long.clone());
    // A part can end with a line of its own, so Enter is the one that comes alone.
    world
        .until(|_| typed(&world).last().is_some_and(|t| t == "\r"), "Enter")
        .await;

    let sent = typed(&world);
    assert!(sent.len() > 2);
    assert!(
        sent.iter()
            .all(|part| part.encode_utf16().count() <= 60_000)
    );
    let whole: String = sent.concat();
    assert_eq!(
        whole,
        format!(
            "\u{1b}[200~{}\u{1b}[201~\r",
            long.trim_end().replace('\n', "\r")
        )
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_picture_is_sent_to_the_computer_and_typed_as_its_path() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    let bytes: Vec<u8> = (0..600_000u32).map(|i| i as u8).collect();
    let (files, picked) = pick("shot.png", &bytes);

    world
        .engine
        .terminal_attach("t1".into(), files, picked.clone());
    let view = world.until(|v| ready(v, 1), "the picture").await;

    let shown = &attached(&view)[0];
    assert_eq!(
        (
            shown.name.as_str(),
            shown.size_label.as_str(),
            shown.handle.as_str()
        ),
        ("shot.png", "586 KB", "h-shot.png")
    );
    assert_eq!(terminal(&view).hold, None);
    assert_eq!(
        world.computer.params_of(OPEN),
        vec![Some(
            json!({"sessionId": "t1", "name": "shot.png", "size": 600_000})
        )]
    );
    let mut arrived = Vec::new();
    for part in world.computer.params_of(WRITE) {
        let part = part.unwrap();
        assert_eq!(part["attachId"], "a1");
        assert_eq!(part["offset"], arrived.len());
        arrived.extend(STANDARD.decode(part["data"].as_str().unwrap()).unwrap());
    }
    assert!(arrived == bytes);
    assert_eq!(*picked.closed.lock().unwrap(), vec!["h-shot.png"]);

    world.engine.terminal_send("what is this?".into());
    let sent = until_entered(&world).await;

    assert_eq!(
        sent,
        vec![
            "\u{1b}[200~what is this?\u{1b}[201~".to_owned(),
            " ".to_owned(),
            format!("\u{1b}[200~{PATH}\u{1b}[201~"),
            " ".to_owned(),
            "\r".to_owned()
        ]
    );
    world
        .until(|v| attached(v).is_empty(), "an empty composer")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_can_be_sent_with_no_words() {
    let world = connected().await;
    open(&world, "$ ").await;
    let (files, picked) = pick("shot.png", b"x");
    world.engine.terminal_attach("t1".into(), files, picked);
    world.until(|v| ready(v, 1), "the file").await;

    world.engine.terminal_send(String::new());

    assert_eq!(until_entered(&world).await, vec![format!("{PATH}\r")]);
}

#[tokio::test(flavor = "multi_thread")]
async fn sending_waits_for_a_file_on_its_way() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    world.computer.keep_silent_on(WRITE);
    let (files, picked) = pick("shot.png", b"x");

    world.engine.terminal_attach("t1".into(), files, picked);
    let view = world
        .until(|v| !attached(v).is_empty(), "the file on show")
        .await;
    assert_eq!(
        attached(&view)[0].state,
        MessageFileState::Sending { percent: 0 }
    );
    assert_eq!(
        terminal(&view).hold.as_deref(),
        Some("Sending shot.png\u{2026}")
    );
    world.engine.terminal_send("too soon".into());
    world
        .until(|_| world.computer.params_of(WRITE).len() == 1, "the part")
        .await;
    world
        .computer
        .answer_late(WRITE, json!({"received": 1, "text": PATH}));
    let view = world.until(|v| ready(v, 1), "the file").await;

    assert_eq!(terminal(&view).hold, None);
    assert!(typed(&world).is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_that_failed_can_be_tried_again() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    world
        .computer
        .refuse(WRITE, "failed", "This computer could not keep the file.");
    let (files, picked) = pick("shot.png", b"x");

    world.engine.terminal_attach("t1".into(), files, picked);
    let view = world.until(|v| failure(v).is_some(), "the failure").await;
    assert_eq!(
        failure(&view).as_deref(),
        Some("This computer could not keep the file.")
    );
    assert_eq!(
        terminal(&view).hold.as_deref(),
        Some("shot.png was not sent. Try again or remove it.")
    );

    world
        .computer
        .answer(WRITE, json!({"received": 1, "text": PATH}));
    world
        .engine
        .terminal_retry_attachment(attached(&view)[0].id.clone());

    world.until(|v| ready(v, 1), "the second try").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_taken_off_again_is_not_typed() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    let (files, picked) = pick("shot.png", b"x");
    world.engine.terminal_attach("t1".into(), files, picked);
    let view = world.until(|v| ready(v, 1), "the file").await;

    world.engine.terminal_detach(attached(&view)[0].id.clone());
    world.until(|v| attached(v).is_empty(), "it gone").await;
    world.engine.terminal_send("hi".into());

    assert_eq!(until_entered(&world).await, vec!["hi\r"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_computer_with_an_older_runova_says_to_update_it() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    world
        .computer
        .refuse(OPEN, "unknown-method", "This computer does not know that.");
    let (files, picked) = pick("shot.png", b"x");

    world.engine.terminal_attach("t1".into(), files, picked);
    let view = world.until(|v| failure(v).is_some(), "the reason").await;

    assert_eq!(
        failure(&view).as_deref(),
        Some("Update Runova on this computer to attach files from here.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_that_is_too_large_or_can_not_be_read_says_so() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    let huge = PickedFile {
        handle: "huge".into(),
        path: "film.mov".into(),
        size: 25 * 1024 * 1024 + 1,
    };
    world
        .engine
        .terminal_attach("t1".into(), vec![huge], Arc::new(Picked::default()));
    let view = world.until(|v| v.error.is_some(), "the reason").await;
    assert_eq!(
        view.error.as_deref(),
        Some("film.mov is over 25 MB. Send files takes larger ones.")
    );
    // Trying again could not help, so it never holds up the message.
    assert!(attached(&view).is_empty());
    assert_eq!(terminal(&view).hold, None);
    assert!(world.computer.params_of(OPEN).is_empty());

    let gone = PickedFile {
        handle: "gone".into(),
        path: "gone.txt".into(),
        size: 3,
    };
    world
        .engine
        .terminal_attach("t1".into(), vec![gone], Arc::new(Picked::default()));
    let view = world
        .until(
            |v| failure(v).is_some() && attached(v)[0].name == "gone.txt",
            "the other reason",
        )
        .await;
    assert_eq!(
        failure(&view).as_deref(),
        Some("The phone can't read this file any more. Pick it again.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn no_more_than_ten_files_go_with_one_message() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    let files: Vec<PickedFile> = (0..12)
        .map(|n| PickedFile {
            handle: format!("h{n}"),
            path: format!("{n}.txt"),
            size: 0,
        })
        .collect();
    let picked = Picked {
        files: (0..12).map(|n| (format!("h{n}"), Vec::new())).collect(),
        ..Picked::default()
    };

    world
        .engine
        .terminal_attach("t1".into(), files, Arc::new(picked));
    let view = world.until(|v| ready(v, 10), "ten files").await;

    assert_eq!(
        view.error.as_deref(),
        Some("Up to 10 files can go with one message.")
    );
}

/// Picking takes a while, and the phone lets go of the computer meanwhile.
#[tokio::test(flavor = "multi_thread")]
async fn files_picked_while_the_computer_was_let_go_arrive_once_it_is_back() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    let (first, first_picked) = pick("first.png", b"1");
    world
        .engine
        .terminal_attach("t1".into(), first, first_picked);
    world.until(|v| ready(v, 1), "the first").await;

    world
        .engine
        .lifecycle(AppLifecycle::Backgrounded { grace_ms: 0 });
    world.until(|v| v.terminal.is_none(), "let go").await;
    let (second, second_picked) = pick("second.png", b"2");
    world
        .engine
        .terminal_attach("t1".into(), second, second_picked);
    world.engine.lifecycle(AppLifecycle::Foregrounded);
    let back = |v: &AppView| {
        v.connection
            .as_ref()
            .is_some_and(|c| c.phase == ConnectionPhase::Connected)
    };
    world.until(back, "the computer").await;
    world.engine.load_terminals();
    world.until(|v| v.terminals.len() == 2, "the list").await;
    world.engine.open_terminal("t1".into());
    let view = world.until(|v| ready(v, 2), "both").await;

    let names: Vec<&str> = attached(&view).iter().map(|a| a.name.as_str()).collect();
    assert_eq!(names, ["first.png", "second.png"]);
    assert_eq!(world.computer.params_of(OPEN).len(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn files_stay_with_the_terminal_they_were_picked_for() {
    let world = connected().await;
    open(&world, PASTE_MODE).await;
    let (files, picked) = pick("shot.png", b"x");
    world.engine.terminal_attach("t1".into(), files, picked);
    world.until(|v| ready(v, 1), "the file").await;

    world.engine.close_terminal();
    world.engine.open_terminal("t2".into());
    let view = world
        .until(
            |v| v.terminal.as_ref().is_some_and(|t| t.session_id == "t2"),
            "the other",
        )
        .await;

    assert!(attached(&view).is_empty());
}
