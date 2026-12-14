//! The mailboxes on the phone, in SQLite. A copy of what the server has, what was done here and has
//! not reached it yet, and the letters that were read.
//!
//! All the SQL in here is constant. Every value goes in as a parameter.

use crate::api::{Act, Changes, Folder, Label, Letter, Message, Person, send_state};
use crate::query::Query;
use rusqlite::{Connection, ErrorCode, OptionalExtension, Params, Row, Transaction, params};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

pub type Result<T> = rusqlite::Result<T>;

/// Goes up when a table changes. The phone then reads its mailboxes again from the server. The tables
/// of `OWN` stay as they are, because nobody else has what is in them: a change to one of those needs
/// its own step in `prepare`.
const VERSION: i64 = 1;

/// Letters that were read stay until there is more than this of them.
const MAX_LETTERS: i64 = 80 * 1024 * 1024;
/// Past this much a letter adds size and no finds.
const MAX_INDEXED: usize = 100_000;

/// What was done or written on the phone and may not have reached a server yet.
const OWN: &str = r#"
CREATE TABLE account(
    key INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    cursor TEXT NOT NULL DEFAULT '0',
    is_whole INTEGER NOT NULL DEFAULT 0,
    pass INTEGER NOT NULL DEFAULT 0,
    identities TEXT NOT NULL DEFAULT '[]');
CREATE TABLE pending(seq INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL, act TEXT NOT NULL);
CREATE TABLE draft(
    account INTEGER NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(account, id)) WITHOUT ROWID;
CREATE TABLE setting(name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
"#;

/// A copy of what the servers have.
const SCHEMA: &str = r#"
CREATE TABLE folder(
    account INTEGER NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, parent TEXT,
    position INTEGER NOT NULL, total INTEGER NOT NULL, unread INTEGER NOT NULL, pass INTEGER NOT NULL,
    PRIMARY KEY(account, id)) WITHOUT ROWID;
CREATE TABLE label(
    account INTEGER NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL, pass INTEGER NOT NULL,
    PRIMARY KEY(account, id)) WITHOUT ROWID;
CREATE TABLE message(
    seq INTEGER PRIMARY KEY,
    account INTEGER NOT NULL, id TEXT NOT NULL, thread TEXT NOT NULL, folder TEXT NOT NULL, at INTEGER NOT NULL,
    is_read INTEGER NOT NULL, is_starred INTEGER NOT NULL, has_files INTEGER NOT NULL, state TEXT,
    labels TEXT NOT NULL, more TEXT NOT NULL, previous TEXT, pass INTEGER NOT NULL,
    UNIQUE(account, id));
CREATE INDEX message_folder ON message(account, folder, at DESC, thread);
CREATE INDEX message_thread ON message(account, thread, at);
CREATE INDEX message_at ON message(account, at DESC);
CREATE INDEX message_unread ON message(account, folder, at DESC, thread) WHERE is_read = 0;
CREATE INDEX message_starred ON message(account, at DESC) WHERE is_starred = 1;
CREATE TABLE label_of(
    account INTEGER NOT NULL, label TEXT NOT NULL, message INTEGER NOT NULL,
    PRIMARY KEY(account, label, message)) WITHOUT ROWID;
CREATE INDEX label_of_message ON label_of(message);
CREATE TABLE letter(message INTEGER PRIMARY KEY, json TEXT NOT NULL, bytes INTEGER NOT NULL, used INTEGER NOT NULL);
CREATE INDEX letter_used ON letter(used);
CREATE TABLE person(
    account INTEGER NOT NULL, address TEXT NOT NULL, name TEXT, written INTEGER NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY(account, address)) WITHOUT ROWID;
CREATE VIRTUAL TABLE words USING fts5(
    subject, sender, recipients, body, files,
    content='', contentless_delete=1, tokenize="unicode61 remove_diacritics 2");
CREATE TRIGGER message_gone AFTER DELETE ON message
BEGIN
    DELETE FROM words WHERE rowid = old.seq;
    DELETE FROM letter WHERE message = old.seq;
    DELETE FROM label_of WHERE message = old.seq;
END;
"#;

/// Back to no copy at all.
const NO_COPY: &str = r#"
DROP TABLE IF EXISTS words;
DROP TABLE IF EXISTS message;
DROP TABLE IF EXISTS label_of;
DROP TABLE IF EXISTS letter;
DROP TABLE IF EXISTS person;
DROP TABLE IF EXISTS folder;
DROP TABLE IF EXISTS label;
UPDATE account SET cursor = '0', is_whole = 0;
"#;

/// What of a message nothing is looked up by.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct More {
    f: Person,
    t: Vec<Person>,
    s: String,
    p: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    d: Option<i64>,
    z: i64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    w: Vec<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    a: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sa: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sp: Option<String>,
}

impl More {
    fn of(message: &Message) -> Self {
        Self {
            f: message.from.clone(),
            t: message.to.clone(),
            s: message.subject.clone(),
            p: message.snippet.clone(),
            d: message.sent_at,
            z: message.size,
            w: message.spam_reasons.clone(),
            a: message.is_answered,
            sa: message.send_at,
            sp: message.send_problem.clone(),
        }
    }
}

fn json_error(error: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(error))
}

fn from_json<T: for<'a> Deserialize<'a>>(text: &str) -> Result<T> {
    serde_json::from_str(text).map_err(json_error)
}

fn to_json<T: Serialize>(value: &T) -> Result<String> {
    serde_json::to_string(value).map_err(json_error)
}

fn read_message(row: &Row) -> Result<Message> {
    let more: More = from_json(&row.get::<_, String>("more")?)?;
    Ok(Message {
        id: row.get("id")?,
        thread_id: row.get("thread")?,
        folder_id: row.get("folder")?,
        received_at: row.get("at")?,
        is_read: row.get("is_read")?,
        is_starred: row.get("is_starred")?,
        has_attachments: row.get("has_files")?,
        send_state: row.get("state")?,
        label_ids: from_json(&row.get::<_, String>("labels")?)?,
        from: more.f,
        to: more.t,
        subject: more.s,
        snippet: more.p,
        sent_at: more.d,
        size: more.z,
        spam_reasons: more.w,
        is_answered: more.a,
        send_at: more.sa,
        send_problem: more.sp,
    })
}

/// Which messages of an account a list is made of.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Filter {
    Folder(String),
    Unread(String),
    Label(String),
    Starred,
    All,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cursor {
    pub next: String,
    /// Everything there is has been read at least once.
    pub is_whole: bool,
}

/// A conversation and the time of its newest message in a list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub thread: String,
    pub at: i64,
}

fn is_damaged(error: &rusqlite::Error) -> bool {
    matches!(
        error.sqlite_error_code(),
        Some(ErrorCode::NotADatabase | ErrorCode::DatabaseCorrupt)
    )
}

pub struct Db {
    conn: Connection,
}

impl Db {
    /// Opens the database of the app, or a new one in place of a file that is none or is damaged.
    /// Anything else, such as a full phone, is an error: letters that wait to go out may be in there.
    pub fn open(path: &Path) -> Result<Self> {
        match Self::prepare(Connection::open(path)?) {
            Err(error) if is_damaged(&error) => {}
            opened => return opened,
        }
        for ending in ["", "-wal", "-shm"] {
            let mut name = path.as_os_str().to_owned();
            name.push(ending);
            let _ = std::fs::remove_file(name);
        }
        Self::prepare(Connection::open(path)?)
    }

    pub fn in_memory() -> Result<Self> {
        Self::prepare(Connection::open_in_memory()?)
    }

    fn prepare(conn: Connection) -> Result<Self> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = FAST;",
        )?;
        conn.set_prepared_statement_cache_capacity(64);
        let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version != VERSION {
            let tx = conn.unchecked_transaction()?;
            tx.execute_batch(if version == 0 { OWN } else { NO_COPY })?;
            tx.execute_batch(SCHEMA)?;
            tx.pragma_update(None, "user_version", VERSION)?;
            tx.commit()?;
        }
        Ok(Self { conn })
    }

    /// Goes up with every row that is written, so whoever drew something knows whether it still holds.
    pub fn changes(&self) -> u64 {
        self.conn.total_changes()
    }

    fn run(&self, sql: &'static str, values: impl Params) -> Result<usize> {
        self.conn.prepare_cached(sql)?.execute(values)
    }

    fn all<T>(
        &self,
        sql: &'static str,
        values: impl Params,
        read: impl FnMut(&Row) -> Result<T>,
    ) -> Result<Vec<T>> {
        self.conn
            .prepare_cached(sql)?
            .query_map(values, read)?
            .collect()
    }

    // Accounts

    pub fn account(&self, id: &str) -> Result<i64> {
        self.run("INSERT OR IGNORE INTO account(id) VALUES (?1)", [id])?;
        self.conn
            .prepare_cached("SELECT key FROM account WHERE id = ?1")?
            .query_row([id], |row| row.get(0))
    }

    pub fn cursor(&self, account: i64) -> Result<Cursor> {
        self.conn
            .prepare_cached("SELECT cursor, is_whole FROM account WHERE key = ?1")?
            .query_row([account], |row| {
                Ok(Cursor {
                    next: row.get(0)?,
                    is_whole: row.get(1)?,
                })
            })
    }

    /// Reads everything again. What there is stays on the screen until it is known to be gone.
    pub fn start_over(&self, account: i64) -> Result<()> {
        self.run(
            "UPDATE account SET cursor = '0', pass = pass + 1 WHERE key = ?1",
            [account],
        )?;
        Ok(())
    }

    /// Forgets an account and everything that came with it.
    pub fn forget(&mut self, account: i64) -> Result<()> {
        let tx = self.conn.transaction()?;
        for sql in [
            "DELETE FROM message WHERE account = ?1",
            "DELETE FROM folder WHERE account = ?1",
            "DELETE FROM label WHERE account = ?1",
            "DELETE FROM person WHERE account = ?1",
            "DELETE FROM pending WHERE account = ?1",
            "DELETE FROM draft WHERE account = ?1",
            "DELETE FROM account WHERE key = ?1",
        ] {
            tx.execute(sql, [account])?;
        }
        tx.commit()?;
        // The pages themselves go too, and not only the way to them.
        self.conn
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
    }

    pub fn identities(&self, account: i64) -> Result<String> {
        self.conn
            .prepare_cached("SELECT identities FROM account WHERE key = ?1")?
            .query_row([account], |row| row.get(0))
    }

    pub fn set_identities(&self, account: i64, json: &str) -> Result<()> {
        self.run(
            "UPDATE account SET identities = ?2 WHERE key = ?1 AND identities <> ?2",
            params![account, json],
        )?;
        Ok(())
    }

    // What the server says

    /// Puts one page of changes over what there is. Everything of it, or nothing.
    pub fn store(&mut self, account: i64, changes: &Changes) -> Result<()> {
        let tx = self.conn.transaction()?;
        let pass: i64 =
            tx.query_row("SELECT pass FROM account WHERE key = ?1", [account], |r| {
                r.get(0)
            })?;
        for folder in &changes.folders {
            tx.prepare_cached(
                "INSERT OR REPLACE INTO folder(account, id, kind, name, parent, position, total, unread, pass)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            )?
            .execute(params![
                account,
                folder.id,
                folder.kind,
                folder.name,
                folder.parent_id,
                folder.position,
                folder.total,
                folder.unread,
                pass
            ])?;
        }
        for label in &changes.labels {
            tx.prepare_cached(
                "INSERT OR REPLACE INTO label(account, id, name, color, pass) VALUES (?1, ?2, ?3, ?4, ?5)",
            )?
            .execute(params![account, label.id, label.name, label.color, pass])?;
        }
        for message in &changes.messages {
            put(&tx, account, pass, message, true)?;
        }
        for id in &changes.deleted {
            for sql in [
                "DELETE FROM message WHERE account = ?1 AND id = ?2",
                "DELETE FROM folder WHERE account = ?1 AND id = ?2",
                "DELETE FROM label WHERE account = ?1 AND id = ?2",
            ] {
                tx.prepare_cached(sql)?.execute(params![account, id])?;
            }
        }
        tx.execute(
            "UPDATE account SET cursor = ?2, is_whole = MAX(is_whole, ?3) WHERE key = ?1",
            params![account, changes.next, !changes.more],
        )?;
        if !changes.more {
            // What an earlier pass had and this one did not see. Drafts of this phone are not there yet.
            for sql in [
                "DELETE FROM message WHERE account = ?1 AND pass < ?2
                 AND id NOT IN (SELECT id FROM draft WHERE account = ?1)",
                "DELETE FROM folder WHERE account = ?1 AND pass < ?2",
                "DELETE FROM label WHERE account = ?1 AND pass < ?2",
            ] {
                tx.prepare_cached(sql)?.execute(params![account, pass])?;
            }
        }
        tx.commit()
    }

    /// Writes messages as the phone has them now.
    pub fn put(&mut self, account: i64, messages: &[Message]) -> Result<()> {
        self.write(account, messages, false)
    }

    /// Writes messages as the server has them now.
    pub fn put_seen(&mut self, account: i64, messages: &[Message]) -> Result<()> {
        self.write(account, messages, true)
    }

    fn write(&mut self, account: i64, messages: &[Message], is_seen: bool) -> Result<()> {
        let tx = self.conn.transaction()?;
        let pass: i64 =
            tx.query_row("SELECT pass FROM account WHERE key = ?1", [account], |r| {
                r.get(0)
            })?;
        for message in messages {
            put(&tx, account, pass, message, is_seen)?;
        }
        tx.commit()
    }

    pub fn delete(&mut self, account: i64, ids: &[String]) -> Result<()> {
        let tx = self.conn.transaction()?;
        for id in ids {
            tx.prepare_cached("DELETE FROM message WHERE account = ?1 AND id = ?2")?
                .execute(params![account, id])?;
        }
        tx.commit()
    }

    // Reading

    pub fn folders(&self, account: i64) -> Result<Vec<Folder>> {
        self.all(
            "SELECT id, kind, name, parent, position, total, unread FROM folder WHERE account = ?1 ORDER BY position, name",
            [account],
            |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    kind: row.get(1)?,
                    name: row.get(2)?,
                    parent_id: row.get(3)?,
                    position: row.get(4)?,
                    total: row.get(5)?,
                    unread: row.get(6)?,
                })
            },
        )
    }

    pub fn labels(&self, account: i64) -> Result<Vec<Label>> {
        self.all(
            "SELECT id, name, color FROM label WHERE account = ?1 ORDER BY name COLLATE NOCASE",
            [account],
            |row| {
                Ok(Label {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                })
            },
        )
    }

    /// How many unread messages each folder has.
    pub fn unread(&self, account: i64) -> Result<HashMap<String, i64>> {
        let all = self.all(
            "SELECT folder, COUNT(*) FROM message WHERE account = ?1 AND is_read = 0 GROUP BY folder",
            [account],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        Ok(all.into_iter().collect())
    }

    pub fn total(&self, account: i64, folder: &str) -> Result<i64> {
        self.conn
            .prepare_cached("SELECT COUNT(*) FROM message WHERE account = ?1 AND folder = ?2")?
            .query_row(params![account, folder], |row| row.get(0))
    }

    pub fn message(&self, account: i64, id: &str) -> Result<Option<Message>> {
        self.conn
            .prepare_cached("SELECT * FROM message WHERE account = ?1 AND id = ?2")?
            .query_row(params![account, id], read_message)
            .optional()
    }

    /// Every message of a conversation, oldest first.
    pub fn thread(&self, account: i64, thread: &str) -> Result<Vec<Message>> {
        self.all(
            "SELECT * FROM message WHERE account = ?1 AND thread = ?2 ORDER BY at, seq",
            params![account, thread],
            read_message,
        )
    }

    /// The conversations of a list, the one with the newest message first.
    pub fn list(&self, account: i64, filter: &Filter, limit: usize) -> Result<Vec<Head>> {
        let (sql, value) = match filter {
            Filter::Folder(folder) => (
                "SELECT thread, at FROM message WHERE account = ?1 AND folder = ?2 ORDER BY at DESC",
                folder.as_str(),
            ),
            Filter::Unread(folder) => (
                "SELECT thread, at FROM message WHERE account = ?1 AND folder = ?2 AND is_read = 0 ORDER BY at DESC",
                folder.as_str(),
            ),
            Filter::Label(label) => (
                "SELECT m.thread, m.at FROM label_of l JOIN message m ON m.seq = l.message
                 WHERE l.account = ?1 AND l.label = ?2
                 AND m.folder NOT IN (SELECT id FROM folder WHERE account = ?1 AND kind IN ('spam', 'trash'))
                 ORDER BY m.at DESC",
                label.as_str(),
            ),
            Filter::Starred => (
                "SELECT thread, at FROM message WHERE account = ?1 AND is_starred = 1 AND ?2 = ''
                 AND folder NOT IN (SELECT id FROM folder WHERE account = ?1 AND kind IN ('spam', 'trash'))
                 ORDER BY at DESC",
                "",
            ),
            Filter::All => (
                "SELECT thread, at FROM message WHERE account = ?1 AND ?2 = ''
                 AND folder NOT IN (SELECT id FROM folder WHERE account = ?1 AND kind IN ('spam', 'trash'))
                 ORDER BY at DESC",
                "",
            ),
        };
        let mut statement = self.conn.prepare_cached(sql)?;
        heads(statement.query(params![account, value])?, limit)
    }

    /// What a search finds in what the phone has, newest first.
    pub fn find(&self, account: i64, query: &Query, limit: usize) -> Result<Vec<Head>> {
        if query.finds_nothing {
            return Ok(Vec::new());
        }
        let folders = self.folders(account)?;
        let labels = self.labels(account)?;
        let same = |a: &str, b: &str| a.to_lowercase() == b.to_lowercase();
        let folder = query.folder.as_ref().map(|wanted| {
            let found = folders
                .iter()
                .find(|f| same(&f.name, wanted) || (f.kind != "custom" && same(&f.kind, wanted)));
            found.map(|f| f.id.clone())
        });
        let label = query.label.as_ref().map(|wanted| {
            let found = labels.iter().find(|l| same(&l.name, wanted));
            found.map(|l| l.id.clone())
        });
        // One that is not there has nothing in it.
        if folder == Some(None) || label == Some(None) {
            return Ok(Vec::new());
        }
        let mut statement = self.conn.prepare_cached(
            "SELECT m.thread, m.at FROM message m WHERE m.account = ?1
             AND (?2 IS NULL OR m.seq IN (SELECT rowid FROM words WHERE words MATCH ?2))
             AND (?3 IS NULL OR m.folder = ?3)
             AND (?3 IS NOT NULL
                OR m.folder NOT IN (SELECT id FROM folder WHERE account = ?1 AND kind IN ('spam', 'trash')))
             AND (?4 IS NULL OR m.seq IN (SELECT message FROM label_of WHERE account = ?1 AND label = ?4))
             AND (?5 IS NULL OR m.is_read = ?5)
             AND (?6 = 0 OR m.is_starred = 1)
             AND (?7 = 0 OR m.has_files = 1)
             AND (?8 IS NULL OR m.at >= ?8)
             AND (?9 IS NULL OR m.at < ?9)
             ORDER BY m.at DESC",
        )?;
        let rows = statement.query(params![
            account,
            query.matching,
            folder.flatten(),
            label.flatten(),
            query.read,
            query.starred,
            query.has_files,
            query.after,
            query.before,
        ])?;
        heads(rows, limit)
    }

    /// People somebody may mean, the ones they wrote to first.
    pub fn people(&self, account: i64, words: &str, limit: usize) -> Result<Vec<Person>> {
        let text = words.trim();
        let mut pattern = String::from("%");
        for letter in text.chars() {
            if matches!(letter, '%' | '_' | '\\') {
                pattern.push('\\');
            }
            pattern.push(letter);
        }
        pattern.push('%');
        self.all(
            r"SELECT name, address FROM person WHERE account = ?1
              AND (address LIKE ?2 ESCAPE '\' OR name LIKE ?2 ESCAPE '\')
              ORDER BY written > 0 DESC, at DESC LIMIT ?3",
            params![account, pattern, limit as i64],
            |row| {
                Ok(Person {
                    name: row.get(0)?,
                    address: row.get(1)?,
                })
            },
        )
    }

    // Doing

    pub fn queue(&self, account: i64, act: &Act) -> Result<()> {
        self.run(
            "INSERT INTO pending(account, act) VALUES (?1, ?2)",
            params![account, to_json(act)?],
        )?;
        Ok(())
    }

    /// What was done and has not reached the server, in its order.
    pub fn queued(&self, account: i64) -> Result<Vec<(i64, Act)>> {
        self.all(
            "SELECT seq, act FROM pending WHERE account = ?1 ORDER BY seq",
            [account],
            |row| Ok((row.get(0)?, from_json(&row.get::<_, String>(1)?)?)),
        )
    }

    pub fn unqueue(&self, seq: i64) -> Result<()> {
        self.run("DELETE FROM pending WHERE seq = ?1", [seq])?;
        Ok(())
    }

    /// Where a message was before it went to spam or the trash.
    pub fn previous(&self, account: i64, id: &str) -> Result<Option<String>> {
        self.conn
            .prepare_cached("SELECT previous FROM message WHERE account = ?1 AND id = ?2")?
            .query_row(params![account, id], |row| row.get(0))
            .optional()
            .map(Option::flatten)
    }

    pub fn set_previous(&self, account: i64, id: &str, folder: Option<&str>) -> Result<()> {
        self.run(
            "UPDATE message SET previous = ?3 WHERE account = ?1 AND id = ?2",
            params![account, id, folder],
        )?;
        Ok(())
    }

    // Letters

    pub fn letter(&self, account: i64, id: &str, now: i64) -> Result<Option<Letter>> {
        let Some(message) = self.message(account, id)? else {
            return Ok(None);
        };
        let found: Option<(i64, String)> = self
            .conn
            .prepare_cached(
                "SELECT l.message, l.json FROM letter l JOIN message m ON m.seq = l.message
                 WHERE m.account = ?1 AND m.id = ?2",
            )?
            .query_row(params![account, id], |row| Ok((row.get(0)?, row.get(1)?)))
            .optional()?;
        let Some((seq, json)) = found else {
            return Ok(None);
        };
        self.run(
            "UPDATE letter SET used = ?2 WHERE message = ?1",
            params![seq, now],
        )?;
        let mut letter: Letter = from_json(&json)?;
        // Its marks have changed since.
        letter.summary = message;
        Ok(Some(letter))
    }

    pub fn has_letter(&self, account: i64, id: &str) -> Result<bool> {
        self.conn
            .prepare_cached(
                "SELECT EXISTS(SELECT 1 FROM letter l JOIN message m ON m.seq = l.message WHERE m.account = ?1 AND m.id = ?2)",
            )?
            .query_row(params![account, id], |row| row.get(0))
    }

    /// Keeps a letter that was fetched, so it opens without a network and its words are found.
    pub fn keep_letter(&mut self, account: i64, letter: &Letter, now: i64) -> Result<()> {
        let tx = self.conn.transaction()?;
        let seq: Option<i64> = tx
            .prepare_cached("SELECT seq FROM message WHERE account = ?1 AND id = ?2")?
            .query_row(params![account, letter.summary.id], |row| row.get(0))
            .optional()?;
        let Some(seq) = seq else {
            return Ok(());
        };
        let json = to_json(letter)?;
        tx.prepare_cached(
            "INSERT OR REPLACE INTO letter(message, json, bytes, used) VALUES (?1, ?2, ?3, ?4)",
        )?
        .execute(params![seq, json, json.len() as i64, now])?;
        index(&tx, seq, &letter.summary, Some(letter))?;
        let mut total: i64 =
            tx.query_row("SELECT COALESCE(SUM(bytes), 0) FROM letter", [], |r| {
                r.get(0)
            })?;
        while total > MAX_LETTERS {
            let (oldest, bytes): (i64, i64) = tx.query_row(
                "SELECT message, bytes FROM letter ORDER BY used LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            tx.execute("DELETE FROM letter WHERE message = ?1", [oldest])?;
            total -= bytes;
        }
        tx.commit()
    }

    /// Letters worth having before somebody asks: the newest of a folder that are not here.
    pub fn missing_letters(&self, account: i64, folder: &str, among: usize) -> Result<Vec<String>> {
        self.all(
            "SELECT id FROM (SELECT seq, id FROM message WHERE account = ?1 AND folder = ?2 AND state IS NULL
                ORDER BY at DESC LIMIT ?3)
             WHERE seq NOT IN (SELECT message FROM letter)",
            params![account, folder, among as i64],
            |row| row.get(0),
        )
    }

    // Drafts and settings

    pub fn drafts<T: for<'a> Deserialize<'a>>(&self, account: i64) -> Result<Vec<(String, T)>> {
        self.all(
            "SELECT id, json FROM draft WHERE account = ?1 ORDER BY id",
            [account],
            |row| Ok((row.get(0)?, from_json(&row.get::<_, String>(1)?)?)),
        )
    }

    pub fn draft<T: for<'a> Deserialize<'a>>(&self, account: i64, id: &str) -> Result<Option<T>> {
        self.conn
            .prepare_cached("SELECT json FROM draft WHERE account = ?1 AND id = ?2")?
            .query_row(params![account, id], |row| {
                from_json(&row.get::<_, String>(0)?)
            })
            .optional()
    }

    pub fn keep_draft<T: Serialize>(&self, account: i64, id: &str, draft: &T) -> Result<()> {
        self.run(
            "INSERT OR REPLACE INTO draft(account, id, json) VALUES (?1, ?2, ?3)",
            params![account, id, to_json(draft)?],
        )?;
        Ok(())
    }

    pub fn forget_draft(&self, account: i64, id: &str) -> Result<()> {
        self.run(
            "DELETE FROM draft WHERE account = ?1 AND id = ?2",
            params![account, id],
        )?;
        Ok(())
    }

    pub fn setting<T: for<'a> Deserialize<'a>>(&self, name: &str) -> Result<Option<T>> {
        let text: Option<String> = self
            .conn
            .prepare_cached("SELECT value FROM setting WHERE name = ?1")?
            .query_row([name], |row| row.get(0))
            .optional()?;
        // One from another version of the app counts as none.
        Ok(text.and_then(|text| serde_json::from_str(&text).ok()))
    }

    pub fn set_setting<T: Serialize>(&self, name: &str, value: &T) -> Result<()> {
        self.run(
            "INSERT OR REPLACE INTO setting(name, value) VALUES (?1, ?2)",
            params![name, to_json(value)?],
        )?;
        Ok(())
    }
}

fn heads(mut rows: rusqlite::Rows, limit: usize) -> Result<Vec<Head>> {
    let mut seen = HashSet::new();
    let mut heads = Vec::new();
    // Stepped through only as far as it takes, so a long list costs no more than a short one.
    while heads.len() < limit
        && let Some(row) = rows.next()?
    {
        let thread: String = row.get(0)?;
        if seen.insert(thread.clone()) {
            heads.push(Head {
                thread,
                at: row.get(1)?,
            });
        }
    }
    Ok(heads)
}

/// `is_seen` when the server has it, so a pass that reads everything again knows that it is there.
fn put(tx: &Transaction, account: i64, pass: i64, message: &Message, is_seen: bool) -> Result<()> {
    let more = to_json(&More::of(message))?;
    let labels = to_json(&message.label_ids)?;
    let before: Option<(i64, String, String, String)> = tx
        .prepare_cached(
            "SELECT seq, more, labels, folder FROM message WHERE account = ?1 AND id = ?2",
        )?
        .query_row(params![account, message.id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .optional()?;
    let seq = match &before {
        Some((seq, _, _, folder)) => {
            tx.prepare_cached(
                "UPDATE message SET thread = ?2, folder = ?3, at = ?4, is_read = ?5, is_starred = ?6, has_files = ?7,
                 state = ?8, labels = ?9, more = ?10, pass = CASE WHEN ?12 THEN ?11 ELSE pass END WHERE seq = ?1",
            )?
            .execute(params![
                seq,
                message.thread_id,
                message.folder_id,
                message.received_at,
                message.is_read,
                message.is_starred,
                message.has_attachments,
                message.send_state,
                labels,
                more,
                pass,
                is_seen
            ])?;
            if *folder != message.folder_id {
                tx.prepare_cached("UPDATE message SET previous = NULL WHERE seq = ?1")?
                    .execute([seq])?;
            }
            *seq
        }
        None => {
            tx.prepare_cached(
                "INSERT INTO message(account, id, thread, folder, at, is_read, is_starred, has_files, state, labels, more, pass)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            )?
            .execute(params![
                account,
                message.id,
                message.thread_id,
                message.folder_id,
                message.received_at,
                message.is_read,
                message.is_starred,
                message.has_attachments,
                message.send_state,
                labels,
                more,
                pass
            ])?;
            let seq = tx.last_insert_rowid();
            meet(tx, account, message)?;
            seq
        }
    };
    if before.as_ref().is_none_or(|(_, old, _, _)| *old != more) {
        index(tx, seq, message, None)?;
    }
    if message.send_state.is_some() {
        // What became of it is in the letter, and that goes on changing.
        tx.prepare_cached("DELETE FROM letter WHERE message = ?1")?
            .execute([seq])?;
    }
    if before.as_ref().is_none_or(|(_, _, old, _)| *old != labels) {
        tx.prepare_cached("DELETE FROM label_of WHERE message = ?1")?
            .execute([seq])?;
        for label in &message.label_ids {
            tx.prepare_cached(
                "INSERT OR IGNORE INTO label_of(account, label, message) VALUES (?1, ?2, ?3)",
            )?
            .execute(params![account, label, seq])?;
        }
    }
    Ok(())
}

/// Remembers who a message is from, or who one written here went to.
fn meet(tx: &Transaction, account: i64, message: &Message) -> Result<()> {
    let is_written = message.state() == Some(send_state::SENT);
    let people = match message.state() {
        None if message.spam_reasons.is_empty() => std::slice::from_ref(&message.from),
        Some(send_state::SENT) => &message.to[..],
        _ => return Ok(()),
    };
    for person in people {
        tx.prepare_cached(
            "INSERT INTO person(account, address, name, written, at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(account, address) DO UPDATE SET
                name = COALESCE(excluded.name, name), written = written + excluded.written, at = MAX(at, excluded.at)",
        )?
        .execute(params![
            account,
            person.address.to_lowercase(),
            person.name,
            is_written,
            message.received_at
        ])?;
    }
    Ok(())
}

fn index(tx: &Transaction, seq: i64, message: &Message, letter: Option<&Letter>) -> Result<()> {
    let names = |people: &[Person]| -> String {
        let all: Vec<String> = people
            .iter()
            .map(|p| format!("{} {}", p.name.as_deref().unwrap_or_default(), p.address))
            .collect();
        all.join(" ")
    };
    let mut recipients = names(&message.to);
    let mut body = message.snippet.clone();
    let mut files = String::new();
    if let Some(letter) = letter {
        for people in [&letter.cc, &letter.bcc] {
            recipients.push(' ');
            recipients.push_str(&names(people));
        }
        if let Some(text) = &letter.text {
            body = text.chars().take(MAX_INDEXED).collect();
        }
        for file in letter.attachments.iter().filter(|file| !file.inline) {
            files.push_str(&file.file_name);
            files.push(' ');
        }
    }
    tx.prepare_cached("DELETE FROM words WHERE rowid = ?1")?
        .execute([seq])?;
    tx.prepare_cached(
        "INSERT INTO words(rowid, subject, sender, recipients, body, files) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?
    .execute(params![
        seq,
        message.subject,
        names(std::slice::from_ref(&message.from)),
        recipients,
        body,
        files
    ])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(id: &str, kind: &str) -> Folder {
        Folder {
            id: id.to_owned(),
            kind: kind.to_owned(),
            name: kind.to_uppercase(),
            parent_id: None,
            position: 0,
            total: 0,
            unread: 0,
        }
    }

    fn person(address: &str) -> Person {
        Person {
            name: None,
            address: address.to_owned(),
        }
    }

    fn message(id: &str, at: i64) -> Message {
        Message {
            id: id.to_owned(),
            thread_id: format!("t-{id}"),
            folder_id: "inbox".to_owned(),
            from: person("kim@example.org"),
            to: vec![person("sam@example.com")],
            subject: format!("Subject {id}"),
            received_at: at,
            ..Message::default()
        }
    }

    fn changes(messages: Vec<Message>) -> Changes {
        Changes {
            next: "5".to_owned(),
            more: false,
            folders: vec![
                folder("inbox", "inbox"),
                folder("trash", "trash"),
                folder("spam", "spam"),
            ],
            labels: vec![Label {
                id: "work".to_owned(),
                name: "Work".to_owned(),
                color: "blue".to_owned(),
            }],
            messages,
            deleted: vec![],
        }
    }

    fn with(messages: Vec<Message>) -> (Db, i64) {
        let mut db = Db::in_memory().unwrap();
        let key = db.account("a1").unwrap();
        db.store(key, &changes(messages)).unwrap();
        (db, key)
    }

    fn threads(heads: &[Head]) -> Vec<&str> {
        heads.iter().map(|h| h.thread.as_str()).collect()
    }

    fn found(db: &Db, key: i64, text: &str) -> usize {
        db.find(key, &Query::parse(text), 100).unwrap().len()
    }

    #[test]
    fn a_message_comes_back_as_it_went_in() {
        let mut one = message("a", 7);
        one.label_ids = vec!["work".to_owned()];
        one.sent_at = Some(3);
        one.send_state = Some("failed".to_owned());
        one.send_problem = Some("No such address.".to_owned());
        one.send_at = Some(9);
        one.spam_reasons = vec!["words".to_owned()];
        one.is_answered = true;
        one.is_starred = true;
        one.has_attachments = true;
        one.size = 12;
        one.snippet = "It is".to_owned();
        let (db, key) = with(vec![one.clone()]);

        assert_eq!(db.message(key, "a").unwrap(), Some(one));
        assert_eq!(db.message(key, "b").unwrap(), None);
        assert_eq!(
            db.cursor(key).unwrap(),
            Cursor {
                next: "5".to_owned(),
                is_whole: true
            }
        );
    }

    #[test]
    fn a_list_has_each_conversation_once_by_its_newest() {
        let mut answer = message("c", 30);
        answer.thread_id = "t-a".to_owned();
        let mut away = message("d", 40);
        away.folder_id = "trash".to_owned();
        away.is_starred = true;
        let mut marked = message("b", 20);
        marked.is_read = true;
        marked.is_starred = true;
        marked.label_ids = vec!["work".to_owned()];
        let (db, key) = with(vec![message("a", 10), marked, answer, away]);
        let list = |filter: Filter, limit| db.list(key, &filter, limit).unwrap();
        let inbox = || "inbox".to_owned();

        assert_eq!(threads(&list(Filter::Folder(inbox()), 10)), ["t-a", "t-b"]);
        assert_eq!(
            list(Filter::Folder(inbox()), 1),
            [Head {
                thread: "t-a".to_owned(),
                at: 30
            }]
        );
        assert_eq!(threads(&list(Filter::Unread(inbox()), 10)), ["t-a"]);
        assert_eq!(
            threads(&list(Filter::Label("work".to_owned()), 10)),
            ["t-b"]
        );
        assert_eq!(threads(&list(Filter::Starred, 10)), ["t-b"]);
        assert_eq!(threads(&list(Filter::All, 10)), ["t-a", "t-b"]);
        assert_eq!(db.total(key, "inbox").unwrap(), 3);
        assert_eq!(db.unread(key).unwrap()["inbox"], 2);
        assert_eq!(db.thread(key, "t-a").unwrap().len(), 2);
    }

    #[test]
    fn starting_over_keeps_what_is_seen_again_and_drops_the_rest() {
        let (mut db, key) = with(vec![message("a", 1), message("b", 2), message("mine", 3)]);
        db.keep_draft(key, "mine", &"text").unwrap();

        db.start_over(key).unwrap();
        assert_eq!(db.list(key, &Filter::All, 9).unwrap().len(), 3);
        // A tap on one is not the server saying that it is still there.
        let mut tapped = message("a", 1);
        tapped.is_starred = true;
        db.put(key, &[tapped]).unwrap();
        let mut again = changes(vec![message("b", 2)]);
        again.folders.pop();
        db.store(key, &again).unwrap();

        assert_eq!(
            threads(&db.list(key, &Filter::All, 9).unwrap()),
            ["t-mine", "t-b"]
        );
        assert_eq!(db.folders(key).unwrap().len(), 2);
    }

    #[test]
    fn forgetting_an_account_leaves_the_other_one() {
        let (mut db, key) = with(vec![message("a", 1)]);
        let other = db.account("a2").unwrap();
        db.store(other, &changes(vec![message("a", 1)])).unwrap();
        db.queue(
            key,
            &Act {
                action: "read".to_owned(),
                message_ids: vec![],
                folder_id: None,
                label_id: None,
            },
        )
        .unwrap();

        db.forget(key).unwrap();

        assert_eq!(db.message(key, "a").unwrap(), None);
        assert!(db.queued(key).unwrap().is_empty());
        assert!(db.folders(key).unwrap().is_empty());
        assert_eq!(found(&db, other, "subject"), 1);
        // Its place may be taken by the next account, which then starts with nothing.
        let next = db.account("a3").unwrap();
        assert_eq!(
            db.cursor(next).unwrap(),
            Cursor {
                next: "0".to_owned(),
                is_whole: false
            }
        );
    }

    #[test]
    fn a_letter_is_kept_found_and_dropped_with_its_message() {
        let (mut db, key) = with(vec![message("a", 1)]);
        let letter = Letter {
            summary: message("a", 1),
            text: Some("The towels are packed".to_owned()),
            cc: vec![person("lee@example.org")],
            ..Letter::default()
        };
        assert!(!db.has_letter(key, "a").unwrap());
        assert_eq!(db.missing_letters(key, "inbox", 10).unwrap(), ["a"]);
        db.keep_letter(key, &letter, 1).unwrap();

        assert_eq!(db.letter(key, "a", 2).unwrap(), Some(letter));
        assert!(db.missing_letters(key, "inbox", 10).unwrap().is_empty());
        assert_eq!(found(&db, key, "towels"), 1);
        assert_eq!(found(&db, key, "to:lee"), 1);
        // A mark changes the message and not the letter.
        let mut read = message("a", 1);
        read.is_read = true;
        db.put(key, &[read]).unwrap();
        assert!(db.letter(key, "a", 3).unwrap().unwrap().summary.is_read);
        assert_eq!(found(&db, key, "towels"), 1);

        db.delete(key, &["a".to_owned()]).unwrap();
        assert_eq!(found(&db, key, "towels"), 0);
        let left: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM letter", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn a_search_narrows_by_every_operator() {
        let mut one = message("a", 1_000);
        one.subject = "Café plans".to_owned();
        one.from.name = Some("Kim Moss".to_owned());
        one.label_ids = vec!["work".to_owned()];
        one.has_attachments = true;
        one.is_starred = true;
        let mut spam = message("b", 90_000_000);
        spam.folder_id = "spam".to_owned();
        let (db, key) = with(vec![one, spam]);

        for (text, count) in [
            ("cafe", 1),
            ("CAF", 1),
            ("from:moss", 1),
            ("from:sam", 0),
            ("to:sam", 1),
            ("subject:plans label:WORK", 1),
            ("label:home", 0),
            ("in:inbox", 1),
            ("in:spam", 1),
            ("in:nowhere", 0),
            ("in:custom", 0),
            ("subject", 0),
            ("in:spam subject", 1),
            ("has:attachment is:unread is:starred", 1),
            ("is:read", 0),
            ("before:1970-01-02", 1),
            ("after:1970-01-02", 0),
            ("after:1970-01-02 in:spam", 1),
            ("after:never", 0),
        ] {
            assert_eq!(found(&db, key, text), count, "{text}");
        }
    }

    /// Text that would be SQL or index syntax if any of it were ever read as that.
    const HOSTILE: [&str; 7] = [
        "'; DROP TABLE message; --",
        "' OR '1'='1",
        "\" OR \"\"=\"",
        "words MATCH 'x' --",
        "%",
        "_",
        "\\",
    ];

    #[test]
    fn hostile_text_is_kept_as_it_is_and_finds_only_itself() {
        for text in HOSTILE {
            let mut odd = message(text, 5);
            odd.thread_id = text.to_owned();
            odd.folder_id = text.to_owned();
            odd.subject = format!("{text} zebra");
            odd.label_ids = vec![text.to_owned()];
            odd.from = Person {
                name: Some(text.to_owned()),
                address: "odd@example.org".to_owned(),
            };
            let (mut db, key) = with(vec![message("a", 1), odd.clone()]);
            let mut more = changes(vec![]);
            let mut own = folder(text, "custom");
            text.clone_into(&mut own.name);
            more.folders.push(own);
            more.labels.push(Label {
                id: text.to_owned(),
                name: text.to_owned(),
                color: "red".to_owned(),
            });
            more.next = text.to_owned();
            db.store(key, &more).unwrap();

            assert_eq!(db.message(key, text).unwrap(), Some(odd.clone()), "{text}");
            assert_eq!(db.cursor(key).unwrap().next, text);
            for filter in [
                Filter::Folder(text.to_owned()),
                Filter::Unread(text.to_owned()),
                Filter::Label(text.to_owned()),
            ] {
                assert_eq!(threads(&db.list(key, &filter, 9).unwrap()), [text]);
            }
            assert_eq!(db.thread(key, text).unwrap().len(), 1);
            assert_eq!(db.total(key, text).unwrap(), 1);
            let label = Query {
                label: Some(text.to_owned()),
                ..Query::default()
            };
            assert_eq!(db.find(key, &label, 9).unwrap().len(), 1);
            let place = Query {
                folder: Some(text.to_owned()),
                ..Query::default()
            };
            assert_eq!(db.find(key, &place, 9).unwrap().len(), 1);

            // As words, as an account, in the queue, as a draft and as a setting.
            assert!(found(&db, key, &format!("{text} zebra")) <= 1, "{text}");
            assert_eq!(db.people(key, text, 9).unwrap().len(), 1, "{text}");
            let other = db.account(text).unwrap();
            assert_ne!(other, key);
            let act = Act {
                action: text.to_owned(),
                message_ids: vec![text.to_owned()],
                folder_id: Some(text.to_owned()),
                label_id: None,
            };
            db.queue(key, &act).unwrap();
            assert_eq!(db.queued(key).unwrap()[0].1, act);
            db.keep_draft(key, text, &text).unwrap();
            assert_eq!(
                db.draft::<String>(key, text).unwrap().as_deref(),
                Some(text)
            );
            assert_eq!(
                db.drafts::<String>(key).unwrap(),
                [(text.to_owned(), text.to_owned())]
            );
            db.forget_draft(key, text).unwrap();
            db.set_setting(text, &text).unwrap();
            assert_eq!(db.setting::<String>(text).unwrap().as_deref(), Some(text));
            db.set_identities(key, text).unwrap();
            assert_eq!(db.identities(key).unwrap(), text);
            db.set_previous(key, text, Some(text)).unwrap();
            assert_eq!(db.previous(key, text).unwrap().as_deref(), Some(text));
            assert_eq!(db.previous(key, "a").unwrap(), None);
            let letter = Letter {
                summary: odd,
                text: Some(text.to_owned()),
                ..Letter::default()
            };
            db.keep_letter(key, &letter, 1).unwrap();
            assert!(db.has_letter(key, text).unwrap());
            assert!(!db.has_letter(key, "a").unwrap());

            db.delete(key, &[text.to_owned()]).unwrap();
            assert_eq!(db.message(key, text).unwrap(), None);
            // Nothing else was touched by any of it.
            assert!(db.message(key, "a").unwrap().is_some());
            assert_eq!(found(&db, key, "subject"), 1);
        }
    }

    #[test]
    fn people_are_found_by_what_they_are_called() {
        let mut sent = message("s", 1);
        sent.send_state = Some("sent".to_owned());
        sent.to = vec![Person {
            name: Some("Lee 100%".to_owned()),
            address: "Lee@example.org".to_owned(),
        }];
        let mut spam = message("x", 9);
        spam.from = person("bad@example.org");
        spam.spam_reasons = vec!["words".to_owned()];
        let mut named = message("n", 8);
        named.from.name = Some("Kim Moss".to_owned());
        let (db, key) = with(vec![message("a", 5), sent, spam, named]);
        let people = |words: &str| -> Vec<String> {
            db.people(key, words, 8)
                .unwrap()
                .into_iter()
                .map(|p| p.address)
                .collect()
        };

        assert_eq!(people("example"), ["lee@example.org", "kim@example.org"]);
        assert_eq!(people("moss"), ["kim@example.org"]);
        assert_eq!(people("100%"), ["lee@example.org"]);
        assert!(people("l%e").is_empty());
        assert!(people("l_e").is_empty());
        assert!(people("bad").is_empty());
    }

    #[test]
    fn a_file_that_is_no_database_is_replaced() {
        let folder = std::env::temp_dir().join(format!("runova-mail-db-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("mail.db");
        std::fs::write(
            &path,
            "not a database at all, but long enough to be looked at. ".repeat(40),
        )
        .unwrap();

        let db = Db::open(&path).unwrap();
        let key = db.account("a1").unwrap();
        drop(db);
        assert_eq!(Db::open(&path).unwrap().account("a1").unwrap(), key);

        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// A database with a message of the server, and words of the person that no server has.
    fn with_unsent(name: &str) -> (std::path::PathBuf, i64) {
        let folder = std::env::temp_dir().join(format!("{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        let mut db = Db::open(&folder.join("mail.db")).unwrap();
        let key = db.account("a1").unwrap();
        db.put(key, &[message("m1", 1)]).unwrap();
        db.keep_draft(key, "d1", &"words of mine").unwrap();
        db.set_setting("undo", &20).unwrap();
        (folder, key)
    }

    #[test]
    fn what_only_the_phone_has_outlives_a_change_of_the_tables() {
        let (folder, key) = with_unsent("runova-mail-version");
        let path = folder.join("mail.db");
        for version in [
            "PRAGMA user_version = 99",
            "PRAGMA user_version = 7; DROP TABLE words",
        ] {
            Connection::open(&path)
                .unwrap()
                .execute_batch(version)
                .unwrap();

            let db = Db::open(&path).unwrap();

            assert_eq!(db.account("a1").unwrap(), key);
            assert_eq!(
                db.draft::<String>(key, "d1").unwrap().unwrap(),
                "words of mine"
            );
            assert_eq!(db.setting::<i64>("undo").unwrap(), Some(20));
            // The rest is read again from the server.
            assert_eq!(db.message(key, "m1").unwrap(), None);
            assert_eq!(db.cursor(key).unwrap().next, "0");
            assert!(!db.cursor(key).unwrap().is_whole);
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_database_that_is_in_use_is_not_thrown_away() {
        let (folder, key) = with_unsent("runova-mail-busy");
        let path = folder.join("mail.db");
        let other = Connection::open(&path).unwrap();
        other
            .execute_batch(
                "PRAGMA user_version = 99; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE",
            )
            .unwrap();

        assert!(Db::open(&path).is_err());
        drop(other);

        let db = Db::open(&path).unwrap();
        assert!(db.draft::<String>(key, "d1").unwrap().is_some());
        drop(db);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
