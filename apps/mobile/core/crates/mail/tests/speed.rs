//! A mailbox of 50,000 messages on the phone (E164). The limits are far above what it takes, so a busy
//! computer does not fail the test and something that reads the whole mailbox for each screen does.

use runova_mail::api::{Changes, Folder, Message, Person};
use runova_mail::db::{Db, Filter};
use runova_mail::query::Query;
use std::time::{Duration, Instant};

const MESSAGES: usize = 50_000;

fn message(number: usize) -> Message {
    Message {
        id: format!("m{number}"),
        // A third of them are answers.
        thread_id: format!("m{}", if number % 3 == 2 { number - 1 } else { number }),
        folder_id: if number % 5 == 4 { "archive" } else { "inbox" }.to_owned(),
        from: Person {
            name: Some(format!("Person {}", number % 800)),
            address: format!("person{}@example.org", number % 800),
        },
        to: vec![Person {
            name: None,
            address: "sam@example.com".to_owned(),
        }],
        subject: format!("Subject {number} about plans"),
        snippet: "What was said in the first lines of it, as a list shows it. ".repeat(2),
        received_at: 1_700_000_000_000 + number as i64 * 60_000,
        is_read: !number.is_multiple_of(10),
        ..Message::default()
    }
}

fn page(numbers: std::ops::Range<usize>, more: bool) -> Changes {
    let folder = |id: &str| Folder {
        id: id.to_owned(),
        kind: id.to_owned(),
        name: id.to_owned(),
        parent_id: None,
        position: 0,
        total: 0,
        unread: 0,
    };
    Changes {
        next: numbers.end.to_string(),
        more,
        folders: vec![folder("inbox"), folder("archive")],
        labels: Vec::new(),
        messages: numbers.map(message).collect(),
        deleted: Vec::new(),
    }
}

fn timed<T>(what: &str, most: Duration, work: impl Fn() -> T) -> T {
    let start = Instant::now();
    let done = work();
    let took = start.elapsed();
    println!("{what}: {took:?}");
    assert!(took < most, "{what} took {took:?}");
    done
}

#[test]
fn a_mailbox_of_50_000_messages_opens_at_once() {
    let folder = std::env::temp_dir().join(format!("runova-mail-speed-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let path = folder.join("mail.db");
    let mut db = Db::open(&path).unwrap();
    let account = db.account("sam").unwrap();
    let start = Instant::now();
    for from in (0..MESSAGES).step_by(500) {
        db.store(account, &page(from..from + 500, from + 500 < MESSAGES))
            .unwrap();
    }
    println!("storing: {:?}", start.elapsed());
    drop(db);

    let second = Duration::from_secs(1);
    let db = timed("opening", second, || Db::open(&path).unwrap());
    let inbox = Filter::Folder("inbox".to_owned());
    let heads = timed("the first rows", second, || {
        let heads = db.list(account, &inbox, 51).unwrap();
        for head in &heads {
            assert!(!db.thread(account, &head.thread).unwrap().is_empty());
        }
        heads
    });
    assert_eq!(heads.len(), 51);
    assert_eq!(heads[0].thread, format!("m{}", MESSAGES - 2));
    timed("row 5,000", second, || {
        assert_eq!(db.list(account, &inbox, 5_000).unwrap().len(), 5_000);
    });
    timed("the counts", second, || {
        assert_eq!(db.unread(account).unwrap()["inbox"], 5_000);
    });
    let rare = Query::parse("subject:49997");
    timed("a rare word", second, || {
        assert_eq!(db.find(account, &rare, 51).unwrap().len(), 1);
    });
    timed("a word in all of them", second * 3, || {
        assert_eq!(
            db.find(account, &Query::parse("plans"), 51).unwrap().len(),
            51
        );
    });
    timed("somebody's name", second, || {
        assert_eq!(db.people(account, "person 79", 8).unwrap().len(), 8);
    });

    drop(db);
    std::fs::remove_dir_all(&folder).unwrap();
}
