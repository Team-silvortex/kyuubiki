use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::process::{Command, Output};
use std::sync::atomic::{AtomicU64, Ordering};

const BINARY: &str = env!("CARGO_BIN_EXE_kyuubiki-benchmark");
struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "kyuubiki-paired-ci-{}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&root).unwrap();
        Self(root)
    }
    fn run(&self, extra: &[&str]) -> Output {
        Command::new(BINARY)
            .current_dir(&self.0)
            .args([
                "--matrix",
                "core",
                "--profile",
                "medium",
                "--case-exact",
                "axial-bar-medium",
                "--repeat",
                "3",
                "--format",
                "json",
                "--paired-baseline-executable",
                BINARY,
                "--paired-baseline-out",
                "baseline.json",
                "--paired-samples-out",
                "samples.jsonl",
                "--baseline-out",
                "current.json",
                "--compare-report-out",
                "comparison.md",
            ])
            .args(extra)
            .output()
            .unwrap()
    }
    fn json(&self, name: &str) -> Value {
        serde_json::from_slice(&fs::read(self.0.join(name)).unwrap()).unwrap()
    }
    fn samples(&self) -> Vec<Value> {
        fs::read_to_string(self.0.join("samples.jsonl"))
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn real_cli_retains_all_paired_samples_and_matching_summaries() {
    let fixture = Fixture::new();
    let output = fixture.run(&[]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let current = fixture.json("current.json");
    assert_eq!(
        current,
        serde_json::from_slice::<Value>(&output.stdout).unwrap()
    );
    let samples = fixture.samples();
    assert_eq!(samples.len(), 6);
    let sides: Vec<_> = samples
        .iter()
        .map(|sample| sample["side"].as_str().unwrap())
        .collect();
    assert_eq!(
        sides,
        [
            "baseline", "current", "current", "baseline", "baseline", "current"
        ]
    );
    for (side, name) in [("current", "current.json"), ("baseline", "baseline.json")] {
        let report = fixture.json(name);
        let mut times: Vec<_> = samples
            .iter()
            .filter(|sample| sample["side"] == side)
            .map(|sample| sample["result"]["median_ms"].as_f64().unwrap())
            .collect();
        times.sort_by(f64::total_cmp);
        assert_eq!(report["repeat"], 3);
        assert_eq!(report["cases"][0]["median_ms"].as_f64().unwrap(), times[1]);
        assert_eq!(
            report["rss_scope"],
            "isolated_sample_process_high_water_mark"
        );
        assert!(samples.iter().all(|sample| sample["result"]["repeat"] == 1));
    }
    assert!(fixture.0.join("comparison.md").is_file());
}

#[test]
fn output_alias_is_rejected_before_truncating_existing_evidence() {
    let fixture = Fixture::new();
    fs::write(fixture.0.join("current.json"), b"keep").unwrap();
    let output = fixture.run(&["--paired-baseline-out", "./current.json"]);
    assert_eq!(output.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&output.stderr).contains("must be distinct"));
    assert_eq!(fs::read(fixture.0.join("current.json")).unwrap(), b"keep");
    assert!(!fixture.0.join("samples.jsonl").exists());
}

#[test]
fn non_executable_baseline_retains_failed_attempt_without_success_summary() {
    let fixture = Fixture::new();
    fs::write(fixture.0.join("not-executable"), b"not a benchmark").unwrap();
    let output = fixture.run(&["--paired-baseline-executable", "not-executable"]);
    assert_eq!(output.status.code(), Some(2));
    let samples = fixture.samples();
    assert_eq!(samples.len(), 1);
    assert_eq!(samples[0]["side"], "baseline");
    assert!(
        samples[0]["error"]
            .as_str()
            .unwrap()
            .contains("failed to start")
    );
    assert!(!fixture.0.join("current.json").exists());
    assert!(!fixture.0.join("baseline.json").exists());
}
