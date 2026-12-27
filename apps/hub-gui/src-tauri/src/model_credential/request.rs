use super::{INVALID, Result};
use serde::Serialize;
use serde_json::{Value, json};
use std::time::Duration;

const MAX_BODY: usize = 1024 * 1024;
const NETWORK: &str = "transport";

pub(super) fn validate(protocol: &str, body: &str) -> Result<()> {
    if body.len() > MAX_BODY {
        return Err(INVALID);
    }
    let value = serde_json::from_str::<Value>(body).map_err(|_| INVALID)?;
    let fields = value.as_object().ok_or(INVALID)?;
    let (input, allowed): (_, &[&str]) = match protocol {
        "chat" => ("messages", &["model", "messages", "response_format"]),
        "responses" if value["store"] == false => (
            "input",
            &["model", "input", "store", "max_output_tokens", "text"],
        ),
        "ollama" if value["stream"] == false => (
            "messages",
            &["model", "messages", "stream", "format", "options"],
        ),
        _ => return Err(INVALID),
    };
    let messages = value[input].as_array().ok_or(INVALID)?;
    if fields.keys().any(|k| !allowed.contains(&k.as_str()))
        || !value["model"]
            .as_str()
            .is_some_and(|s| !s.trim().is_empty() && s.len() <= 256)
        || !(1..=64).contains(&messages.len())
        || messages.iter().any(|m| {
            m.as_object().is_none_or(|o| o.len() != 2)
                || !matches!(m["role"].as_str(), Some("system" | "user" | "assistant"))
                || !m["content"].is_string()
        })
    {
        return Err(INVALID);
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Reply {
    pub(super) status: u16,
    request_id: Option<String>,
    body: Value,
}

fn contains_secret(value: &Value, secret: &str) -> bool {
    match value {
        Value::String(s) => s.contains(secret),
        Value::Object(o) => o
            .iter()
            .any(|(k, v)| k.contains(secret) || contains_secret(v, secret)),
        Value::Array(a) => a.iter().any(|v| contains_secret(v, secret)),
        _ => false,
    }
}

fn reply(status: u16, id: Option<&str>, bytes: &[u8], secret: &str) -> Result<Reply> {
    let request_id = id
        .filter(|v| {
            v.len() <= 70
                && v.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
                && !v.contains(secret)
        })
        .map(str::to_owned);
    let body = if (200..300).contains(&status) {
        if bytes.is_empty() {
            return Err("empty");
        }
        if bytes.len() > MAX_BODY {
            return Err("response_size");
        }
        let result: Value = serde_json::from_slice(bytes).map_err(|_| "envelope")?;
        if contains_secret(&result, secret) {
            return Err("envelope");
        }
        result
    } else {
        // The JS adapter also checks the category against the status. Never
        // forward an error description (some gateways echo request data).
        let value = serde_json::from_slice::<Value>(bytes).unwrap_or(Value::Null);
        match value.pointer("/error/code").and_then(Value::as_str) {
            Some(
                code @ ("model_not_found"
                | "route_not_found"
                | "endpoint_not_found"
                | "insufficient_quota"
                | "rate_limit_exceeded"),
            ) if !code.contains(secret) => {
                json!({"error": {"code": code}})
            }
            _ => Value::Null,
        }
    };
    Ok(Reply {
        status,
        request_id,
        body,
    })
}

pub(super) fn send(
    endpoint: &str,
    secret: &str,
    body: &str,
    on_headers: impl FnOnce(),
) -> Result<Reply> {
    let client: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .timeout_global(Some(Duration::from_secs(120)))
        .max_redirects(0)
        .http_status_as_error(false)
        .build()
        .into();
    let bearer = zeroize::Zeroizing::new(format!("Bearer {secret}"));
    let response = client
        .post(endpoint)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("Authorization", bearer.as_str())
        .send(body)
        .map_err(|e| match e {
            ureq::Error::Timeout(_) => "timeout",
            _ => NETWORK,
        })?;
    on_headers();
    let (parts, mut response) = response.into_parts();
    let status = parts.status.as_u16();
    let id = parts
        .headers
        .get("x-request-id")
        .and_then(|v| v.to_str().ok());
    let bytes = if parts.status.is_success() {
        response
            .with_config()
            .limit(MAX_BODY as u64 + 1)
            .read_to_vec()
            .map_err(|e| match e {
                ureq::Error::BodyExceedsLimit(_) => "response_size",
                _ => "interrupted",
            })?
    } else if matches!(status, 404 | 429)
        && parts
            .headers
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|s| {
                matches!(
                    s.split(';')
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_ascii_lowercase()
                        .as_str(),
                    "application/json" | "application/problem+json"
                )
            })
    {
        response
            .with_config()
            .limit(16 * 1024)
            .read_to_vec()
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    reply(status, id, &bytes, secret)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_only_supported_text_inference_envelopes() {
        let m = json!([{"role":"user","content":"one"}]);
        let mut body = json!({"model":"example", "messages":m});
        assert!(validate("chat", &body.to_string()).is_ok());
        assert!(
            validate(
                "responses",
                &json!({"model":"example","input":m, "store":false}).to_string()
            )
            .is_ok()
        );
        assert!(
            validate(
                "ollama",
                &json!({"model":"local","messages":m,"stream":false}).to_string()
            )
            .is_ok()
        );
        body["tools"] = json!([]);
        assert!(validate("chat", &body.to_string()).is_err());
        assert!(
            validate(
                "responses",
                &json!({"model":"test","input":m, "store":true}).to_string()
            )
            .is_err()
        );
        assert!(validate("chat", &"x".repeat(MAX_BODY + 1)).is_err());
    }

    #[test]
    fn does_not_return_echoed_keys_or_server_error_messages() {
        let rejected = reply(
            404,
            Some("req_redactedexample"),
            br#"{"error":{"code":"model_not_found","message":"redactedexample"}}"#,
            "redactedexample",
        )
        .unwrap();
        assert_eq!(rejected.status, 404);
        assert!(rejected.request_id.is_none());
        assert_eq!(rejected.body, json!({"error":{"code":"model_not_found"}}));
        assert!(
            reply(
                200,
                None,
                br#"{"content":"redacted\u0065xample"}"#,
                "redactedexample"
            )
            .is_err()
        );
        assert!(reply(200, None, &vec![0; MAX_BODY + 1], "dummy").is_err());
        assert_eq!(
            reply(200, None, br#"{"choices":[]}"#, "dummy")
                .unwrap()
                .body,
            json!({"choices":[]})
        );
    }
}
