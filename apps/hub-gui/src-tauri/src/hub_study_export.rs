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

    fn save_new(&self, path: &Path) -> Result<(), String> {
        use std::io::Write;
        if !path.is_absolute()
            || !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case(self.extension()))
        {
            return Err("study_document:extension".into());
        }
        let page;
        let content = if matches!(self.kind, StudyDocumentKind::Page) {
            page = study_page::render(&self.content)?;
            &page
        } else {
            &self.content
        };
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
        let Some(file) = picker.blocking_save_file() else {
            return Ok(false);
        };
        let mut path = file.into_path().map_err(|_| "study_document:path")?;
        if path.extension().is_none() {
            path.set_extension(payload.extension());
        }
        payload.save_new(&path)?;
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
        let suffix = run.strip_prefix("hub-beam-live-").unwrap();
        assert!(suffix.len() == 6 && suffix.bytes().all(|b| b.is_ascii_alphanumeric()));
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../outputs")
            .canonicalize()
            .unwrap();
        let dir = root.join(run).canonicalize().unwrap();
        assert_eq!(dir.parent(), Some(root.as_path()));
        for (input, kind) in [
            ("report.json", StudyDocumentKind::Page),
            ("report.json", StudyDocumentKind::Report),
            ("design.json", StudyDocumentKind::Design),
        ] {
            let source = dir.join(input);
            let info = source.symlink_metadata().unwrap();
            assert!(info.is_file() && info.len() < 2 * 1024 * 1024);
            let doc = StudyDocument {
                kind,
                content: fs::read_to_string(source).unwrap(),
            };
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
