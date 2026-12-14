//! The address the app knows: calls go on to the server behind it, and the hub is answered here.

use futures_util::{SinkExt, StreamExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;
use tokio_tungstenite::tungstenite::Message;

pub fn open(server: String, news: broadcast::Sender<i64>) -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async move {
            let listener = TcpListener::from_std(listener).unwrap();
            while let Ok((stream, _)) = listener.accept().await {
                tokio::spawn(answer(stream, server.clone(), news.subscribe()));
            }
        });
    });
    url
}

async fn answer(mut stream: TcpStream, server: String, news: broadcast::Receiver<i64>) {
    let mut start = [0_u8; 32];
    // The first line comes in one piece, as the app writes it in one.
    let Ok(length) = stream.peek(&mut start).await else {
        return;
    };
    if String::from_utf8_lossy(&start[..length]).contains(" /hubs/mail") {
        return hub(stream, news).await;
    }
    let address = server.trim_start_matches("http://");
    if let Ok(mut behind) = TcpStream::connect(address).await {
        let _ = tokio::io::copy_bidirectional(&mut stream, &mut behind).await;
    }
}

async fn hub(stream: TcpStream, mut news: broadcast::Receiver<i64>) {
    let Ok(mut socket) = tokio_tungstenite::accept_async(stream).await else {
        return;
    };
    let _handshake = socket.next().await;
    let _ = socket.send(Message::text("{}\u{1e}")).await;
    loop {
        tokio::select! {
            said = socket.next() => {
                if !matches!(said, Some(Ok(_))) {
                    return;
                }
            }
            revision = news.recv() => {
                let Ok(revision) = revision else { return };
                let event = format!(
                    "{{\"type\":1,\"target\":\"MailChanged\",\"arguments\":[{revision}]}}\u{1e}"
                );
                let _ = socket.send(Message::text(event)).await;
            }
        }
    }
}
