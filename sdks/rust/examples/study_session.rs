//! Pass a Workbench .study-session.json on stdin. --check is entirely offline;
//! only --advance with a separately supplied loopback port can contact a service.
use kyuubiki_headless_sdk::{
    ControlPlaneClient,
    study_session::{Phase, StudySession},
};
use std::{
    io::{self, Read},
    time::Duration,
};

fn read_receipt(reader: impl Read) -> Result<StudySession, Box<dyn std::error::Error>> {
    let mut input = String::new();
    reader.take(2_097_153).read_to_string(&mut input)?;
    if input.len() > 2_097_152 {
        return Err("receipt too large".into());
    }
    let source: StudySession = serde_json::from_str(&input)?;
    source.validate()?;
    Ok(source)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args == ["--check"] {
        let source = read_receipt(io::stdin())?;
        // A file check is not a new receipt, a lease, or a freshness check.
        println!(
            "{}",
            serde_json::json!({
                "scope": "file-only", "session_id": source.session_id,
                "workflow_id": source.workflow_id, "revision": source.revision,
                "phase": source.phase, "resolved": source.receipts.len(), "total": source.total_nodes,
            })
        );
        return Ok(());
    }
    let [action, port, stop] = &args[..] else {
        return Err(
            "usage: study_session (--check | --advance PORT STOP_AFTER) < session.json".into(),
        );
    };
    let port: u16 = port.parse()?;
    if action != "--advance" || port == 0 {
        return Err("expected --advance and an explicit local port".into());
    }
    let stop = stop.parse()?;
    let source = read_receipt(io::stdin())?;
    let client = ControlPlaneClient::new(&format!("http://127.0.0.1:{port}"))?;
    let accepted = client.advance_study_session(&source, stop)?;
    let receipt = client.wait_study_session(&accepted, Duration::from_secs(60))?;
    if receipt.phase == Phase::Completed {
        client.read_study_session_result(&receipt)?;
    }
    println!("{}", serde_json::to_string_pretty(&receipt)?);
    if !matches!(receipt.phase, Phase::Paused | Phase::Completed) {
        return Err("study stopped; inspect the job before continuing".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = include_str!("../fixtures/study-session.paused.json");

    #[test]
    fn accepts_the_shared_file_and_rejects_inconsistent_progress_without_a_client() {
        let receipt = read_receipt(EXAMPLE.as_bytes()).unwrap();
        assert_eq!(receipt.phase, Phase::Paused);
        assert_eq!(receipt.receipts.len(), 1);
        let mut changed = serde_json::from_str::<serde_json::Value>(EXAMPLE).unwrap();
        changed["revision"] = 2.into();
        let text = changed.to_string();
        assert!(read_receipt(text.as_bytes()).is_err());
    }

    #[test]
    fn rejects_trailing_data_and_over_limit_files_before_handoff() {
        assert!(read_receipt(format!("{EXAMPLE}{{}}").as_bytes()).is_err());
        let mut text = EXAMPLE.to_owned();
        text.push_str(&" ".repeat(2_097_152 - text.len()));
        assert!(read_receipt(text.as_bytes()).is_ok());
        text.push(' ');
        assert_eq!(
            read_receipt(text.as_bytes()).unwrap_err().to_string(),
            "receipt too large"
        );
    }
}
