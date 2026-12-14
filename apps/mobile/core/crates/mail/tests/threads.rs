//! A phone calls the core from threads of its own, which know nothing of Tokio. The other tests run
//! inside of it, so what only works there looks fine to them (E167).

mod common;

use common::mailbox::mail;
use common::{App, FakeServer, SAM};
use runova_mail::accounts::tag_of;
use runova_mail::acts::Action;
use runova_mail::letter::Paper;
use runova_mail::news::{MailNews, ReplyState};
use std::future::Future;
use std::pin::pin;
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};
use std::thread::{self, Thread};

struct Unpark(Thread);

impl Wake for Unpark {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

/// Waits for it on a thread that was never in Tokio, as the bindings of Kotlin and Swift do.
fn on_the_phone<T: Send>(call: impl Future<Output = T> + Send) -> T {
    thread::scope(|scope| {
        let waiting = scope.spawn(|| {
            let waker = Waker::from(Arc::new(Unpark(thread::current())));
            let mut call = pin!(call);
            loop {
                match call.as_mut().poll(&mut Context::from_waker(&waker)) {
                    Poll::Ready(value) => return value,
                    Poll::Pending => thread::park(),
                }
            }
        });
        waiting.join().unwrap()
    })
}

#[tokio::test]
async fn every_call_works_on_a_thread_of_the_phone() {
    let server = FakeServer::start();
    let app = App::signed_in(&server).await;
    app.core.pause();
    for subject in ["Keys", "Lunch"] {
        server.edit(|s| s.sam().add(mail("noor@example.org", subject)));
    }
    let core = &app.core;
    let sam = || SAM.to_owned();
    let paper = || Paper {
        ink: "#111".to_owned(),
        link: "#00f".to_owned(),
        is_dark: false,
    };

    let mut letters = on_the_phone(core.news(tag_of(SAM))).unwrap().letters;
    let (first, second) = (letters.remove(0), letters.remove(0));
    let id = first.message.clone();
    on_the_phone(core.letter(sam(), id.clone(), paper(), false)).unwrap();
    on_the_phone(core.original(sam(), id.clone())).unwrap();
    // It has none, which the core has to find out first.
    on_the_phone(core.file(sam(), id, 0)).unwrap_err();
    on_the_phone(core.act_on_news(first, Action::Archive)).unwrap();
    let answered = on_the_phone(core.reply_to_news(second, "At noon".to_owned()));
    assert_eq!(answered.unwrap(), ReplyState::Sent);
    on_the_phone(core.suggest("noor".to_owned())).unwrap();
    // Nothing is being written.
    on_the_phone(core.below(paper())).unwrap_err();
    on_the_phone(core.push_link()).unwrap();
    on_the_phone(core.profile(sam())).unwrap();
    on_the_phone(core.identities(sam())).unwrap();

    let url = server.url.clone();
    let extension = MailNews::start(app.vault.clone(), Arc::new(move |_| url.clone())).unwrap();
    on_the_phone(extension.look(tag_of(SAM))).unwrap();
}
