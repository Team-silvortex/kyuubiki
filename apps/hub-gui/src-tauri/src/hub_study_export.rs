#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum StudyDocumentKind {
    Page,
    Report,
    Design,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StudyDocument {
    kind: StudyDocumentKind,
    content: String,
}

// Admission to the native picker, not a numerical proof. The two job
// identities must refer to distinct versions of a single project and model.
fn is_editor_report(data: &serde_json::Value) -> bool {
    let Some([first, last]) = data["versions"].as_array().map(Vec::as_slice) else {
        return false;
    };
    let verified = match data["format"].as_str() {
        Some("kyuubiki.beam-editor/v1") => {
            data.get("lese").is_none()
                && data["modelCalls"].as_array().is_some_and(|v| v.len() == 1)
        }
        Some("kyuubiki.beam-lese/v1") => beam_lese_report::valid(data),
        _ => false,
    };
    verified
        && data["sample"] == "cantilever-editor"
        && data["progress"]["phase"] == "done"
        && data["progress"]["jobs"] == 2
        && first["version"] == 1
        && last["version"] == 2
        && first["projectId"] == data["jobGroup"]
        && first["projectId"] == last["projectId"]
        && first["modelId"] == last["modelId"]
        && first["jobId"] != last["jobId"]
        && first["versionId"] != last["versionId"]
        && [first, last].iter().all(|row| {
            ["projectId", "modelId", "versionId", "jobId"]
                .iter()
                .all(|key| {
                    row[*key].as_str().is_some_and(|s| {
                        (1..=160).contains(&s.len())
                            && s.bytes()
                                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                    })
                })
                && ["depthMm", "tipMm", "peakStressMPa", "strainEnergyJ"]
                    .iter()
                    .all(|key| row[*key].is_number())
        })
}

impl StudyDocument {
    fn suggested_name(&self) -> Result<&'static str, String> {
        let limit = match self.kind {
            StudyDocumentKind::Report | StudyDocumentKind::Page => 2 * 1024 * 1024,
            StudyDocumentKind::Design => 64 * 1024,
        };
        if self.content.len() > limit {
            return Err("study_document:large".into());
        }
        let data: serde_json::Value =
            serde_json::from_str(&self.content).map_err(|_| "study_document:invalid")?;
        match self.kind {
            StudyDocumentKind::Report | StudyDocumentKind::Page if harness_report::valid(&data) => {
                Ok(if matches!(self.kind, StudyDocumentKind::Page) {
                    "harness-study.html"
                } else {
                    "harness-study.json"
                })
            }
            StudyDocumentKind::Report | StudyDocumentKind::Page
                if stand_lese_report::valid(&data) =>
            {
                Ok(if matches!(self.kind, StudyDocumentKind::Page) {
                    "stand-study.html"
                } else {
                    "stand-study.json"
                })
            }
            StudyDocumentKind::Report | StudyDocumentKind::Page
                if field_lese_report::valid(&data) =>
            {
                Ok(if matches!(self.kind, StudyDocumentKind::Page) {
                    "field-transfer.html"
                } else {
                    "field-transfer.json"
                })
            }
            StudyDocumentKind::Report | StudyDocumentKind::Page
                if truss_report::complete(&data) =>
            {
                Ok(if matches!(self.kind, StudyDocumentKind::Page) {
                    "truss-study.html"
                } else {
                    "truss-study.json"
                })
            }
            StudyDocumentKind::Report | StudyDocumentKind::Page if is_editor_report(&data) => {
                Ok(if matches!(self.kind, StudyDocumentKind::Page) {
                    "beam-editor.html"
                } else {
                    "beam-editor.json"
                })
            }
            StudyDocumentKind::Report | StudyDocumentKind::Page
                if data["format"] == "kyuubiki.beam-mission/v1"
                    && data["sample"] == "cantilever-load-sweep"
                    && matches!(
                        data["progress"]["phase"].as_str(),
                        Some("done" | "failed" | "stopped")
                    )
                    && data["batches"].is_array()
                    && data["winners"].is_array() =>
            {
                Ok(if matches!(self.kind, StudyDocumentKind::Page) {
                    "beam-mission.html"
                } else {
                    "beam-mission.json"
                })
            }
            StudyDocumentKind::Design
                if data["model_schema_version"] == "kyuubiki.model/v1"
                    && data["kind"] == "beam_1d"
                    && data["nodes"].as_array().is_some_and(|v| v.len() == 3)
                    && data["elements"].as_array().is_some_and(|v| v.len() == 2)
                    && data["load_cases"]["entries"]
                        .as_array()
                        .is_some_and(|v| v.len() == 3) =>
            {
                Ok("beam-design.json")
            }
            _ => Err("study_document:invalid".into()),
        }
    }

    fn extension(&self) -> &'static str {
        if matches!(self.kind, StudyDocumentKind::Page) {
            "html"
        } else {
            "json"
        }
    }

    fn contents(&self) -> Result<std::borrow::Cow<'_, str>, String> {
        if matches!(self.kind, StudyDocumentKind::Page) {
            study_page::render(&self.content).map(std::borrow::Cow::Owned)
        } else {
            Ok(std::borrow::Cow::Borrowed(&self.content))
        }
    }

    #[cfg(test)]
    fn save_new(&self, path: &Path) -> Result<(), String> {
        self.write_new(path, &self.contents()?)
    }

    fn write_new(&self, path: &Path, content: &str) -> Result<(), String> {
        use std::io::Write;
        if !path.is_absolute()
            || !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case(self.extension()))
        {
            return Err("study_document:extension".into());
        }
        // The native chooser supplies the entire destination. Never truncate an
        // existing file, even if its name became occupied after the dialog closed.
        let mut options = fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(path).map_err(|_| "study_document:create")?;
        if file
            .write_all(content.as_bytes())
            .and_then(|_| file.sync_all())
            .is_err()
        {
            drop(file);
            let _ = fs::remove_file(path);
            return Err("study_document:write".into());
        }
        Ok(())
    }
}

#[tauri::command]
async fn save_study_document(
    window: tauri::WebviewWindow,
    payload: StudyDocument,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let name = payload.suggested_name()?;
    let picker = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(name)
        .add_filter(
            payload.extension().to_ascii_uppercase(),
            &[payload.extension()],
        );
    tauri::async_runtime::spawn_blocking(move || {
        let content = payload.contents()?;
        let Some(file) = picker.blocking_save_file() else {
            return Ok(false);
        };
        let mut path = file.into_path().map_err(|_| "study_document:path")?;
        if path.extension().is_none() {
            path.set_extension(payload.extension());
        }
        payload.write_new(&path, &content)?;
        Ok(true)
    })
    .await
    .map_err(|_| "study_document:dialog".to_string())?
}

#[cfg(test)]
mod study_document_tests {
    use super::*;

    fn report() -> StudyDocument {
        StudyDocument {
            kind: StudyDocumentKind::Report,
            content: json!({
                "format": "kyuubiki.beam-mission/v1", "sample": "cantilever-load-sweep",
                "progress": {"phase":"stopped"}, "batches": [], "winners": []
            })
            .to_string(),
        }
    }

    #[test]
    fn document_is_typed_bounded_and_cannot_name_a_destination() {
        let mut doc = report();
        assert_eq!(doc.suggested_name().unwrap(), "beam-mission.json");
        doc.kind = StudyDocumentKind::Design;
        assert!(doc.suggested_name().is_err());
        doc.content = json!({
            "kind":"beam_1d", "model_schema_version":"kyuubiki.model/v1",
            "nodes":[{},{},{}], "elements":[{},{}], "load_cases":{"entries":[{},{},{}]}
        })
        .to_string();
        assert_eq!(doc.suggested_name().unwrap(), "beam-design.json");
        doc.content.push_str(&" ".repeat(65536));
        assert!(doc.suggested_name().is_err());
        assert!(
            serde_json::from_value::<StudyDocument>(json!({
                "kind":"report", "content":report().content, "path":"other.json"
            }))
            .is_err()
        );
    }

    #[test]
    fn editor_reports_cannot_reuse_a_job_or_export_a_design() {
        let mut record = json!({
            "format": "kyuubiki.beam-editor/v1", "sample": "cantilever-editor",
            "jobGroup": "p", "progress": {"phase":"done","jobs":2}, "modelCalls":[{"round":1}],
            "versions": [
                {"projectId":"p","modelId":"m","version":1,"versionId":"v1","jobId":"j1",
                 "depthMm":4,"tipMm":-1.812,"peakStressMPa":18.75,"strainEnergyJ":0.00272},
                {"projectId":"p","modelId":"m","version":2,"versionId":"v2","jobId":"j2",
                 "depthMm":4.9,"tipMm":-0.9855,"peakStressMPa":12.49,"strainEnergyJ":0.00148}
            ]
        });
        let mut doc = StudyDocument {
            kind: StudyDocumentKind::Report,
            content: record.to_string(),
        };
        assert_eq!(doc.suggested_name().unwrap(), "beam-editor.json");
        doc.kind = StudyDocumentKind::Design;
        assert!(doc.suggested_name().is_err());
        doc.kind = StudyDocumentKind::Page;
        assert_eq!(doc.suggested_name().unwrap(), "beam-editor.html");
        for (key, value) in [
            ("versionId", "v1"),
            ("jobId", "j1"),
            ("projectId", "other"),
            ("modelId", "different"),
            ("jobId", ""),
            ("versionId", "../v2"),
        ] {
            let mut bad = record.clone();
            bad["versions"][1][key] = json!(value);
            assert!(!is_editor_report(&bad));
        }
        record["progress"]["phase"] = json!("stopped");
        assert!(!is_editor_report(&record));
    }

    #[test]
    fn export_is_exact_and_cannot_overwrite_an_earlier_result() {
        let path = std::env::temp_dir().join(format!(
            "study-{}-{}.json",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let mut doc = report();
        assert!(doc.save_new(Path::new("relative.json")).is_err());
        assert!(doc.save_new(&path.with_extension("txt")).is_err());
        doc.save_new(&path).unwrap();
        doc.content.push(' ');
        assert!(doc.save_new(&path).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), report().content);
        fs::remove_file(&path).unwrap();
    }

    // Test the production writer separately from the OS chooser. Only consumes
    // the opt-in synthetic study harness's own, already checked local evidence.
    #[test]
    #[ignore = "requires hub-research-live.mjs output; set KYUUBIKI_STUDY_RUN to its directory name"]
    fn native_export_from_study_receipts() {
        let run = std::env::var("KYUUBIKI_STUDY_RUN").unwrap();
        let guided = run.starts_with("guided-beam-");
        let truss = run.starts_with("truss-study-");
        let harness = run.starts_with("harness-live-");
        let lese = harness || run.starts_with("hub-lese-");
        let prefix = if harness {
            "harness-live-"
        } else if lese {
            "hub-lese-"
        } else if truss {
            "truss-study-"
        } else if guided {
            "guided-beam-"
        } else {
            "hub-beam-live-"
        };
        let suffix = run.strip_prefix(prefix).unwrap();
        assert!(suffix.len() == 6 && suffix.bytes().all(|b| b.is_ascii_alphanumeric()));
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../outputs")
            .canonicalize()
            .unwrap();
        let mut dir = root.join(run);
        assert_eq!(dir.canonicalize().unwrap(), dir);
        assert_eq!(dir.parent(), Some(root.as_path()));
        let mut files = vec![
            ("report.json", StudyDocumentKind::Page),
            ("report.json", StudyDocumentKind::Report),
        ];
        if harness {
            let case = std::env::var("KYUUBIKI_HARNESS_CASE").unwrap();
            assert!((1..=32).contains(&case.len()));
            assert!(
                case.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
            );
            dir.push(case);
            assert_eq!(dir.canonicalize().unwrap(), dir);
        } else if guided {
            let case = std::env::var("KYUUBIKI_GUIDED_CASE").unwrap();
            assert!(matches!(
                case.as_str(),
                "fixture" | "model-2N" | "model-3N" | "model-5N"
            ));
            dir.push(case);
            assert_eq!(dir.canonicalize().unwrap(), dir);
        } else if !truss && !lese {
            let path = dir.join("report.json");
            let info = path.symlink_metadata().unwrap();
            assert!(info.is_file() && info.len() < 2 * 1024 * 1024);
            let report: serde_json::Value =
                serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            let winners = report["winners"].as_array().unwrap();
            if winners.is_empty() {
                assert!(report["savedJob"].is_null());
                assert_eq!(
                    dir.join("design.json")
                        .symlink_metadata()
                        .unwrap_err()
                        .kind(),
                    std::io::ErrorKind::NotFound
                );
            } else {
                assert_eq!(report["progress"]["phase"], "done");
                assert!(report["savedJob"].is_object());
                files.push(("design.json", StudyDocumentKind::Design));
            }
        }
        for (input, kind) in files {
            let source = dir.join(input);
            let info = source.symlink_metadata().unwrap();
            assert!(info.is_file() && info.len() < 2 * 1024 * 1024);
            let doc = StudyDocument {
                kind,
                content: fs::read_to_string(source).unwrap(),
            };
            if lese {
                let data: serde_json::Value = serde_json::from_str(&doc.content).unwrap();
                let stem = match data["format"].as_str().unwrap() {
                    "kyuubiki.harness-lese/v1" if harness => "harness-study.",
                    "kyuubiki.stand-lese/v1" => "stand-study.",
                    "kyuubiki.beam-lese/v1" => "beam-editor.",
                    "kyuubiki.field-lese/v1" => "field-transfer.",
                    "kyuubiki.truss-lese/v1" => "truss-study.",
                    other => panic!("unexpected Lese study {other}"),
                };
                assert!(doc.suggested_name().unwrap().starts_with(stem));
            }
            let path = dir.join(doc.suggested_name().unwrap());
            doc.save_new(&path).unwrap();
            let saved = fs::read_to_string(path).unwrap();
            if matches!(doc.kind, StudyDocumentKind::Page) {
                assert!(saved.contains("<details>") && !saved.contains("<script"));
            } else {
                assert_eq!(saved, doc.content);
            }
        }
    }
}
