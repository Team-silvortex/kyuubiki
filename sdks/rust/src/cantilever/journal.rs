use super::{Parameters, ResultOf, check_echo, compare, model};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::Path};

// One writer owns a newly created run directory. Publish only complete records.
pub(super) fn retain(root: &Path, name: &str, value: &Value) -> ResultOf<String> {
    let pending = root.join(format!(".{name}.pending"));
    publish(root, name, value, &pending)
}

// Resumable writers need distinct staging paths after an interrupted write.
pub(super) fn publish(root: &Path, name: &str, value: &Value, pending: &Path) -> ResultOf<String> {
    let bytes = serde_json::to_vec_pretty(value)?;
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(pending)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    drop(file);
    // A hard link publishes without replacing an existing intent or receipt.
    if let Err(error) = fs::hard_link(pending, root.join(name)) {
        let _ = fs::remove_file(pending);
        return Err(error.into());
    }
    fs::remove_file(pending)?;
    #[cfg(unix)]
    fs::File::open(root)?.sync_all()?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

pub(super) fn read(path: &Path) -> ResultOf<(Value, String)> {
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
    pub parameters: Parameters,
    pub report: Value,
    pub records: Vec<CheckedCase>,
}

pub fn inspect(root: &Path) -> ResultOf<Value> {
    Ok(audit(root)?.report)
}

// Export the same values we verified, never a second read after inspection.
pub(super) fn audit(root: &Path) -> ResultOf<Audit> {
    let (header, _) = read(&root.join("run-intent.json"))?;
    let legacy = match header.get("tip_limit_rule") {
        None => true,
        Some(rule) if rule == super::TIP_LIMIT_RULE => false,
        _ => return Err("unsupported tip limit rule".into()),
    };
    let run = header["run_id"].as_str().ok_or("missing run ID")?;
    let agent = header["agent_id"]
        .as_str()
        .ok_or("missing Agent identity")?;
    let parameters = match (header["schema"].as_str(), header.get("parameters")) {
        (Some("kyuubiki.cantilever-attempt/v1"), None) => Parameters::default(),
        (Some("kyuubiki.cantilever-attempt/v2"), Some(value)) => {
            let p: Parameters = serde_json::from_value(value.clone())?;
            p.validate()?;
            if p.nominal() {
                return Err("nominal inputs require the original pilot case identifiers".into());
            }
            p
        }
        _ => return Err("invalid study parameters or schema".into()),
    };
    if agent.is_empty()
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
    let mut archived_rows = Vec::new();
    let mut gap = false;
    let mut rejected = false;
    for beam in parameters.beams() {
        for (i, f) in parameters.loads_n.into_iter().enumerate() {
            let case = format!("{}-F{}", beam.label, i + 1);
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
                if physical != model(beam, f, &job) {
                    return Err(format!("{case}: input identity mismatch").into());
                }
                if !receipt.try_exists()? {
                    gap = true;
                    "outcome_unknown"
                } else {
                    let (reply, rh) = read(&result)?;
                    check_echo(physical.clone(), &reply)?;
                    let checked = compare(&reply, beam, f)?;
                    let expected = json!({"case":case,"job_id":job,"agent_id":agent,"thickness_mm":beam.thickness_record(),
                        "downward_force_n":f,"input_sha256":ih,"result_sha256":rh,"check":checked});
                    // Verify the original bytes' semantics, including the old strict
                    // comparison. Only the recomputed, guarded row leaves this audit.
                    let archived = read(&receipt)?.0;
                    let valid = if legacy {
                        let mut original = expected.clone();
                        let check = original["check"].as_object_mut().ok_or("invalid check")?;
                        check.remove("tip_limit_status");
                        check["within_nominal_tip_limit"] = json!(
                            checked["tip_uy_m"].as_f64().ok_or("invalid tip")?.abs()
                                <= super::LIMIT_M
                        );
                        archived == original
                    } else {
                        archived == expected
                    };
                    if !valid {
                        return Err(format!("{case}: receipt mismatch").into());
                    }
                    archived_rows.push(archived);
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
        let modulus_ok = if parameters.nominal() {
            m["assumed_E_pa"] == parameters.beams()[0].young
        } else {
            m.get("assumed_E_pa").is_none()
        };
        if gap
            || m["run_id"] != run
            || m["agent_id"] != agent
            || m["method"] != "solve_beam_1d"
            || m["sdk_version"] != header["sdk_version"]
            || m["definition_sha256"] != header["definition_sha256"]
            || m["span_m"] != parameters.span_mm / 1000.
            || m["width_m"] != parameters.width_mm / 1000.
            || m.get("parameters") != header.get("parameters")
            || !modulus_ok
            || m["design_limit_m"] != super::LIMIT_M
            || m["numerical_tolerance"] != json!({"absolute_m":super::ABS_M,"relative":super::REL})
            || m.get("tip_limit_rule") != header.get("tip_limit_rule")
            || m["rows"].as_array() != Some(&archived_rows)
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
        parameters,
        report,
        records,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        path::PathBuf,
        sync::atomic::{AtomicUsize, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };
    struct Run(PathBuf);
    impl Drop for Run {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn setup() -> Run {
        // Parallel tests can start in the same clock tick, even with as_nanos().
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "beam-journal-{}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed),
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
            &json!({"schema":"kyuubiki.cantilever-attempt/v1", "tip_limit_rule":super::super::TIP_LIMIT_RULE,
            "run_id":"beam-123","method":"solve_beam_1d","agent_id":"fixture","sdk_version":"test",
            "definition_sha256":"0".repeat(64)}),
        )
        .unwrap();
        r
    }
    #[test]
    fn uncommitted_output_is_unknown_and_reinspection_never_replaces_intent() {
        let r = setup();
        let m = model(Parameters::default().beams()[0], 0.5, "beam-123-T3-F1");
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
                &model(
                    Parameters::default().beams()[0],
                    f,
                    &format!("beam-123-{case}"),
                ),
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
        roundtrip(Parameters::default(), false);
    }

    #[test]
    fn separate_moduli_survive_offline_review_but_a_mixed_manifest_is_rejected() {
        roundtrip(
            Parameters {
                span_mm: 250.,
                width_mm: 25.,
                thickness_mm: [3.5, 3.5],
                youngs_gpa: [69., 200.],
                loads_n: [0.75, 1.5, 3.],
            },
            false,
        );
    }

    #[test]
    fn old_strict_receipts_reopen_with_guarded_results_without_rewriting_history() {
        let p = Parameters {
            loads_n: [0.5, 1.164375, 2.76],
            ..Parameters::default()
        };
        roundtrip(p, true);
        roundtrip(p, false);
    }

    fn roundtrip(p: Parameters, legacy: bool) {
        use super::super::{ABS_M, LIMIT_M, REL, review};
        let r = setup();
        let span = p.span_mm / 1000.;
        if !p.nominal() {
            let intent = r.0.join("run-intent.json");
            let (mut header, _) = read(&intent).unwrap();
            header["schema"] = json!("kyuubiki.cantilever-attempt/v2");
            header["parameters"] = json!(p);
            if legacy {
                header.as_object_mut().unwrap().remove("tip_limit_rule");
            }
            fs::write(intent, serde_json::to_vec(&header).unwrap()).unwrap();
        }
        let path = r.0.join("result.kyuubiki.json");
        let mut receipts = Vec::new();
        for beam in p.beams() {
            let t = beam.thickness_record();
            let thickness = beam.thickness_mm / 1000.;
            for (index, force) in p.loads_n.into_iter().enumerate() {
                let case = format!("{}-F{}", beam.label, index + 1);
                let job = format!("beam-123-{case}");
                let mut input = model(beam, force, &job);
                let ih = retain(&r.0, &format!("{case}-input.json"), &input).unwrap();
                input.as_object_mut().unwrap().remove("job_id");
                let inertia = input["elements"][0]["moment_of_inertia"].as_f64().unwrap();
                let tip = -force * span.powi(3) / (3. * beam.young * inertia);
                let reply = json!({
                    "input":input, "max_moment":force*span, "max_stress":force*span*thickness/(2.*inertia),
                    "total_strain_energy":-force*tip/2.,
                    "nodes":[{"id":"clamp","x":0.,"uy":0.},{"id":"mid","x":span/2.,"uy":tip*5./16.},
                        {"id":"tip","x":span,"uy":tip}]
                });
                let rh = retain(&r.0, &format!("{case}-result.json"), &reply).unwrap();
                let mut check = compare(&reply, beam, force).unwrap();
                if legacy {
                    check.as_object_mut().unwrap().remove("tip_limit_status");
                    check["within_nominal_tip_limit"] = json!(tip.abs() <= LIMIT_M);
                }
                let receipt = json!({"case":case,"job_id":job,"agent_id":"fixture","thickness_mm":t,
                    "downward_force_n":force,"input_sha256":ih,"result_sha256":rh,
                    "check":check});
                retain(&r.0, &format!("{case}-receipt.json"), &receipt).unwrap();
                receipts.push(receipt);
            }
        }
        assert!(review::export(&r.0, &path).is_err());
        assert!(review::verified_run(&r.0).is_err());
        assert!(!path.exists());
        let mut manifest = json!({
            "run_id":"beam-123","agent_id":"fixture","method":"solve_beam_1d","sdk_version":"test",
            "definition_sha256":"0".repeat(64),"span_m":span,"width_m":p.width_mm/1000.,
            "design_limit_m":LIMIT_M,"numerical_tolerance":{"absolute_m":ABS_M,"relative":REL},
            "rows":receipts,"passed":true
        });
        if p.nominal() {
            manifest["assumed_E_pa"] = json!(69e9);
        } else {
            manifest["parameters"] = json!(p);
        }
        if !legacy {
            manifest["tip_limit_rule"] = json!(super::super::TIP_LIMIT_RULE);
        }
        let original_digest = retain(&r.0, "predictions.json", &manifest).unwrap();
        let verified = review::verified_run(&r.0).unwrap();
        assert_eq!(verified.parameters, p);
        if !legacy {
            assert_eq!(verified.rows, receipts);
        }
        if p.loads_n[2] == 2.76 {
            for index in [1, 5] {
                let check = &verified.rows[index]["check"];
                assert_eq!(check["tip_limit_status"], "boundary");
                assert_eq!(check["within_nominal_tip_limit"], Value::Null);
            }
        }
        assert_eq!(
            read(&r.0.join("predictions.json")).unwrap().1,
            original_digest
        );
        assert_eq!(verified.run_id, "beam-123");
        assert!(!path.exists());
        review::export(&r.0, &path).unwrap();
        let (saved, digest) = read(&path).unwrap();
        assert_eq!(saved["project_schema_version"], "kyuubiki.project/v2");
        assert_eq!(saved["project"]["project_id"], "pilot-beam-123");
        assert_eq!(saved["models"], json!([]));
        for (i, row) in receipts.iter().enumerate() {
            let job = &saved["jobs"][i];
            assert_eq!(job.get("parameters"), manifest.get("parameters"));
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
        if p.loads_n[2] == 2.76 {
            let row = &mut manifest["rows"][5];
            if legacy {
                row["check"]["within_nominal_tip_limit"] =
                    json!(!row["check"]["within_nominal_tip_limit"].as_bool().unwrap());
            } else {
                row["check"]["tip_limit_status"] = json!("below");
            }
            fs::write(
                r.0.join("B-F3-receipt.json"),
                serde_json::to_vec(row).unwrap(),
            )
            .unwrap();
            fs::write(
                r.0.join("predictions.json"),
                serde_json::to_vec(&manifest).unwrap(),
            )
            .unwrap();
        } else if p.nominal() {
            fs::write(r.0.join("T3-F1-receipt.json"), b"{}").unwrap();
        } else {
            manifest["parameters"]["youngs_gpa"][1] = json!(210.);
            fs::write(
                r.0.join("predictions.json"),
                serde_json::to_vec(&manifest).unwrap(),
            )
            .unwrap();
        }
        let invalid = r.0.join("invalid.kyuubiki.json");
        assert!(review::verified_run(&r.0).is_err());
        assert!(review::export(&r.0, &invalid).is_err());
        assert!(!invalid.exists());
    }
}
