use super::{ResultOf, check_echo, compare, model};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::Path};

// One writer owns a newly created run directory. Publish only complete records.
pub(super) fn retain(root: &Path, name: &str, value: &Value) -> ResultOf<String> {
    let bytes = serde_json::to_vec_pretty(value)?;
    let pending = root.join(format!(".{name}.pending"));
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&pending)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    drop(file);
    // A hard link publishes without replacing an existing intent or receipt.
    fs::hard_link(&pending, root.join(name))?;
    fs::remove_file(pending)?;
    #[cfg(unix)]
    fs::File::open(root)?.sync_all()?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

fn read(path: &Path) -> ResultOf<(Value, String)> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() || metadata.len() > 4 * 1024 * 1024 {
        return Err("expected a regular, bounded pilot record".into());
    }
    let bytes = fs::read(path)?;
    Ok((
        serde_json::from_slice(&bytes)?,
        format!("{:x}", Sha256::digest(bytes)),
    ))
}

// Offline by construction: the inspector has no endpoint, client or dispatch callback.
pub(super) fn inspect(root: &Path) -> ResultOf<Value> {
    let (header, _) = read(&root.join("run-intent.json"))?;
    let run = header["run_id"].as_str().ok_or("missing run ID")?;
    let agent = header["agent_id"]
        .as_str()
        .ok_or("missing Agent identity")?;
    if header["schema"] != "kyuubiki.cantilever-attempt/v1"
        || agent.is_empty()
        || header["method"] != "solve_beam_1d"
        || !header["sdk_version"]
            .as_str()
            .is_some_and(|s| !s.is_empty())
        || !header["definition_sha256"]
            .as_str()
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        || !run.strip_prefix("beam-").is_some_and(|s| {
            !s.is_empty() && s.len() <= 39 && s.bytes().all(|b| b.is_ascii_digit())
        })
    {
        return Err("invalid pilot attempt header".into());
    }
    let mut cases = Vec::new();
    let mut receipts = Vec::new();
    let mut gap = false;
    let mut rejected = false;
    for t in [3, 4] {
        for (i, f) in [0.5, 1., 2.].into_iter().enumerate() {
            let case = format!("T{t}-F{}", i + 1);
            let job = format!("{run}-{case}");
            let input = root.join(format!("{case}-input.json"));
            let result = root.join(format!("{case}-result.json"));
            let receipt = root.join(format!("{case}-receipt.json"));
            let present = input.try_exists()?;
            if (!present && (result.try_exists()? || receipt.try_exists()?)) || (present && gap) {
                return Err(
                    format!("{case}: records outside the original sequential attempt").into(),
                );
            }
            let state = if !present {
                gap = true;
                "not_started"
            } else {
                let (physical, ih) = read(&input)?;
                let thickness = f64::from(t) / 1000.;
                if physical != model(thickness, f, &job) {
                    return Err(format!("{case}: input identity mismatch").into());
                }
                if !receipt.try_exists()? {
                    gap = true;
                    "outcome_unknown"
                } else {
                    let (reply, rh) = read(&result)?;
                    check_echo(physical, &reply)?;
                    let checked = compare(&reply, thickness, f)?;
                    let expected = json!({"case":case,"job_id":job,"agent_id":agent,"thickness_mm":t,
                        "downward_force_n":f,"input_sha256":ih,"result_sha256":rh,"check":checked});
                    if read(&receipt)?.0 != expected {
                        return Err(format!("{case}: receipt mismatch").into());
                    }
                    receipts.push(expected);
                    if checked["passed"] == true {
                        "verified"
                    } else {
                        rejected = true;
                        "rejected"
                    }
                }
            };
            cases.push(json!({"case":case,"job_id":job,"state":state}));
        }
    }
    let summary = root.join("predictions.json");
    let status = if summary.try_exists()? {
        let (m, _) = read(&summary)?;
        if gap
            || m["run_id"] != run
            || m["agent_id"] != agent
            || m["method"] != "solve_beam_1d"
            || m["sdk_version"] != header["sdk_version"]
            || m["definition_sha256"] != header["definition_sha256"]
            || m["span_m"] != super::L
            || m["width_m"] != super::WIDTH
            || m["assumed_E_pa"] != super::YOUNG
            || m["design_limit_m"] != super::LIMIT_M
            || m["numerical_tolerance"] != json!({"absolute_m":super::ABS_M,"relative":super::REL})
            || m["rows"] != Value::Array(receipts)
            || m["passed"] != !rejected
        {
            return Err("final manifest does not match verified receipts".into());
        }
        if rejected { "rejected" } else { "complete" }
    } else {
        "incomplete"
    };
    Ok(json!({"run_id":run,"agent_id":agent,"status":status,"cases":cases}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        path::PathBuf,
        time::{SystemTime, UNIX_EPOCH},
    };
    struct Run(PathBuf);
    impl Drop for Run {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn setup() -> Run {
        let dir = std::env::temp_dir().join(format!(
            "beam-journal-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        let r = Run(dir);
        retain(
            &r.0,
            "run-intent.json",
            &json!({"schema":"kyuubiki.cantilever-attempt/v1",
            "run_id":"beam-123","method":"solve_beam_1d","agent_id":"fixture","sdk_version":"test",
            "definition_sha256":"0".repeat(64)}),
        )
        .unwrap();
        r
    }
    #[test]
    fn uncommitted_output_is_unknown_and_reinspection_never_replaces_intent() {
        let r = setup();
        let m = model(0.003, 0.5, "beam-123-T3-F1");
        retain(&r.0, "T3-F1-input.json", &m).unwrap();
        retain(&r.0, "T3-F1-result.json", &json!({"stale":true})).unwrap();
        assert!(retain(&r.0, "T3-F1-input.json", &json!({})).is_err());
        let report = inspect(&r.0).unwrap();
        assert_eq!(report["cases"][0]["state"], "outcome_unknown");
        assert_eq!(inspect(&r.0).unwrap(), report);
        assert_eq!(read(&r.0.join("T3-F1-input.json")).unwrap().0, m);
    }

    #[test]
    fn later_input_after_unresolved_attempt_is_not_a_valid_prefix() {
        let r = setup();
        for (i, f) in [0.5, 1.].into_iter().enumerate() {
            let case = format!("T3-F{}", i + 1);
            retain(
                &r.0,
                &format!("{case}-input.json"),
                &model(0.003, f, &format!("beam-123-{case}")),
            )
            .unwrap();
        }
        assert!(
            inspect(&r.0)
                .unwrap_err()
                .to_string()
                .contains("sequential attempt")
        );
    }
}
