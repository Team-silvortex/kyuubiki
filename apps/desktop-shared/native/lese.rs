//! A single bounded VM per desktop process. The application owns the registered
//! objects; the VM has no access to desktop commands, the network, or storage.
use leselang_registered_host::{Transport, run_registered_v3_detailed};
use serde_json::{Value, json};
use std::{
    sync::{
        Mutex,
        mpsc::{Receiver, SyncSender, sync_channel},
    },
    time::{Duration, Instant},
};
use tauri::{WebviewWindow, ipc::Channel};

const CLOSED: &str = "lese:closed";
const LIMIT: usize = 32 * 1024;
const TIME: Duration = Duration::from_secs(15);
static ACTIVE: Mutex<Option<Pending>> = Mutex::new(None);

struct Pending {
    session: String,
    request: Option<u64>,
    sender: SyncSender<Option<Value>>,
    cancelled: bool,
}

struct Visit {
    session: String,
    until: Instant,
    receiver: Receiver<Option<Value>>,
}

impl Visit {
    fn open(session: &str) -> Result<Self, &'static str> {
        let mut owner = ACTIVE.lock().map_err(|_| CLOSED)?;
        if owner.is_some() {
            return Err("lese:busy");
        }
        let (sender, receiver) = sync_channel(1);
        *owner = Some(Pending {
            session: session.into(),
            request: None,
            sender,
            cancelled: false,
        });
        Ok(Self {
            session: session.into(),
            until: Instant::now() + TIME,
            receiver,
        })
    }

    fn pending(&self, request_id: u64) -> Result<(), String> {
        let mut owner = ACTIVE.lock().map_err(|_| CLOSED)?;
        let live = owner
            .as_mut()
            .filter(|run| !run.cancelled && run.session == self.session)
            .ok_or(CLOSED)?;
        live.request = Some(request_id);
        Ok(())
    }

    fn live(&self) -> bool {
        Instant::now() < self.until
            && ACTIVE.lock().is_ok_and(|owner| {
                owner
                    .as_ref()
                    .is_some_and(|run| !run.cancelled && run.session == self.session)
            })
    }
}

impl Drop for Visit {
    fn drop(&mut self) {
        if let Ok(mut owner) = ACTIVE.lock() {
            *owner = None;
        }
    }
}

struct Wire<F> {
    visit: Visit,
    dispatch: F,
    started: bool,
}

impl<F: Fn(&Value) -> Result<(), String>> Transport for Wire<F> {
    fn is_live(&self) -> bool {
        self.visit.live()
    }

    fn exchange(&mut self, request: Value) -> Result<Value, String> {
        self.started = true;
        if !self.is_live() || request["session"] != self.visit.session {
            return Err(CLOSED.into());
        }
        let id = request["request_id"].as_u64().ok_or(CLOSED)?;
        let budget = Duration::from_millis(request["budget_ms"].as_u64().ok_or(CLOSED)?.min(5000));
        let until = self.visit.until.min(Instant::now() + budget);
        self.visit.pending(id)?;
        (self.dispatch)(&request)?;
        let reply = self
            .visit
            .receiver
            .recv_timeout(until.saturating_duration_since(Instant::now()))
            .ok()
            .flatten()
            .ok_or(CLOSED)?;
        if !self.is_live() || Instant::now() >= until {
            return Err(CLOSED.into());
        }
        // The registered host also checks scope, sequence, operation and typed reply.
        Ok(reply)
    }
}

fn deliver(session: &str, reply: Option<Value>) -> Result<(), &'static str> {
    let mut owner = ACTIVE.lock().map_err(|_| CLOSED)?;
    let run = owner
        .as_mut()
        .filter(|r| !r.cancelled && r.session == session)
        .ok_or(CLOSED)?;
    if let Some(value) = reply.as_ref() {
        if value["session"] != session
            || run.request.is_none()
            || value["request_id"].as_u64() != run.request
            || value.to_string().len() > LIMIT
        {
            return Err("lese:stale");
        }
    } else {
        run.cancelled = true;
    }
    run.request = None;
    run.sender.try_send(reply).map_err(|_| CLOSED)
}

// Only an admission failure before the very first exchange is safe to correct.
// VM text (including source fragments, names and argument values) stays private.
fn rejection(message: &str, syntax: Option<(&str, usize, usize)>, started: bool) -> String {
    if started {
        return "lese:transport".into();
    }
    let reason = match message {
        "syntax rejected" => {
            if let Some((code, line, column)) = syntax
                && let Some(code) = code.strip_prefix("LSE")
                && code.len() == 4
                && code.bytes().all(|b| b.is_ascii_digit())
            {
                return format!("lese:admission:lse{code}:{line}:{column}");
            }
            "syntax"
        }
        "catalog expression control source rejected" => "control",
        "catalog expression operation signature rejected" => "operation",
        "catalog expression local is not bound" => "binding",
        "catalog expression scalar source rejected"
        | "catalog expression bound projection rejected"
        | "catalog expression operand must be pure and scalar"
        | "catalog expression whole cold type admission rejected" => "operand",
        "catalog program helper named signature rejected"
        | "catalog program pure scalar helper operands rejected"
        | "catalog program helper dependencies rejected"
        | "function declaration name is reserved"
        | "function declaration name is duplicated" => "helper",
        "catalog program compilation work limit exceeded"
        | "catalog program expansion nesting limit exceeded" => "complexity",
        "task result must be scalar; native identities cannot leave the worker" => "result",
        "task entry requires zero or one named string parameter"
        | "designated entry declaration is missing"
        | "missing required named argument"
        | "unknown named argument key"
        | "named argument count exceeds parameter count" => "entry",
        _ => return "lese:transport".into(),
    };
    format!("lese:admission:{reason}")
}

fn execute(
    scope: Value,
    source: String,
    arguments: Value,
    dispatch: impl Fn(&Value) -> Result<(), String>,
) -> Result<String, String> {
    if scope["window"].as_str() != Some(host_binding()?.1)
        || scope.to_string().len() > 512
        || source.len() > 8192
        || arguments.to_string().len() > 8192
    {
        return Err("lese:input".into());
    }
    let visit = Visit::open(scope["session"].as_str().ok_or("lese:scope")?)?;
    let start = json!({"agent_worker_version":3,"kind":"start","input_mode":"single_string",
        "scope":scope,"source":source,"arguments":arguments})
    .to_string();
    let mut wire = Wire {
        visit,
        dispatch,
        started: false,
    };
    let result = run_registered_v3_detailed(&mut wire, start.as_bytes(), None);
    if !wire.is_live() {
        return Err(CLOSED.into());
    }
    result.map_err(|error| {
        let syntax = error
            .first_syntax()
            .map(|(code, range)| (code, range.start.line, range.start.column));
        rejection(&error.to_string(), syntax, wire.started)
    })
}

// Hub and Installer both use a "main" webview. The native binary, not
// the caller's scope, determines which Lese endpoint that label owns.
fn host_binding() -> Result<(&'static str, &'static str), &'static str> {
    match env!("CARGO_PKG_NAME") {
        "kyuubiki-hub-gui" => Ok(("main", "hub")),
        "kyuubiki-installer-gui" => Ok(("main", "installer")),
        "kyuubiki-workbench-gui" => Ok(("study", "workbench")),
        _ => Err(CLOSED),
    }
}

#[tauri::command]
pub(crate) async fn lese_execute(
    window: WebviewWindow,
    scope: Value,
    source: String,
    arguments: Value,
    effects: Channel<Value>,
) -> Result<String, String> {
    if window.label() != host_binding()?.0 {
        return Err(CLOSED.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        execute(scope, source, arguments, |request| {
            effects.send(request.clone()).map_err(|_| CLOSED.into())
        })
    })
    .await
    .map_err(|_| CLOSED)?
}

#[tauri::command]
pub(crate) fn lese_reply(
    window: WebviewWindow,
    session: String,
    reply: Option<Value>,
) -> Result<(), &'static str> {
    if window.label() != host_binding()?.0 {
        return Err(CLOSED);
    }
    deliver(&session, reply)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_shell_accepts_only_its_own_endpoint() {
        let (label, host) = host_binding().unwrap();
        assert_eq!(env!("CARGO_PKG_NAME"), format!("kyuubiki-{host}-gui"));
        assert_eq!(label, if host == "workbench" { "study" } else { "main" });
        for peer in ["hub", "workbench", "installer", "main", "study", ""] {
            if peer != host {
                let scope = json!({"window":peer,"epoch":"epoch","session":"other"});
                assert_eq!(
                    execute(scope, "fn main() = true".into(), json!({}), |_| panic!()),
                    Err("lese:input".into())
                );
            }
        }
    }

    static VM: Mutex<()> = Mutex::new(());

    #[test]
    fn admission_errors_are_bounded_and_only_before_the_first_exchange() {
        let _guard = VM.lock().unwrap_or_else(|e| e.into_inner());
        let (_, host) = host_binding().unwrap();
        let scope = json!({"window":host,"epoch":"epoch","session":"admission"});
        let reject = |source: &str| {
            execute(scope.clone(), source.into(), json!({}), |_| {
                panic!("invalid source reached the GUI")
            })
            .unwrap_err()
        };
        let invalid = "fn main() =\n  gui.find(name: \"梁\", unexpected)";
        assert_eq!(
            reject(invalid),
            format!(
                "lese:admission:lse1106:2:{}",
                "  gui.find(name: \"梁\", unexpected)".chars().count()
            )
        );
        assert_eq!(
            reject("fn main() = \"草稿\u{1f980}\r\n今天\\q完成\""),
            "lese:admission:lse1108:2:3"
        );
        let deep = format!(
            "fn main() = {}true{}",
            "bind(x: true, body: ".repeat(20),
            ")".repeat(20)
        );
        assert!(reject(&deep).starts_with("lese:admission:lse1110:1:"));
        assert_eq!(reject("fn main() = missing"), "lese:admission:control");
        // Four field writes followed by a click and receipt require 17 GUI
        // operations. The pinned worker rejects this before dispatch.
        let over_limit = r#"fn write(k: string, v: string) =
            bind(h: gui.find(name: k), body:
            bind(r: gui.observe(target: h), body:
            gui.set_text(target: h, expected_revision: field(value: r, name: "revision"), text: v)))
        fn main() =
            bind(x0: write(k: "nodes", v: "[]"), body:
            bind(x1: write(k: "members", v: "[]"), body:
            bind(x2: write(k: "inspect", v: "focus"), body:
            bind(x3: write(k: "label", v: "Design"), body:
            bind(b: gui.find(name: "solve"), body:
            bind(s: gui.observe(target: b), body:
            bind(sent: gui.click(target: b, expected_revision: field(value: s, name: "revision")), body:
            bind(p: gui.find(name: "receipt"), body:
            bind(v: gui.observe(target: p), body:
            field(value: v, name: "value"))))))))))"#;
        assert_eq!(reject(over_limit), "lese:admission:control");
        assert_eq!(
            reject("fn main() = gui.find(handle: \"private\")"),
            "lese:admission:operation"
        );
        assert_eq!(
            reject("fn main(foo: string) = true"),
            "lese:admission:entry"
        );
        assert_eq!(
            reject("fn main() = gui.find(name: \"private\")"),
            "lese:admission:result"
        );
        let syntax = Some(("LSE1108", 2, 3));
        assert_eq!(
            rejection("syntax rejected: private", syntax, false),
            "lese:transport"
        );
        assert_eq!(rejection("syntax rejected", syntax, true), "lese:transport");
        let exchanges = std::cell::Cell::new(0);
        let report = execute(scope, "fn main() = true".into(), json!({}), |_| {
            exchanges.set(exchanges.get() + 1);
            Err("syntax rejected".into())
        })
        .unwrap();
        assert_eq!(exchanges.get(), 1);
        let failure: Value = serde_json::from_str(&report).unwrap();
        assert_eq!(failure["status"], "failed");
        assert_eq!(failure["possible_partial_effects"], true);
    }

    #[test]
    fn isolated_vm_rejects_stale_duplicate_and_late_replies() {
        let _guard = VM.lock().unwrap_or_else(|e| e.into_inner());
        let (_, host) = host_binding().unwrap();
        let scope = json!({"window":host,"epoch":"epoch","session":"visit_1"});
        let result = execute(scope.clone(), "fn main() = true".into(), json!({}), |req| {
            assert_eq!(req["operation"], "gui.list");
            assert!(matches!(Visit::open("other"), Err("lese:busy")));
            assert!(deliver("other", None).is_err());
            let mut reply = json!({"transport_version":1,"window":host,"epoch":"epoch",
                "session":"visit_1","request_id":999,"status":"ok","value":[],"error":null});
            assert!(deliver("visit_1", Some(reply.clone())).is_err());
            reply["request_id"] = req["request_id"].clone();
            deliver("visit_1", Some(reply.clone())).unwrap();
            assert!(deliver("visit_1", Some(reply)).is_err());
            Ok(())
        })
        .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&result).unwrap()["result"]["value"],
            true
        );
        assert!(deliver("visit_1", None).is_err());
        assert!(
            execute(scope.clone(), "fn main() = true".into(), json!({}), |_| {
                deliver("visit_1", None).unwrap();
                Ok(())
            })
            .is_err()
        );
        assert!(execute(scope, "not a program".into(), json!({}), |_| panic!()).is_err());
        assert!(Visit::open("after").is_ok());
    }
}
