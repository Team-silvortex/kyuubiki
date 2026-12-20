use super::*;
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(unix)]
#[test]
fn sync_the_current_directory_for_a_bare_report_name() {
    assert_eq!(output_dir(Path::new("decision.json")), Path::new("."));
    assert_eq!(
        output_dir(Path::new("runs/decision.json")),
        Path::new("runs")
    );
}

struct Scratch(std::path::PathBuf);
impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = env::temp_dir().join(format!(
            "robust-run-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn prepare(&self) -> Plan {
        let p: Program = serde_json::from_str(include_str!(
            "../../fixtures/robust-bar-chain.workflow.json"
        ))
        .unwrap();
        let plan = p.compile(ALLOWED, 80).unwrap();
        fs::create_dir(self.0.join("batches")).unwrap();
        save(&self.0.join("program.json"), plan.program()).unwrap();
        save(&self.0.join("preview.json"), plan.preview()).unwrap();
        plan
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn ready_prefix_only_and_no_silent_replacement() {
    let tmp = Scratch::new();
    let plan = tmp.prepare();
    assert!(check_archive(&plan, &tmp.0, false).is_ok());
    assert!(check_archive(&plan, &tmp.0, true).is_err());
    let ids: Vec<_> = plan.workflow_ids().collect();
    let stub = |i: usize, s: &str| tmp.0.join("batches").join(format!("{}.{s}.json", ids[i]));
    save(&stub(0, "intent"), &"saved").unwrap();
    assert!(save(&stub(0, "intent"), &"reused").is_err());
    assert!(check_archive(&plan, &tmp.0, false).is_ok());
    save(&stub(1, "intent"), &"gap").unwrap();
    assert!(check_archive(&plan, &tmp.0, false).is_err());
    save(&stub(0, "job"), &"job").unwrap();
    save(&stub(0, "response"), &json!({})).unwrap();
    assert!(check_archive(&plan, &tmp.0, false).is_ok());
    let mut different = plan.program().clone();
    different.cases.reverse();
    assert!(check_archive(&different.compile(ALLOWED, 80).unwrap(), &tmp.0, false).is_err());
}

#[test]
fn missing_id_is_ambiguous_and_must_not_resubmit() {
    let tmp = Scratch::new();
    let plan = tmp.prepare();
    let unreachable = loopback("http://127.0.0.1:1").unwrap();
    let result = plan.run_with(
        |batch| {
            let dir = tmp.0.join("batches");
            save(
                &dir.join(format!("{}.intent.json", batch.graph.id)),
                &batch.sha256()?,
            )?;
            execute(batch, &dir, Some(&unreachable))
        },
        |_| unreachable!(),
    );
    assert!(format!("{:?}", result.unwrap_err()).contains("ambiguous submission"));
}

#[test]
fn replay_checks_rows_and_eof_even_if_the_winner_did_not_change() {
    let tmp = Scratch::new();
    let mut trace = Trace::open(&tmp.0, false).unwrap();
    trace.row(&1).unwrap();
    trace.row(&2).unwrap();
    trace.finish(&tmp.0).unwrap();
    let mut check = Trace::open(&tmp.0, true).unwrap();
    assert!(check.row(&0).is_err());
    let mut check = Trace::open(&tmp.0, true).unwrap();
    check.row(&1).unwrap();
    assert!(check.finish(&tmp.0).is_err());
    let mut check = Trace::open(&tmp.0, true).unwrap();
    check.row(&1).unwrap();
    check.row(&2).unwrap();
    check.finish(&tmp.0).unwrap();
}

#[test]
fn example_never_learns_a_remote_host_from_a_program() {
    for url in [
        "http://127.0.0.1:0",
        "http://127.0.0.1:3000/extra",
        "http://example.test:4000",
        "http://127.0.0.1:01",
    ] {
        assert!(loopback(url).is_err());
    }
}

#[test]
fn distinct_modes_cannot_cross_resume_boundaries() {
    let tmp = Scratch::new();
    let plan = tmp.prepare();
    let marker = tmp.0.join("distinct-window.json");
    assert!(distinct::run(plan, &tmp.0, None).is_err());
    save(&marker, &0usize).unwrap();
    let plan = load(&tmp.0.join("program.json"), 80).unwrap();
    assert!(check_archive(&plan, &tmp.0, false).is_err());
    let error = distinct::run(plan, &tmp.0, None).unwrap_err();
    assert!(error.to_string().contains("window mismatch"));
}
