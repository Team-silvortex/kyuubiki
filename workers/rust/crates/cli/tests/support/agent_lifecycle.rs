use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::error::Error;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub(crate) const RPC_VERSION: u8 = 1;
pub(crate) const MAX_FRAME_BYTES: usize = 16 * 1024 * 1024;

// Hold the lock through readiness, but keep the assignment across child restarts.
static STARTUP: Mutex<BTreeMap<u16, String>> = Mutex::new(BTreeMap::new());
static AGENT_SEQUENCE: AtomicU64 = AtomicU64::new(0);

fn agent_run_id(timestamp: u128) -> String {
    let sequence = AGENT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    format!(
        "lifecycle-live-{}-{timestamp}-{sequence}",
        std::process::id()
    )
}

pub(crate) struct LiveAgent {
    pub(crate) child: Option<Child>,
    pub(crate) root: PathBuf,
    pub(crate) log_path: PathBuf,
    pub(crate) hold_path: PathBuf,
    pub(crate) port: u16,
    agent_id: String,
    reply_timeout_ms: String,
    shutdown_timeout_ms: String,
    capacity: String,
    solver_hold: Option<(String, String)>,
    retain_evidence: bool,
    orchestrator_url: Option<String>,
    durable_store: bool,
    durable_start_failure: Option<String>,
    durable_panic: Option<String>,
    mesh: Option<(String, Vec<String>, u64)>,
    ingress_limits: Option<[String; 4]>,
    allowed_peer_ips: Option<String>,
    trusted_lan_control: Option<String>,
    wildcard_bind: bool,
    api_security: Option<(String, kyuubiki_agent_transport::ClientSecurity)>,
}

impl LiveAgent {
    pub(crate) fn start_with_durable_panic(id: &str) -> Result<Self, Box<dyn Error>> {
        let mut agent = Self::start()?;
        agent.stop_process()?;
        agent.durable_store = true;
        agent.durable_panic = Some(id.into());
        agent.start_process()?;
        Ok(agent)
    }

    pub(crate) fn start_with_durable_start_failure(id: &str) -> Result<Self, Box<dyn Error>> {
        let mut agent = Self::start()?;
        agent.stop_process()?;
        agent.durable_store = true;
        agent.durable_start_failure = Some(id.into());
        agent.start_process()?;
        Ok(agent)
    }

    pub(crate) fn start_with_durable_store() -> Result<Self, Box<dyn Error>> {
        let mut agent = Self::start()?;
        agent.stop_process()?;
        agent.durable_store = true;
        agent.start_process()?;
        Ok(agent)
    }

    pub(crate) fn start() -> Result<Self, Box<dyn Error>> {
        Self::start_with_reply_timeout("10000")
    }

    pub(crate) fn start_with_reply_timeout(reply_timeout_ms: &str) -> Result<Self, Box<dyn Error>> {
        Self::start_with_timeouts(reply_timeout_ms, "30000")
    }

    pub(crate) fn start_with_shutdown_timeout(timeout_ms: &str) -> Result<Self, Box<dyn Error>> {
        Self::start_with_timeouts("10000", timeout_ms)
    }

    fn start_with_timeouts(
        reply_timeout_ms: &str,
        shutdown_timeout_ms: &str,
    ) -> Result<Self, Box<dyn Error>> {
        Self::start_with_limits(reply_timeout_ms, shutdown_timeout_ms, "1")
    }

    pub(crate) fn start_with_capacity(capacity: &str) -> Result<Self, Box<dyn Error>> {
        Self::start_with_limits("10000", "30000", capacity)
    }

    fn start_with_limits(
        reply_timeout_ms: &str,
        shutdown_timeout_ms: &str,
        capacity: &str,
    ) -> Result<Self, Box<dyn Error>> {
        Self::unstarted(reply_timeout_ms, shutdown_timeout_ms, capacity, None)?.start_new()
    }

    pub(crate) fn start_with_solver_hold(
        stage: &str,
        method: &str,
        capacity: &str,
    ) -> Result<Self, Box<dyn Error>> {
        let hold = Some((stage.into(), method.into()));
        Self::unstarted("10000", "30000", capacity, hold)?.start_new()
    }

    fn unstarted(
        reply_timeout_ms: &str,
        shutdown_timeout_ms: &str,
        capacity: &str,
        solver_hold: Option<(String, String)>,
    ) -> Result<Self, Box<dyn Error>> {
        let unique = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let agent_id = agent_run_id(unique);
        let evidence_root = std::env::var_os("KYUUBIKI_TEST_AGENT_EVIDENCE_DIR").map(PathBuf::from);
        let parent = evidence_root.clone().unwrap_or_else(std::env::temp_dir);
        let root = parent.join(format!("kyuubiki-agent-{agent_id}"));
        fs::create_dir_all(parent)?;
        // Clock precision is not a uniqueness guarantee for concurrent live tests.
        fs::create_dir(&root)?;
        let log_path = root.join("agent.log");
        let hold_path = root.join("execution.hold");
        Ok(Self {
            child: None,
            root,
            log_path,
            hold_path,
            port: 0,
            agent_id,
            reply_timeout_ms: reply_timeout_ms.into(),
            shutdown_timeout_ms: shutdown_timeout_ms.into(),
            capacity: capacity.into(),
            solver_hold,
            retain_evidence: evidence_root.is_some(),
            orchestrator_url: None,
            durable_store: false,
            durable_start_failure: None,
            durable_panic: None,
            mesh: None,
            ingress_limits: None,
            allowed_peer_ips: None,
            trusted_lan_control: None,
            wildcard_bind: false,
            api_security: None,
        })
    }

    fn start_new(mut self) -> Result<Self, Box<dyn Error>> {
        if let Err(error) = self.start_process() {
            // An unrelated process can claim the port between release and bind.
            // Only a fresh, unpublished fixture can move, and only once.
            if !self.lost_initial_bind() {
                return Err(error);
            }
            self.child = None; // try_wait has already reaped this child.
            self.port = 0;
            self.start_process()?;
            let mut owners = STARTUP.lock().map_err(|_| "Agent startup lock poisoned")?;
            owners.retain(|port, id| *port == self.port || *id != self.agent_id);
        }
        Ok(self)
    }

    fn lost_initial_bind(&mut self) -> bool {
        let status = self
            .child
            .as_mut()
            .and_then(|c| c.try_wait().ok().flatten());
        if status.and_then(|s| s.code()) != Some(1) {
            return false;
        }
        let log = fs::read_to_string(&self.log_path).unwrap_or_default();
        let line = log.trim_end();
        let Some(code) = line
            .strip_suffix(')')
            .and_then(|s| s.rsplit_once("(os error "))
            .and_then(|(_, n)| n.parse().ok())
        else {
            return false;
        };
        let error = std::io::Error::from_raw_os_error(code);
        let port = self.port;
        error.kind() == std::io::ErrorKind::AddrInUse
            && line == format!("agent error: failed to bind 127.0.0.1:{port}: {error}")
    }

    pub(crate) fn start_process(&mut self) -> Result<(), Box<dyn Error>> {
        let binary = std::env::var_os("KYUUBIKI_TEST_AGENT_BINARY")
            .unwrap_or_else(|| env!("CARGO_BIN_EXE_kyuubiki-cli").into());
        self.start_process_with_binary(binary.as_ref())
    }

    pub(crate) fn start_process_with_binary(
        &mut self,
        binary: &std::path::Path,
    ) -> Result<(), Box<dyn Error>> {
        let mut owners = STARTUP.lock().map_err(|_| "Agent startup lock poisoned")?;
        if self.child.is_some() {
            return Ok(());
        }
        let reservation = if self.port == 0 {
            let candidate = TcpListener::bind(("127.0.0.1", 0))?;
            let listener = reserve_agent_listener(&mut owners, &self.agent_id, candidate)?;
            self.port = listener.local_addr()?.port();
            Some(listener)
        } else {
            None
        };
        let log = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.log_path)?;
        let mut command = Command::new(binary);
        let bind_host = if self.wildcard_bind {
            "0.0.0.0"
        } else {
            "127.0.0.1"
        };
        command
            .env("KYUUBIKI_AGENT_HOST", bind_host)
            .env_remove("KYUUBIKI_AGENT_PORT");
        command.env_remove("KYUUBIKI_AGENT_ALLOWED_PEER_IPS");
        for name in [
            "KYUUBIKI_AGENT_API_TOKEN",
            "KYUUBIKI_AGENT_TLS_CERT_FILE",
            "KYUUBIKI_AGENT_TLS_KEY_FILE",
        ] {
            command.env_remove(name);
        }
        if let Some((token, _)) = &self.api_security {
            command
                .env("KYUUBIKI_AGENT_API_TOKEN", token)
                .env("KYUUBIKI_AGENT_TLS_CERT_FILE", self.root.join("agent.crt"))
                .env("KYUUBIKI_AGENT_TLS_KEY_FILE", self.root.join("agent.key"));
        }
        command.env_remove("KYUUBIKI_AGENT_TRUSTED_LAN_CONTROL");
        if let Some(control) = &self.trusted_lan_control {
            command.env("KYUUBIKI_AGENT_TRUSTED_LAN_CONTROL", control);
        }
        if let Some(peers) = &self.allowed_peer_ips {
            command.env("KYUUBIKI_AGENT_ALLOWED_PEER_IPS", peers);
        }
        for (index, name) in [
            "KYUUBIKI_AGENT_MAX_REQUEST_BYTES",
            "KYUUBIKI_AGENT_MAX_IN_FLIGHT_REQUEST_BYTES",
            "KYUUBIKI_AGENT_REQUEST_TIMEOUT_MS",
            "KYUUBIKI_AGENT_MAX_CONNECTIONS",
        ]
        .iter()
        .enumerate()
        {
            command.env_remove(name);
            if let Some(limits) = &self.ingress_limits {
                command.env(name, &limits[index]);
            }
        }
        command
            .args([
                "agent",
                "--host",
                bind_host,
                "--port",
                &self.port.to_string(),
                "--agent-id",
                &self.agent_id,
                "--watchdog-scan-interval-ms",
                "50",
                "--watchdog-stale-execution-ms",
                "10000",
            ])
            .env("KYUUBIKI_AGENT_FAULT_INJECTION_HOLD_FILE", &self.hold_path)
            .env_remove("KYUUBIKI_AGENT_FAULT_INJECTION_HOLD_METHOD")
            .env_remove("KYUUBIKI_AGENT_FAULT_INJECTION_SOLVER_STAGE")
            .env("KYUUBIKI_AGENT_MAX_ACTIVE_EXECUTIONS", &self.capacity)
            .env("KYUUBIKI_AGENT_REPLY_TIMEOUT_MS", &self.reply_timeout_ms)
            .env(
                "KYUUBIKI_AGENT_SHUTDOWN_TIMEOUT_MS",
                &self.shutdown_timeout_ms,
            )
            .stdout(Stdio::from(log.try_clone()?))
            .stderr(Stdio::from(log));
        if let Some((stage, method)) = &self.solver_hold {
            command
                .env("KYUUBIKI_AGENT_FAULT_INJECTION_SOLVER_STAGE", stage)
                .env("KYUUBIKI_AGENT_FAULT_INJECTION_HOLD_METHOD", method);
        }
        if let Some(url) = &self.orchestrator_url {
            command.env("KYUUBIKI_ORCHESTRATOR_URL", url);
        } else {
            command.env_remove("KYUUBIKI_ORCHESTRATOR_URL");
        }
        command
            .env_remove("KYUUBIKI_AGENT_PEERS")
            .env_remove("KYUUBIKI_AGENT_CLUSTER_ID")
            .env_remove("KYUUBIKI_AGENT_REGISTER_INTERVAL_MS");
        if let Some((cluster, peers, interval)) = &self.mesh {
            command.args([
                "--cluster-id",
                cluster,
                "--register-interval-ms",
                &interval.to_string(),
            ]);
            for peer in peers {
                command.args(["--peer", peer]);
            }
        }
        if self.durable_store {
            command.env(
                "KYUUBIKI_AGENT_EXECUTION_STORE",
                self.root.join("executions"),
            );
            command.env(
                "KYUUBIKI_AGENT_FAULT_INJECTION_RECEIPT_HOLD_FILE",
                self.root.join("receipt.hold"),
            );
            command.env(
                "KYUUBIKI_AGENT_FAULT_INJECTION_STORE_READ_HOLD_FILE",
                self.root.join("store-read.hold"),
            );
        } else {
            command.env_remove("KYUUBIKI_AGENT_EXECUTION_STORE");
            command.env_remove("KYUUBIKI_AGENT_FAULT_INJECTION_RECEIPT_HOLD_FILE");
            command.env_remove("KYUUBIKI_AGENT_FAULT_INJECTION_STORE_READ_HOLD_FILE");
        }
        if let Some(id) = &self.durable_start_failure {
            command.env(
                "KYUUBIKI_AGENT_FAULT_INJECTION_START_FAILURE_EXECUTION_ID",
                id,
            );
        } else {
            command.env_remove("KYUUBIKI_AGENT_FAULT_INJECTION_START_FAILURE_EXECUTION_ID");
        }
        if let Some(id) = &self.durable_panic {
            command.env(
                "KYUUBIKI_AGENT_FAULT_INJECTION_DURABLE_PANIC_EXECUTION_ID",
                id,
            );
        } else {
            command.env_remove("KYUUBIKI_AGENT_FAULT_INJECTION_DURABLE_PANIC_EXECUTION_ID");
        }
        // Release the socket only at handoff. STARTUP still excludes competing test listeners.
        drop(reservation);
        let child = command.spawn()?;
        self.child = Some(child);
        self.wait_until_ready(Duration::from_secs(30))
    }

    pub(crate) fn restart_with_orchestrator(&mut self, url: &str) -> Result<(), Box<dyn Error>> {
        self.stop_process()?;
        self.orchestrator_url = Some(url.into());
        self.start_process()
    }

    pub(crate) fn restart_in_mesh(
        &mut self,
        cluster: &str,
        peers: Vec<String>,
        interval_ms: u64,
    ) -> Result<(), Box<dyn Error>> {
        self.stop_process()?;
        self.orchestrator_url = None;
        self.durable_store = true;
        self.mesh = Some((cluster.into(), peers, interval_ms));
        self.start_process()
    }

    pub(crate) fn stop_process(&mut self) -> Result<(), Box<dyn Error>> {
        if let Some(mut child) = self.child.take() {
            if child.try_wait()?.is_none() {
                child.kill()?;
            }
            child.wait()?;
        }
        Ok(())
    }

    pub(crate) fn restart_with_api_security(
        &mut self,
        certificate: &str,
        key: &str,
        token: &str,
    ) -> Result<(), Box<dyn Error>> {
        self.stop_process()?;
        fs::write(self.root.join("agent.crt"), certificate)?;
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        options
            .open(self.root.join("agent.key"))?
            .write_all(key.as_bytes())?;
        self.api_security = Some((
            token.into(),
            kyuubiki_agent_transport::ClientSecurity::from_pem(
                certificate,
                "localhost",
                token.into(),
            )?,
        ));
        self.start_process()
    }

    pub(crate) fn restart_with_ingress_limits(
        &mut self,
        frame_bytes: usize,
        in_flight_bytes: usize,
        timeout_ms: u64,
        connections: usize,
    ) -> Result<(), Box<dyn Error>> {
        self.stop_process()?;
        self.ingress_limits = Some([
            frame_bytes.to_string(),
            in_flight_bytes.to_string(),
            timeout_ms.to_string(),
            connections.to_string(),
        ]);
        self.start_process()
    }

    pub(crate) fn restart_with_allowed_peer_ips(
        &mut self,
        peers: Option<&str>,
    ) -> Result<(), Box<dyn Error>> {
        self.stop_process()?;
        self.allowed_peer_ips = peers.map(str::to_owned);
        self.start_process()
    }

    pub(crate) fn restart_with_wildcard_bind(&mut self) -> Result<(), Box<dyn Error>> {
        self.stop_process()?;
        self.wildcard_bind = true;
        self.start_process()
    }

    pub(crate) fn restart_with_trusted_lan_control(
        &mut self,
        value: Option<&str>,
    ) -> Result<(), Box<dyn Error>> {
        self.stop_process()?;
        self.trusted_lan_control = value.map(str::to_owned);
        self.start_process()
    }

    #[cfg(unix)]
    pub(crate) fn signal(&mut self, signal: libc::c_int) -> Result<(), Box<dyn Error>> {
        let child = self.child.as_mut().ok_or("Agent process is not started")?;
        if child.try_wait()?.is_some() {
            return Err("cannot signal an exited Agent".into());
        }
        let pid = libc::pid_t::try_from(child.id())?;
        // The un-reaped child owns this PID; never signal a discovered external process.
        if unsafe { libc::kill(pid, signal) } != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(())
    }

    pub(crate) fn wait_for_exit(
        &mut self,
        timeout: Duration,
    ) -> Result<ExitStatus, Box<dyn Error>> {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if let Some(status) = self
                .child
                .as_mut()
                .ok_or("Agent is not started")?
                .try_wait()?
            {
                return Ok(status);
            }
            thread::sleep(Duration::from_millis(10));
        }
        Err(format!(
            "Agent did not exit; log: {}",
            fs::read_to_string(&self.log_path)?
        )
        .into())
    }

    pub(crate) fn shutdown_events(&self) -> Result<Vec<Value>, Box<dyn Error>> {
        Ok(fs::read_to_string(&self.log_path)?
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter(|row| row["schema_version"] == "kyuubiki.agent-shutdown/v1")
            .collect())
    }

    fn wait_until_ready(&mut self, timeout: Duration) -> Result<(), Box<dyn Error>> {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if let Some(status) = self
                .child
                .as_mut()
                .ok_or("Agent process is not started")?
                .try_wait()?
            {
                return Err(format!(
                    "agent exited with {status}; log:\n{}",
                    fs::read_to_string(&self.log_path).unwrap_or_default()
                )
                .into());
            }
            if let Ok(reply) = self.request("owned-readiness", "describe_agent", json!({}))
                && reply["ok"] == true
                && reply["result"]["deployment_readiness"]["agent_id"] == self.agent_id
            {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(25));
        }
        Err(format!("agent did not listen on port {}", self.port).into())
    }

    pub(crate) fn request(
        &self,
        id: &str,
        method: &str,
        params: Value,
    ) -> Result<Value, Box<dyn Error>> {
        rpc_request_secured(
            self.port,
            id,
            method,
            params,
            self.api_security.as_ref().map(|(_, security)| security),
        )
    }

    pub(crate) fn port(&self) -> u16 {
        self.port
    }
}

impl Drop for LiveAgent {
    fn drop(&mut self) {
        let _ = self.stop_process();
        // Mesh replacement tests can point self.port at another fixture's address.
        if let Ok(mut owners) = STARTUP.lock() {
            owners.retain(|_, owner| owner != &self.agent_id);
        }
        if self.retain_evidence {
            eprintln!("retained Agent lifecycle evidence: {}", self.root.display());
        } else {
            let _ = fs::remove_dir_all(&self.root);
        }
    }
}

// Relays keep their sockets open, but must not take a port while its Agent is
// starting or between two generations. Bind under the same lock as the child.
pub(crate) fn bind_fixture_listener() -> std::io::Result<TcpListener> {
    let owners = STARTUP
        .lock()
        .map_err(|_| std::io::Error::other("Agent startup lock poisoned"))?;
    unclaimed_listener(&owners, TcpListener::bind(("127.0.0.1", 0))?)
}

fn reserve_agent_listener(
    owners: &mut BTreeMap<u16, String>,
    agent_id: &str,
    candidate: TcpListener,
) -> std::io::Result<TcpListener> {
    let listener = unclaimed_listener(owners, candidate)?;
    owners.insert(listener.local_addr()?.port(), agent_id.into());
    Ok(listener)
}

fn unclaimed_listener(
    owners: &BTreeMap<u16, String>,
    mut candidate: TcpListener,
) -> std::io::Result<TcpListener> {
    let mut skipped = Vec::new();
    loop {
        if !owners.contains_key(&candidate.local_addr()?.port()) {
            return Ok(candidate);
        }
        // Keep skipped sockets bound so the OS cannot return the same port in a loop.
        skipped.push(candidate);
        candidate = TcpListener::bind(("127.0.0.1", 0))?;
    }
}

pub(crate) fn rpc_request(
    port: u16,
    id: &str,
    method: &str,
    params: Value,
) -> Result<Value, Box<dyn Error>> {
    rpc_request_secured(port, id, method, params, None)
}

pub(crate) fn rpc_request_secured(
    port: u16,
    id: &str,
    method: &str,
    params: Value,
    security: Option<&kyuubiki_agent_transport::ClientSecurity>,
) -> Result<Value, Box<dyn Error>> {
    use kyuubiki_agent_transport::SocketIo;
    let stream = TcpStream::connect(("127.0.0.1", port))?;
    let mut stream = match security {
        Some(security) => security.connect(stream, Duration::from_secs(3))?,
        None => stream.into(),
    };
    stream.set_read_timeout(Some(Duration::from_secs(30)))?;
    stream.set_write_timeout(Some(Duration::from_secs(30)))?;
    let payload = serde_json::to_vec(&json!({
        "rpc_version": RPC_VERSION,
        "id": id,
        "method": method,
        "params": params
    }))?;
    let frame_length = u32::try_from(payload.len())?;
    stream.write_all(&frame_length.to_be_bytes())?;
    stream.write_all(&payload)?;

    loop {
        let response = read_json_frame(&mut stream)?;
        if response.get("ok").is_some() {
            return Ok(response);
        }
    }
}

pub(crate) fn read_json_frame(stream: &mut impl Read) -> Result<Value, Box<dyn Error>> {
    let mut header = [0_u8; 4];
    stream.read_exact(&mut header)?;
    let length = u32::from_be_bytes(header) as usize;
    if length == 0 || length > MAX_FRAME_BYTES {
        return Err(format!("agent frame length must be within 1..={MAX_FRAME_BYTES}").into());
    }
    let mut payload = vec![0_u8; length];
    stream.read_exact(&mut payload)?;
    Ok(serde_json::from_slice(&payload)?)
}

pub(crate) fn solver_params(job_id: &str) -> Value {
    json!({
        "job_id": job_id,
        "length": 1.0,
        "area": 2.0,
        "youngs_modulus": 1000.0,
        "elements": 2,
        "tip_force": 20.0
    })
}

pub(crate) fn successful_result<'a>(response: &'a Value, id: &str) -> &'a Value {
    assert_eq!(response["id"], id);
    assert_eq!(response["ok"], true, "response: {response}");
    response.get("result").expect("successful RPC result")
}

pub(crate) fn lifecycle(agent: &LiveAgent, id: &str) -> Result<Value, Box<dyn Error>> {
    let response = agent.request(id, "describe_agent_lifecycle", json!({}))?;
    Ok(successful_result(&response, id).clone())
}

pub(crate) fn wait_for_lifecycle(
    agent: &LiveAgent,
    expected_state: &str,
    expected_active: u64,
) -> Result<Value, Box<dyn Error>> {
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        let snapshot = lifecycle(agent, "lifecycle-poll")?;
        if snapshot["state"] == expected_state
            && snapshot["active_execution_count"].as_u64() == Some(expected_active)
        {
            return Ok(snapshot);
        }
        thread::sleep(Duration::from_millis(20));
    }
    Err(format!(
        "agent never reached lifecycle state {expected_state} with {expected_active} active executions"
    )
    .into())
}

#[cfg(test)]
mod readiness_tests {
    use super::*;

    #[test]
    fn restarting_agents_keep_their_ports_when_the_os_reoffers_them() -> std::io::Result<()> {
        let startup = STARTUP.lock().unwrap();
        let candidate = TcpListener::bind(("127.0.0.1", 0))?;
        let restarting = candidate.local_addr()?.port();
        let mut owners = BTreeMap::from([(restarting, "restarting".to_owned())]);
        let assigned = reserve_agent_listener(&mut owners, "other", candidate)?
            .local_addr()?
            .port();
        drop(startup);
        assert_ne!(assigned, restarting);
        assert_eq!(owners[&restarting], "restarting");
        assert_eq!(owners[&assigned], "other");
        Ok(())
    }

    #[test]
    fn relay_skips_an_agent_port_even_when_the_os_reoffers_it() -> std::io::Result<()> {
        let startup = STARTUP.lock().unwrap();
        let candidate = TcpListener::bind(("127.0.0.1", 0))?;
        let reserved = candidate.local_addr()?;
        let owners = BTreeMap::from([(reserved.port(), "restarting".to_owned())]);
        let relay = unclaimed_listener(&owners, candidate)?;
        drop(startup);
        assert_ne!(relay.local_addr()?, reserved);
        Ok(())
    }

    #[test]
    fn identical_clock_samples_do_not_share_agent_scratch_directories() {
        let identities: std::collections::BTreeSet<_> =
            (0..100).map(|_| agent_run_id(123)).collect();
        assert_eq!(identities.len(), 100);
    }

    #[test]
    fn only_an_unpublished_agent_can_move_after_a_bind_collision() -> Result<(), Box<dyn Error>> {
        let owner = LiveAgent::start()?;
        let mut candidate = LiveAgent::unstarted("10000", "30000", "1", None)?;
        candidate.port = owner.port;
        let mut agent = candidate.start_new()?;
        assert_ne!(agent.port, owner.port);
        let original = agent.port;
        agent.stop_process()?;
        agent.port = owner.port;
        let error = agent
            .start_process()
            .expect_err("restart moved a published endpoint");
        assert!(error.to_string().contains("failed to bind"));
        assert_eq!(agent.port, owner.port);
        let owners = STARTUP.lock().unwrap().clone();
        assert_eq!(owners[&original], agent.agent_id);
        assert_eq!(owners[&owner.port], owner.agent_id);
        Ok(())
    }

    #[test]
    fn another_agents_listener_cannot_mask_a_rejected_child() -> Result<(), Box<dyn Error>> {
        let owner = LiveAgent::start()?;
        let mut rejected = LiveAgent::start()?;
        let rejected_id = rejected.agent_id.clone();
        rejected.stop_process()?;
        rejected.port = owner.port;
        rejected.solver_hold = Some(("linear_prepare".into(), "solve_heat_plane_quad_2d".into()));
        let error = rejected
            .start_process()
            .expect_err("foreign listener accepted as child readiness");
        assert!(
            error
                .to_string()
                .contains("KYUUBIKI_AGENT_FAULT_INJECTION_SOLVER_STAGE")
        );
        drop(rejected);
        let claims = STARTUP.lock().unwrap().clone();
        assert_eq!(claims[&owner.port], owner.agent_id);
        assert!(!claims.values().any(|id| id == &rejected_id));
        let response = owner.request("still-owned", "describe_agent", json!({}))?;
        assert_eq!(
            response["result"]["deployment_readiness"]["agent_id"],
            owner.agent_id
        );
        Ok(())
    }
}
