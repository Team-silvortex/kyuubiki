use kyuubiki_headless_sdk::{KyuubikiAgentClient, KyuubikiSession};
use serde_json::json;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::thread;
use std::time::{Duration, Instant};

pub const POLL: Duration = Duration::from_millis(5);
pub const HOLD: &str = "hold-until-the-client-disconnects";
pub const BUSY: &str = r#"{"error":"temporary"}"#;
pub const MISSING: &str = r#"{"error":"result_not_found"}"#;
pub const LIMIT: Duration = Duration::from_secs(3);
pub const POST: &str = "POST /api/v1/fem/truss-3d/jobs";
pub const STATUS: &str = "GET /api/v1/jobs/owned-1";
pub const READ: &str = "GET /api/v1/results/owned-1";
pub const SENT: &str = r#"{"job":{"job_id":"owned-1","status":"queued"}}"#;
pub const END: &str = r#"{"job":{"job_id":"owned-1","status":"completed","progress":1.0}}"#;
pub const RESULT: &str = r#"{"job_id":"owned-1","result":{"max_displacement":0.0004}}"#;

// Each request consumes one reply. An empty reply simulates a lost response
// after accepting the entire request. No listener is left running on failure.
pub fn with_service(replies: &[(&str, &str)], run: impl FnOnce(&KyuubikiAgentClient)) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    let agent =
        KyuubikiAgentClient::new(KyuubikiSession::from_control_plane(&endpoint, None).unwrap());
    thread::scope(|threads| {
        let server = threads.spawn(move || {
            for &(path, body) in replies {
                let start = Instant::now();
                let mut stream = loop {
                    match listener.accept() {
                        Ok((stream, _)) => break stream,
                        Err(e)
                            if e.kind() == std::io::ErrorKind::WouldBlock
                                && start.elapsed() < LIMIT =>
                        {
                            thread::sleep(Duration::from_millis(1))
                        }
                        Err(e) => panic!("missing {path}: {e}"),
                    }
                };
                stream.set_nonblocking(false).unwrap();
                stream.set_read_timeout(Some(LIMIT)).unwrap();
                let mut input = BufReader::new(&stream);
                let mut first = String::new();
                input.read_line(&mut first).unwrap();
                assert_eq!(first.trim(), format!("{path} HTTP/1.1"));
                let mut len = 0;
                for line in input.by_ref().lines() {
                    let line = line.unwrap();
                    if line.is_empty() {
                        break;
                    }
                    if let Some(n) = line.strip_prefix("Content-Length: ") {
                        len = n.parse().unwrap();
                    }
                }
                let mut bytes = vec![0; len];
                input.read_exact(&mut bytes).unwrap();
                if path == POST {
                    assert_eq!(
                        serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(),
                        json!({"test":1})
                    );
                }
                if body == HOLD {
                    // Receive a complete request, but withhold the response. Wait
                    // for the client to actually time out, not for a fixed delay.
                    match input.read(&mut [0]) {
                        Ok(0) => (),
                        Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset => (),
                        other => panic!("expected a disconnect after {path}: {other:?}"),
                    }
                } else if !body.is_empty() {
                    let status = match body {
                        BUSY => "503 Unavailable",
                        MISSING => "404 Not Found",
                        _ => "200 OK",
                    };
                    write!(
                        stream,
                        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                    .unwrap();
                }
            }
        });
        run(&agent);
        server.join().unwrap();
    });
}
