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
    if let Err(error) = fs::hard_link(&pending, root.join(name)) {
        let _ = fs::remove_file(&pending);
        return Err(error.into());
    }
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

pub(super) struct CheckedCase {
    pub receipt: Value,
    pub input: Value,
    pub result: Value,
}

pub(super) struct Audit {
    pub header: Value,
    pub report: Value,
    pub records: Vec<CheckedCase>,
}

pub(super) fn inspect(root: &Path) -> ResultOf<Value> {
    Ok(audit(root)?.report)
}

// Export the same values we verified, never a second read after inspection.
pub(super) fn audit(root: &Path) -> ResultOf<Audit> {
    let (header, _) = read(&root.join("run-intent.json"))?;
    let run = header["run_id"].as_str().ok_or("missing run ID")?;
    let agent = header["agent_id"]
        .as_str()
        .ok_or("missing Agent identity")?;
    if header["schema"] != "kyuubiki.cantilever-attempt/v1"
        || agent.is_empty()
        || header["method"] != "solve_beam_1d"
        || header["sdk_version"].as_str().is_none_or(str::is_empty)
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
    let mut records = Vec::new();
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
                    check_echo(physical.clone(), &reply)?;
                    let checked = compare(&reply, thickness, f)?;
                    let expected = json!({"case":case,"job_id":job,"agent_id":agent,"thickness_mm":t,
                        "downward_force_n":f,"input_sha256":ih,"result_sha256":rh,"check":checked});
                    if read(&receipt)?.0 != expected {
                        return Err(format!("{case}: receipt mismatch").into());
                    }
                    records.push(CheckedCase {
                        receipt: expected,
                        input: physical,
                        result: reply,
                    });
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
            || !m["rows"]
                .as_array()
                .is_some_and(|rows| rows.iter().eq(records.iter().map(|record| &record.receipt)))
            || m["passed"] != !rejected
        {
            return Err("final manifest does not match verified receipts".into());
        }
        if rejected { "rejected" } else { "complete" }
    } else {
        "incomplete"
    };
    let report = json!({"run_id":run,"agent_id":agent,"status":status,"cases":cases});
    Ok(Audit {
        header,
        report,
        records,
    })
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

    #[test]
    fn review_never_publishes_an_unverified_run_or_overwrites_an_export() {
        use super::super::{ABS_M, L, LIMIT_M, REL, WIDTH, YOUNG, review};
        let r = setup();
        let path = r.0.join("result.kyuubiki.json");
        let mut receipts = Vec::new();
        for t in [3, 4] {
            let thickness = f64::from(t) / 1000.;
            for (index, force) in [0.5, 1., 2.].into_iter().enumerate() {
                let case = format!("T{t}-F{}", index + 1);
                let job = format!("beam-123-{case}");
                let mut input = model(thickness, force, &job);
                let ih = retain(&r.0, &format!("{case}-input.json"), &input).unwrap();
                input.as_object_mut().unwrap().remove("job_id");
                let inertia = input["elements"][0]["moment_of_inertia"].as_f64().unwrap();
                let tip = -force * L.powi(3) / (3. * YOUNG * inertia);
                let reply = json!({
                    "input":input, "max_moment":force*L, "max_stress":force*L*thickness/(2.*inertia),
                    "total_strain_energy":-force*tip/2.,
                    "nodes":[{"id":"clamp","x":0.,"uy":0.},{"id":"mid","x":L/2.,"uy":tip*5./16.},
                        {"id":"tip","x":L,"uy":tip}]
                });
                let rh = retain(&r.0, &format!("{case}-result.json"), &reply).unwrap();
                let receipt = json!({"case":case,"job_id":job,"agent_id":"fixture","thickness_mm":t,
                    "downward_force_n":force,"input_sha256":ih,"result_sha256":rh,
                    "check":compare(&reply, thickness, force).unwrap()});
                retain(&r.0, &format!("{case}-receipt.json"), &receipt).unwrap();
                receipts.push(receipt);
            }
        }
        assert!(review::export(&r.0, &path).is_err());
        assert!(!path.exists());
        retain(&r.0, "predictions.json", &json!({
            "run_id":"beam-123","agent_id":"fixture","method":"solve_beam_1d","sdk_version":"test",
            "definition_sha256":"0".repeat(64),"span_m":L,"width_m":WIDTH,"assumed_E_pa":YOUNG,
            "design_limit_m":LIMIT_M,"numerical_tolerance":{"absolute_m":ABS_M,"relative":REL},
            "rows":receipts,"passed":true
        })).unwrap();
        review::export(&r.0, &path).unwrap();
        let (saved, digest) = read(&path).unwrap();
        assert_eq!(saved["project_schema_version"], "kyuubiki.project/v2");
        assert_eq!(saved["project"]["project_id"], "pilot-beam-123");
        assert_eq!(saved["models"], json!([]));
        for (i, row) in receipts.iter().enumerate() {
            let job = &saved["jobs"][i];
            let result = &saved["results"][i];
            assert_eq!(job["input"]["job_id"], row["job_id"]);
            assert_eq!(job["job_id"], result["job_id"]);
            assert_eq!(job["result_sha256"], row["result_sha256"]);
            assert_eq!(result["result"]["nodes"][2]["uy"], row["check"]["tip_uy_m"]);
        }
        assert!(review::export(&r.0, &path).is_err());
        assert!(!r.0.join(".result.kyuubiki.json.pending").exists());
        assert_eq!(read(&path).unwrap().1, digest);
        let second = r.0.join("copy.kyuubiki.json");
        review::export(&r.0, &second).unwrap();
        assert_eq!(read(&second).unwrap().1, digest);
        fs::write(r.0.join("T3-F1-receipt.json"), b"{}").unwrap();
        let invalid = r.0.join("invalid.kyuubiki.json");
        assert!(review::export(&r.0, &invalid).is_err());
        assert!(!invalid.exists());
    }
}
