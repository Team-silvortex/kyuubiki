//! One private, bounded pair of inherited pipes per native study. No listener,
//! filesystem rendezvous, provider credentials or generic desktop RPC.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read, Write},
    sync::{Arc, Mutex, mpsc},
    time::{Duration, Instant},
};
use tauri::ipc::Channel;

const CLOSED: &str = "study:closed";
const LIMIT: u64 = 1024 * 1024;
const TTL: Duration = Duration::from_secs(16 * 60);

pub(crate) fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Frame {
    version: u8,
    id: String,
    seq: u32,
    data: Value,
}

fn allowed(data: &Value, from_hub: bool) -> bool {
    let Some(operation) = data["type"].as_str() else {
        return false;
    };
    let permitted = if from_hub {
        matches!(
            operation,
            "open" | "begin" | "choice" | "pulse" | "stop" | "settled" | "program" | "focus"
        )
    } else {
        matches!(operation, "ready" | "event" | "result" | "ack" | "leave")
    };
    permitted && public_payload(data)
}

fn public_payload(value: &Value) -> bool {
    match value {
        Value::Array(items) => items.iter().all(public_payload),
        Value::Object(fields) => fields.iter().all(|(name, value)| {
            !matches!(
                name.to_ascii_lowercase().as_str(),
                "apikey"
                    | "api_key"
                    | "authorization"
                    | "headers"
                    | "token"
                    | "secret"
                    | "password"
                    | "savedrevision"
                    | "completesaved"
            ) && public_payload(value)
        }),
        _ => true,
    }
}

fn read_frame(reader: &mut impl BufRead, id: &str, seq: u32, from_hub: bool) -> Result<Value, ()> {
    let mut bytes = Vec::new();
    reader
        .take(LIMIT + 1)
        .read_until(b'\n', &mut bytes)
        .map_err(|_| ())?;
    if bytes.len() as u64 > LIMIT || bytes.last() != Some(&b'\n') {
        return Err(());
    }
    let message: Frame = serde_json::from_slice(&bytes).map_err(|_| ())?;
    if message.version != 1
        || message.id != id
        || message.seq != seq
        || !allowed(&message.data, from_hub)
    {
        return Err(());
    }
    Ok(message.data)
}

fn terminal(data: &Value) -> bool {
    matches!(data["type"].as_str(), Some("ack" | "leave"))
}

// Workbench may stay open after handback. Dropping std::io::Stdout does
// not close the process handle, so explicitly release the Hub reader after
// draining ordered messages. A final ack/leave already does this itself.
fn write_frames(
    mut output: impl Write,
    queue: mpsc::Receiver<(Vec<u8>, bool)>,
    started: Instant,
    editor_id: Option<&str>,
) -> std::io::Result<()> {
    let mut seq = 0;
    while let Ok((bytes, last)) = queue.recv_timeout(TTL.saturating_sub(started.elapsed())) {
        if started.elapsed() >= TTL {
            break;
        }
        output.write_all(&bytes)?;
        output.flush()?;
        if last {
            return Ok(());
        }
        seq += 1;
    }
    if let Some(id) = editor_id {
        let end = Frame {
            version: 1,
            id: id.into(),
            seq,
            data: serde_json::json!({"type":"leave"}),
        };
        serde_json::to_writer(&mut output, &end)?;
        output.write_all(b"\n")?;
        output.flush()?;
    }
    Ok(())
}

struct Active {
    id: String,
    generation: Arc<()>,
    started: Instant,
    from_hub: bool,
    outgoing: mpsc::SyncSender<(Vec<u8>, bool)>,
    next: u32,
}

#[derive(Clone, Default)]
pub(crate) struct Link(Arc<Mutex<Option<Active>>>);

impl Link {
    // Take the slot before opening OS resources. In particular, two concurrent
    // grants must not spawn two editors and discover the conflict afterwards.
    pub(crate) fn connect<R, W, T>(
        &self,
        id: String,
        from_hub: bool,
        events: Channel<Value>,
        open: impl FnOnce() -> Result<(R, W, T), &'static str>,
    ) -> Result<T, &'static str>
    where
        R: Read + Send + 'static,
        W: Write + Send + 'static,
    {
        let mut owner = self.0.lock().map_err(|_| CLOSED)?;
        if !valid_id(&id)
            || owner
                .as_ref()
                .is_some_and(|run| run.started.elapsed() < TTL)
        {
            return Err("study:busy");
        }
        let (input, output, result) = open()?;
        let generation = Arc::new(());
        let (outgoing, receiver) = mpsc::sync_channel(8);
        let started = Instant::now();
        *owner = Some(Active {
            id: id.clone(),
            generation: generation.clone(),
            started,
            from_hub,
            outgoing,
            next: 0,
        });
        let sender = self.clone();
        let writing = generation.clone();
        let sender_id = id.clone();
        std::thread::spawn(move || {
            let editor = (!from_hub).then_some(sender_id.as_str());
            let _ = write_frames(output, receiver, started, editor);
            sender.close(&sender_id, Some(&writing));
        });
        let listener = self.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(input);
            for seq in 0..32_768 {
                let Ok(data) = read_frame(&mut reader, &id, seq, !from_hub) else {
                    break;
                };
                if !listener.current(&generation) {
                    return;
                }
                let terminal = terminal(&data);
                if events.send(data).is_err() {
                    break;
                }
                if terminal {
                    listener.close(&id, Some(&generation));
                    return;
                }
            }
            // EOF revokes only this visit. A user may keep the editor open.
            listener.close(&id, Some(&generation));
            let _ = events.send(serde_json::json!({"type":"leave"}));
        });
        Ok(result)
    }

    fn current(&self, generation: &Arc<()>) -> bool {
        self.0.lock().is_ok_and(|owner| {
            owner.as_ref().is_some_and(|v| {
                Arc::ptr_eq(&v.generation, generation) && v.started.elapsed() < TTL
            })
        })
    }

    pub(crate) fn send(&self, id: &str, data: Value) -> Result<(), &'static str> {
        let mut owner = self.0.lock().map_err(|_| CLOSED)?;
        let active = owner
            .as_mut()
            .filter(|v| v.id == id && v.started.elapsed() < TTL)
            .ok_or(CLOSED)?;
        if active.next >= 32_768 || !allowed(&data, active.from_hub) {
            return Err("study:message");
        }
        let last = terminal(&data);
        let mut bytes = serde_json::to_vec(&Frame {
            version: 1,
            id: active.id.clone(),
            seq: active.next,
            data,
        })
        .map_err(|_| CLOSED)?;
        bytes.push(b'\n');
        if bytes.len() as u64 > LIMIT {
            return Err("study:size");
        }
        active
            .outgoing
            .try_send((bytes, last))
            .map_err(|_| CLOSED)?;
        active.next += 1;
        Ok(())
    }

    pub(crate) fn close(&self, id: &str, generation: Option<&Arc<()>>) {
        if let Ok(mut owner) = self.0.lock()
            && owner.as_ref().is_some_and(|v| {
                v.id == id && generation.is_none_or(|g| Arc::ptr_eq(&v.generation, g))
            })
        {
            owner.take();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn busy_never_opens_a_second_editor_and_a_stale_worker_cannot_close_a_retry() {
        let link = Link::default();
        let id = "1".repeat(32);
        let generation = Arc::new(());
        let (tx, _rx) = mpsc::sync_channel(1);
        *link.0.lock().unwrap() = Some(Active {
            id: id.clone(),
            generation: generation.clone(),
            started: Instant::now(),
            from_hub: true,
            outgoing: tx,
            next: 0,
        });
        assert_eq!(
            link.connect::<std::io::Empty, std::io::Sink, ()>(
                "2".repeat(32),
                true,
                Channel::new(|_| Ok(())),
                || panic!("already running; must not open a window")
            ),
            Err("study:busy")
        );
        let retry = Arc::new(());
        link.0.lock().unwrap().as_mut().unwrap().generation = retry.clone();
        link.close(&id, Some(&generation));
        assert!(link.current(&retry));
        assert!(!link.current(&generation));
        link.close(&id, None);
        assert!(!link.current(&retry));
    }

    #[test]
    fn editor_releases_the_hub_reader_while_its_window_stays_open() {
        // The real editor writes via stdout. Its OS handle lives as long as
        // the process, even when the writer thread has dropped its Stdout.
        let (to_editor, hub) = std::io::pipe().unwrap();
        let (from_editor, editor) = std::io::pipe().unwrap();
        let _still_open = editor.try_clone().unwrap();
        let id = "a".repeat(32);
        let link = Link::default();
        link.connect(id.clone(), false, Channel::new(|_| Ok(())), || {
            Ok((to_editor, editor, ()))
        })
        .unwrap();
        link.send(&id, json!({"type":"event","data":{"type":"progress"}}))
            .unwrap();
        let (done, wait) = mpsc::channel();
        std::thread::spawn(move || {
            let mut input = BufReader::new(from_editor);
            let progress = read_frame(&mut input, &id, 0, false);
            let terminal = read_frame(&mut input, &id, 1, false);
            let _ = done.send((progress, terminal));
        });
        drop(hub);
        let (progress, terminal) = wait
            .recv_timeout(Duration::from_secs(2))
            .expect("do not wait for the user to close the editor");
        assert_eq!(progress.unwrap()["type"], "event");
        assert_eq!(terminal.unwrap(), json!({"type":"leave"}));
    }

    #[test]
    fn completed_and_manual_visits_have_exactly_one_terminal_frame() {
        for kind in ["ack", "leave"] {
            let (tx, rx) = mpsc::sync_channel(1);
            let mut bytes = Vec::new();
            let data = json!({"type":kind});
            let line = format!("{data}\n");
            tx.send((line.as_bytes().to_vec(), terminal(&data)))
                .unwrap();
            drop(tx);
            write_frames(&mut bytes, rx, Instant::now(), Some("editor")).unwrap();
            assert_eq!(bytes, line.as_bytes());
        }
    }

    #[test]
    fn failed_open_does_not_consume_the_grant_slot() {
        let link = Link::default();
        for _ in 0..2 {
            assert_eq!(
                link.connect::<std::io::Empty, std::io::Sink, ()>(
                    "a".repeat(32),
                    true,
                    Channel::new(|_| Ok(())),
                    || Err("study:launch")
                ),
                Err("study:launch")
            );
        }
    }

    #[test]
    fn only_ordered_bounded_messages_for_this_visit_and_direction() {
        let id = "9".repeat(32);
        assert!(valid_id(&id));
        assert!(!valid_id(&"X".repeat(32)));
        let data = json!({"type":"event","body":{"type":"manual"}});
        let bytes = format!("{}\n", json!({"version":1,"id":id,"seq":2,"data":data}));
        let read = |target: &str, seq, side| read_frame(&mut bytes.as_bytes(), target, seq, side);
        assert_eq!(read(&id, 2, false).unwrap(), data);
        assert!(read(&id, 2, true).is_err());
        assert!(read(&id, 3, false).is_err());
        assert!(read(&"8".repeat(32), 2, false).is_err());
        assert!(read_frame(&mut bytes.trim_end().as_bytes(), &id, 2, false).is_err());
        assert!(
            read_frame(
                &mut vec![b'x'; LIMIT as usize + 1].as_slice(),
                &id,
                2,
                false
            )
            .is_err()
        );
    }

    #[test]
    fn no_connection_or_generic_command_can_cross_the_pipe() {
        for key in [
            "Authorization",
            "apiKey",
            "api_key",
            "savedRevision",
            "token",
            "headers",
        ] {
            assert!(!allowed(
                &json!({"type":"begin","brief":[{(key):"never"}]}),
                true
            ));
        }
        assert!(!allowed(
            &json!({"type":"invoke","command":"service_start"}),
            true
        ));
        assert!(allowed(
            &json!({"type":"program","scope":{"window":"workbench"}}),
            true
        ));
        assert!(!allowed(&json!({"type":"program"}), false));
    }
}
