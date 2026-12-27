use crate::auth::KyuubikiAuth;
use crate::error::{SdkError, SdkResult};
use crate::workflow_job::valid_job_id;
use serde_json::Value;
use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

pub struct ControlPlaneClient {
    host: String,
    port: u16,
    base_path: String,
    auth: Option<KyuubikiAuth>,
}

fn job_identity_error() -> SdkError {
    SdkError::Validation {
        errors: vec!["missing or mismatched job identifier".to_owned()],
    }
}

fn check_job_id(id: &str) -> SdkResult<()> {
    if valid_job_id(id) {
        Ok(())
    } else {
        Err(job_identity_error())
    }
}

fn checked_job(reply: Value, expected: Option<&str>) -> SdkResult<Value> {
    let id = reply["job"]["job_id"]
        .as_str()
        .ok_or_else(job_identity_error)?;
    check_job_id(id)?;
    if expected.is_some_and(|value| value != id) {
        return Err(job_identity_error());
    }
    Ok(reply)
}

fn checked_result(reply: Value, id: &str) -> SdkResult<Value> {
    if reply["job_id"] != id {
        return Err(job_identity_error());
    }
    Ok(reply)
}

impl ControlPlaneClient {
    pub fn new(base_url: &str) -> SdkResult<Self> {
        Self::new_with_auth(base_url, None)
    }

    pub fn new_with_token(base_url: &str, token: Option<String>) -> SdkResult<Self> {
        Self::new_with_auth(base_url, token.map(KyuubikiAuth::access_token))
    }

    pub fn new_with_auth(base_url: &str, auth: Option<KyuubikiAuth>) -> SdkResult<Self> {
        let trimmed = base_url.trim_end_matches('/');
        let without_scheme = trimmed.strip_prefix("http://").ok_or_else(|| {
            SdkError::InvalidUrl("only http:// URLs are supported by the minimal Rust SDK".into())
        })?;
        let (host_port, base_path) = match without_scheme.split_once('/') {
            Some((host_port, rest)) => (host_port, format!("/{rest}")),
            None => (without_scheme, String::new()),
        };
        let (host, port) = match host_port.split_once(':') {
            Some((host, port)) => (
                host.to_string(),
                port.parse()
                    .map_err(|_| SdkError::InvalidUrl(base_url.into()))?,
            ),
            None => (host_port.to_string(), 80),
        };

        Ok(Self {
            host,
            port,
            base_path,
            auth,
        })
    }

    pub fn health(&self) -> SdkResult<Value> {
        self.request_json("GET", "/api/health", None)
    }

    pub fn protocol(&self) -> SdkResult<Value> {
        self.request_json("GET", "/api/v1/protocol", None)
    }

    pub fn agents(&self) -> SdkResult<Value> {
        self.request_json("GET", "/api/v1/protocol/agents", None)
    }

    pub fn list_workflow_catalog(&self) -> SdkResult<Value> {
        self.request_json("GET", "/api/v1/workflows/catalog", None)
    }

    pub fn fetch_workflow_catalog_workflow(&self, workflow_id: &str) -> SdkResult<Value> {
        self.request_json(
            "GET",
            &format!("/api/v1/workflows/catalog/{}", percent_encode(workflow_id)),
            None,
        )
    }

    pub fn list_workflow_operators(&self) -> SdkResult<Value> {
        self.request_json("GET", "/api/v1/operators", None)
    }

    pub fn list_workflow_operators_with_query(
        &self,
        query: Option<&[(&str, String)]>,
    ) -> SdkResult<Value> {
        let path = append_query("/api/v1/operators", query);
        self.request_json("GET", &path, None)
    }

    pub fn fetch_workflow_operator(&self, operator_id: &str) -> SdkResult<Value> {
        self.request_json(
            "GET",
            &format!("/api/v1/operators/{}", percent_encode(operator_id)),
            None,
        )
    }

    pub fn prepare_operator_task(&self, task_ir: &Value) -> SdkResult<Value> {
        self.request_json(
            "POST",
            "/api/v1/operator-tasks/prepare",
            Some(&serde_json::json!({ "task": task_ir })),
        )
    }

    /// Returns the raw HTTP receipt, including blocked or pending task states.
    /// `Ok` means transport success; model plans additionally verify computation completion.
    pub fn execute_operator_task(&self, task_ir: &Value) -> SdkResult<Value> {
        self.request_json(
            "POST",
            "/api/v1/operator-tasks/execute",
            Some(&serde_json::json!({ "task": task_ir })),
        )
    }

    pub fn prepare_operator_task_batch(&self, batch: &Value) -> SdkResult<Value> {
        self.request_json(
            "POST",
            "/api/v1/operator-tasks/prepare-batch",
            Some(&serde_json::json!({ "batch": batch })),
        )
    }

    /// Returns the raw batch receipt; callers must inspect individual cases and completion counts.
    pub fn execute_operator_task_batch(&self, batch: &Value) -> SdkResult<Value> {
        self.request_json(
            "POST",
            "/api/v1/operator-tasks/execute-batch",
            Some(&serde_json::json!({ "batch": batch })),
        )
    }

    pub fn checkpoint_operator_task_batch(
        &self,
        batch: &Value,
        preparation: Option<&Value>,
        execution: Option<&Value>,
    ) -> SdkResult<Value> {
        let mut payload = serde_json::json!({ "batch": batch });
        if let Some(preparation) = preparation {
            payload["preparation"] = preparation.clone();
        }
        if let Some(execution) = execution {
            payload["execution"] = execution.clone();
        }
        self.request_json(
            "POST",
            "/api/v1/operator-tasks/checkpoint-batch",
            Some(&payload),
        )
    }

    pub fn verify_operator_task_batch_checkpoint(
        &self,
        batch: &Value,
        checkpoint: &Value,
    ) -> SdkResult<Value> {
        self.request_json(
            "POST",
            "/api/v1/operator-tasks/verify-checkpoint-batch",
            Some(&serde_json::json!({ "batch": batch, "checkpoint": checkpoint })),
        )
    }

    pub fn plan_operator_task_batch_resume(
        &self,
        batch: &Value,
        checkpoint: &Value,
    ) -> SdkResult<Value> {
        self.request_json(
            "POST",
            "/api/v1/operator-tasks/resume-plan-batch",
            Some(&serde_json::json!({ "batch": batch, "checkpoint": checkpoint })),
        )
    }

    pub fn list_jobs(&self) -> SdkResult<Value> {
        self.request_json("GET", "/api/v1/jobs", None)
    }

    pub fn fetch_job(&self, job_id: &str) -> SdkResult<Value> {
        self.fetch_job_bounded(job_id, None)
    }

    pub(crate) fn fetch_job_bounded(
        &self,
        job_id: &str,
        timeout: Option<Duration>,
    ) -> SdkResult<Value> {
        check_job_id(job_id)?;
        let reply =
            self.request_json_bounded("GET", &format!("/api/v1/jobs/{job_id}"), None, timeout)?;
        checked_job(reply, Some(job_id))
    }

    pub fn update_job(&self, job_id: &str, payload: &Value) -> SdkResult<Value> {
        self.request_json("PATCH", &format!("/api/v1/jobs/{job_id}"), Some(payload))
    }

    pub fn cancel_job(&self, job_id: &str) -> SdkResult<Value> {
        self.request_json("POST", &format!("/api/v1/jobs/{job_id}/cancel"), None)
    }

    pub fn delete_job(&self, job_id: &str) -> SdkResult<Value> {
        self.request_json("DELETE", &format!("/api/v1/jobs/{job_id}"), None)
    }

    pub fn create_axial_bar_job(&self, payload: &Value) -> SdkResult<Value> {
        self.submit_fem_job("bar_1d", payload)
    }

    pub fn create_truss_2d_job(&self, payload: &Value) -> SdkResult<Value> {
        self.submit_fem_job("truss_2d", payload)
    }

    pub fn create_truss_3d_job(&self, payload: &Value) -> SdkResult<Value> {
        self.submit_fem_job("truss_3d", payload)
    }

    pub fn create_plane_triangle_2d_job(&self, payload: &Value) -> SdkResult<Value> {
        self.submit_fem_job("plane_triangle_2d", payload)
    }

    pub fn submit_fem_job(&self, solve_kind: &str, payload: &Value) -> SdkResult<Value> {
        let reply = self.request_json(
            "POST",
            crate::solver_catalog::job_path(solve_kind)?,
            Some(payload),
        )?;
        checked_job(reply, None)
    }

    pub fn submit_workflow_catalog_job(
        &self,
        workflow_id: &str,
        input_artifacts: &Value,
    ) -> SdkResult<Value> {
        let reply = self.request_json(
            "POST",
            &format!("/api/v1/workflows/catalog/{workflow_id}/jobs"),
            Some(&serde_json::json!({ "input_artifacts": input_artifacts })),
        )?;
        checked_job(reply, None)
    }

    pub fn submit_workflow_graph_job(
        &self,
        graph: &Value,
        input_artifacts: &Value,
    ) -> SdkResult<Value> {
        let reply = self.request_json(
            "POST",
            "/api/v1/workflows/graph/jobs",
            Some(&serde_json::json!({ "graph": graph, "input_artifacts": input_artifacts })),
        )?;
        checked_job(reply, None)
    }

    pub fn list_results(&self) -> SdkResult<Value> {
        self.request_json("GET", "/api/v1/results", None)
    }

    pub fn fetch_result(&self, job_id: &str) -> SdkResult<Value> {
        self.fetch_result_bounded(job_id, None)
    }

    pub(crate) fn fetch_result_bounded(
        &self,
        job_id: &str,
        timeout: Option<Duration>,
    ) -> SdkResult<Value> {
        check_job_id(job_id)?;
        let reply =
            self.request_json_bounded("GET", &format!("/api/v1/results/{job_id}"), None, timeout)?;
        let reply = checked_result(reply, job_id)?;
        if !reply["result"].is_object() {
            return Err(SdkError::Validation {
                errors: vec!["missing or invalid result object".into()],
            });
        }
        Ok(reply)
    }

    pub fn fetch_result_chunk(
        &self,
        job_id: &str,
        kind: &str,
        offset: Option<usize>,
        limit: Option<usize>,
    ) -> SdkResult<Value> {
        check_job_id(job_id)?;
        let mut path = format!("/api/v1/results/{job_id}/chunks/{kind}");
        let mut query = Vec::new();
        if let Some(offset) = offset {
            query.push(format!("offset={offset}"));
        }
        if let Some(limit) = limit {
            query.push(format!("limit={limit}"));
        }
        if !query.is_empty() {
            path.push('?');
            path.push_str(&query.join("&"));
        }
        let page = checked_result(self.request_json("GET", &path, None)?, job_id)?;
        let invalid = || SdkError::Validation {
            errors: vec!["inconsistent result page".into()],
        };
        let total = page["total"]
            .as_u64()
            .and_then(|n| usize::try_from(n).ok())
            .ok_or_else(invalid)?;
        let start = offset.unwrap_or(0).min(total);
        let size = limit.unwrap_or(200).max(1);
        let returned = size.min(total - start);
        if page["kind"] != kind
            || page["offset"] != start
            || page["limit"] != size
            || page["returned"] != returned
            || page["items"].as_array().map(Vec::len) != Some(returned)
        {
            return Err(invalid());
        }
        Ok(page)
    }

    pub fn update_result(&self, job_id: &str, result: &Value) -> SdkResult<Value> {
        self.request_json(
            "PATCH",
            &format!("/api/v1/results/{job_id}"),
            Some(&serde_json::json!({ "result": result })),
        )
    }

    pub fn delete_result(&self, job_id: &str) -> SdkResult<Value> {
        self.request_json("DELETE", &format!("/api/v1/results/{job_id}"), None)
    }

    pub fn export_database(&self) -> SdkResult<Value> {
        self.request_json("GET", "/api/v1/export/database", None)
    }

    pub fn export_security_events(&self, query: Option<&[(&str, String)]>) -> SdkResult<Value> {
        let path = append_query("/api/v1/export/security-events", query);
        self.request_json("GET", &path, None)
    }

    pub fn export_security_events_csv(
        &self,
        query: Option<&[(&str, String)]>,
    ) -> SdkResult<String> {
        let path = append_query("/api/v1/export/security-events.csv", query);
        self.request_text("GET", &path)
    }

    fn request_json(&self, method: &str, path: &str, payload: Option<&Value>) -> SdkResult<Value> {
        self.request_json_bounded(method, path, payload, None)
    }

    pub(crate) fn request_json_bounded(
        &self,
        method: &str,
        path: &str,
        payload: Option<&Value>,
        timeout: Option<Duration>,
    ) -> SdkResult<Value> {
        let started = Instant::now();
        let request_path = format!("{}{}", self.base_path, path);
        let body = payload
            .map(serde_json::to_vec)
            .transpose()?
            .unwrap_or_default();

        let mut request = format!(
            "{method} {request_path} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
            self.host,
            body.len()
        );
        if let Some(auth) = &self.auth {
            auth.append_http_header(&mut request)?;
        }
        request.push_str("\r\n");

        let response = if let Some(limit) = timeout {
            timed_exchange(
                (&self.host, self.port),
                request.as_bytes(),
                &body,
                started,
                limit,
            )?
        } else {
            let mut stream = TcpStream::connect((self.host.as_str(), self.port))?;
            stream.write_all(request.as_bytes())?;
            stream.write_all(&body)?;
            let mut response = String::new();
            stream.read_to_string(&mut response)?;
            response
        };
        let (headers, body) = response
            .split_once("\r\n\r\n")
            .ok_or_else(|| SdkError::Transport("invalid HTTP response".into()))?;

        let status_code = headers
            .split_whitespace()
            .nth(1)
            .and_then(|value| value.parse::<u16>().ok())
            .ok_or_else(|| SdkError::Transport("invalid HTTP status line".into()))?;

        if !(200..300).contains(&status_code) {
            return Err(SdkError::HttpStatus {
                status_code,
                body: body.to_string(),
            });
        }

        Ok(serde_json::from_str(body)?)
    }

    fn request_text(&self, method: &str, path: &str) -> SdkResult<String> {
        let request_path = format!("{}{}", self.base_path, path);
        let mut request = format!(
            "{method} {request_path} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 0\r\n",
            self.host
        );
        if let Some(auth) = &self.auth {
            auth.append_http_header(&mut request)?;
        }
        request.push_str("\r\n");

        let mut stream = TcpStream::connect((self.host.as_str(), self.port))?;
        stream.write_all(request.as_bytes())?;

        let mut response = String::new();
        stream.read_to_string(&mut response)?;
        let (headers, body) = response
            .split_once("\r\n\r\n")
            .ok_or_else(|| SdkError::Transport("invalid HTTP response".into()))?;

        let status_code = headers
            .split_whitespace()
            .nth(1)
            .and_then(|value| value.parse::<u16>().ok())
            .ok_or_else(|| SdkError::Transport("invalid HTTP status line".into()))?;

        if !(200..300).contains(&status_code) {
            return Err(SdkError::HttpStatus {
                status_code,
                body: body.to_string(),
            });
        }

        Ok(body.to_string())
    }
}

fn append_query(path: &str, query: Option<&[(&str, String)]>) -> String {
    let mut built = String::from(path);
    if let Some(query) = query {
        let query = query
            .iter()
            .filter(|(_, value)| !value.is_empty())
            .map(|(key, value)| format!("{}={}", percent_encode(key), percent_encode(value)))
            .collect::<Vec<_>>();
        if !query.is_empty() {
            built.push('?');
            built.push_str(&query.join("&"));
        }
    }
    built
}

fn percent_encode(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(byte as char)
            }
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    encoded
}

// One budget for a whole HTTP exchange. Neither the next address nor a slow
// series of partial reads can restart the clock. As with native RPC, standard
// DNS resolution is synchronous; the elapsed time still counts.
fn timed_exchange(
    endpoint: (&str, u16),
    headers: &[u8],
    body: &[u8],
    started: Instant,
    limit: Duration,
) -> SdkResult<String> {
    let expired =
        || SdkError::Timeout("control plane request timed out; check the study checkpoint".into());
    let remaining = || {
        limit
            .checked_sub(started.elapsed())
            .filter(|t| !t.is_zero())
            .ok_or_else(expired)
    };
    let transport = |e: io::Error| match e.kind() {
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock => expired(),
        _ => SdkError::from(e),
    };
    let mut last = None;
    let mut connected = None;
    for address in endpoint.to_socket_addrs()? {
        match TcpStream::connect_timeout(&address, remaining()?) {
            Ok(stream) => {
                connected = Some(stream);
                break;
            }
            Err(e) => last = Some(e),
        }
    }
    let mut stream = connected.ok_or_else(|| {
        last.map(transport)
            .unwrap_or_else(|| SdkError::Transport("control plane host has no addresses".into()))
    })?;
    for mut bytes in [headers, body] {
        while !bytes.is_empty() {
            stream.set_write_timeout(Some(remaining()?))?;
            match stream.write(bytes) {
                Ok(0) => return Err(io::Error::from(io::ErrorKind::WriteZero).into()),
                Ok(n) => bytes = &bytes[n..],
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(transport(e)),
            }
        }
    }
    let mut bytes = Vec::new();
    let mut block = [0; 8192];
    loop {
        stream.set_read_timeout(Some(remaining()?))?;
        match stream.read(&mut block) {
            Ok(0) => break,
            Ok(n) => bytes.extend_from_slice(&block[..n]),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(transport(e)),
        }
    }
    remaining()?;
    String::from_utf8(bytes).map_err(|_| SdkError::Transport("invalid HTTP response".into()))
}
