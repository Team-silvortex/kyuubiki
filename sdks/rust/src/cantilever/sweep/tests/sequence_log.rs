use super::{resource_cases::request, *};
#[path = "sequence_batches.rs"]
mod batches;
use std::{
    path::PathBuf,
    process::Command,
    sync::atomic::{AtomicUsize, Ordering},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        static SEQUENCE: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "kyuubiki-log-test-{}-{}-{}",
            std::process::id(),
            SEQUENCE.fetch_add(1, Ordering::Relaxed),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        Self(root)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn start(root: &Path, manual: bool) -> SequenceCheckpoint {
    let q = request();
    let metrology = ManualSetup {
        thickness_mm: q.specimens.each_ref().map(|s| s.thickness_mm),
        force_error_n: q.specimens[0].force_error_n,
    };
    SequenceCheckpoint::create(root, q, 100, manual.then_some(metrology)).unwrap()
}

fn submit(log: &SequenceCheckpoint, reading: Option<SequenceReading>) -> SequenceSubmission {
    SequenceSubmission {
        revision: log.revision.clone(),
        action: log.report.next.unwrap(),
        reading,
    }
}

fn check(log: &SequenceCheckpoint, baseline: BaselineReading) -> SequenceEvent {
    SequenceEvent::Check(BaselineSubmission {
        revision: log.revision.clone(),
        after_step: log.report.history.len(),
        baseline,
    })
}

fn repeat(log: &SequenceCheckpoint, zero: [f64; 2], response: [f64; 2]) -> SequenceEvent {
    let saved = log.report.history.last().unwrap().reading;
    check(
        log,
        BaselineReading::SameMount {
            before_um: zero,
            after_um: zero,
            loaded: SequenceReading {
                force_n: saved.force_n,
                probe_um: saved.probe_um + zero[0] + response[0],
                tip_um: saved.tip_um + zero[1] + response[1],
            },
        },
    )
}

fn prefix(dir: &Path, n: usize) -> SequenceCheckpoint {
    let mut log = start(dir, true);
    let mut writer = SequenceWriter::new(dir);
    for h in request().replay_sequence(100, n).unwrap().history {
        log = writer
            .submit(SequenceEvent::Measurement(submit(&log, Some(h.reading))))
            .unwrap();
    }
    SequenceCheckpoint::reopen(dir).unwrap()
}

#[test]
fn ninth_ack_survives_process_kill_and_continues_once() {
    const CHILD: &str = "KYUUBIKI_TEST_SEQUENCE_WRITER";
    let expected = request().replay_sequence(100, 11).unwrap();
    if let Some(root) = std::env::var_os(CHILD) {
        let root = PathBuf::from(root);
        let dir = root.join("manual");
        let mut log = start(&dir, true);
        let mut writer = SequenceWriter::new(&dir);
        for h in &expected.history[..9] {
            assert_eq!(log.report.next, Some(h.action));
            log = writer
                .submit(SequenceEvent::Measurement(submit(&log, Some(h.reading))))
                .unwrap();
        }
        fs::write(root.join("ack"), serde_json::to_vec(&log).unwrap()).unwrap();
        fs::write(root.join("ready"), []).unwrap();
        std::thread::sleep(Duration::from_secs(60));
        panic!("parent failed to terminate writer");
    }
    let temp = Temp::new();
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            concat!(
                module_path!(),
                "::ninth_ack_survives_process_kill_and_continues_once"
            )
            .split_once("::")
            .unwrap()
            .1,
        ])
        .env(CHILD, &temp.0)
        .spawn()
        .unwrap();
    let start = Instant::now();
    while !temp.0.join("ready").exists() {
        assert_eq!(child.try_wait().unwrap(), None);
        if start.elapsed() > Duration::from_secs(40) {
            let _ = child.kill();
            let _ = child.wait();
            panic!("no acknowledgement from writer");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    child.kill().unwrap();
    assert!(!child.wait().unwrap().success());
    let dir = temp.0.join("manual");
    let log = SequenceCheckpoint::reopen(&dir).unwrap();
    let mut ack: serde_json::Value =
        serde_json::from_slice(&fs::read(temp.0.join("ack")).unwrap()).unwrap();
    assert!(ack["baseline"].is_null());
    ack["baseline"] = json!({"after_step":9,"cost":8,"reserve":8,"shortfall":0,"remount":false});
    assert_eq!(serde_json::to_value(&log).unwrap(), ack);
    assert_eq!(log.report.history.len(), 9);
    assert_eq!((log.report.spent, log.report.remaining), (136, 44));
    assert_eq!(log.report.next, Some(expected.history[9].action));
    assert!(log.input.specimens.iter().all(|s| {
        s.source == ReadingSource::Manual
            && s.spans
                .iter()
                .all(|r| r.loads_n == [0.; 3] && r.probe_um == [0.; 3] && r.tips_um == [0.; 3])
    }));
    let mut writer = SequenceWriter::new(&dir);
    let stale = SequenceEvent::Measurement(submit(&log, Some(expected.history[9].reading)));
    assert!(writer.submit(stale.clone()).is_err());
    let control = repeat(&log, [0.; 2], [0.; 2]);
    let verified = writer.submit(control.clone()).unwrap();
    assert_eq!(verified.checks[0].verdict, BaselineVerdict::Compatible);
    assert!(verified.baseline.is_none());
    assert_eq!(
        (verified.report.spent, verified.report.remaining),
        (144, 36)
    );
    assert!(writer.submit(control).is_err());
    assert!(writer.submit(stale).is_err());
    let next = writer
        .submit(SequenceEvent::Measurement(submit(
            &verified,
            Some(expected.history[9].reading),
        )))
        .unwrap();
    let done = writer
        .submit(SequenceEvent::Measurement(submit(
            &next,
            Some(expected.history[10].reading),
        )))
        .unwrap();
    let mut expected = expected;
    for h in &mut expected.history[9..] {
        h.spent += 8;
    }
    expected.spent += 8;
    expected.remaining -= 8;
    assert_eq!(
        serde_json::to_value(&done.report).unwrap(),
        serde_json::to_value(expected).unwrap()
    );
    assert_eq!(
        SequenceCheckpoint::reopen(&dir).unwrap().report.state,
        SequenceState::Complete
    );
}

#[test]
fn zero_offsets_need_a_fresh_check_while_changed_compliance_ends_the_mount() {
    for n in [4, 9] {
        let root = Temp::new();
        let dir = root.0.join("log");
        let log = prefix(&dir, n);
        let mut writer = SequenceWriter::new(&dir);
        let drift = writer.submit(repeat(&log, [0.6, -0.4], [0., 0.])).unwrap();
        assert_eq!(drift.checks[0].verdict, BaselineVerdict::Rezero);
        assert!(drift.baseline.is_some());
        assert_eq!(drift.report.spent, log.report.spent + 8);
        assert_eq!(drift.report.next, log.report.next);
        assert!(
            writer
                .submit(SequenceEvent::Measurement(submit(
                    &drift,
                    Some(log.report.history[0].reading)
                )))
                .is_err()
        );
        let clean = writer.submit(repeat(&drift, [0.; 2], [0.; 2])).unwrap();
        assert!(clean.baseline.is_none());
        assert_eq!(clean.report.history.len(), n);
        assert_eq!(
            serde_json::to_value(clean.report.evidence).unwrap(),
            serde_json::to_value(log.report.evidence).unwrap()
        );
        let reopened = SequenceCheckpoint::reopen(&dir).unwrap();
        assert!(reopened.baseline.is_some());
        let mut writer = SequenceWriter::new(&dir);
        let loose = writer
            .submit(repeat(&reopened, [0.; 2], [0.4, 1.]))
            .unwrap();
        assert_eq!(
            loose.checks.last().unwrap().verdict,
            BaselineVerdict::Remount
        );
        assert!(loose.baseline.as_ref().unwrap().remount);
        let disk = SequenceCheckpoint::reopen(&dir).unwrap();
        assert!(disk.baseline.as_ref().unwrap().remount);
        assert!(
            SequenceWriter::new(&dir)
                .submit(repeat(&disk, [0.; 2], [0.; 2]))
                .is_err()
        );
        assert_eq!(disk.report.spent, log.report.spent + 24);
    }
}

#[test]
fn unstable_zero_load_mismatch_and_declared_remount_cannot_release_the_next_load() {
    let root = Temp::new();
    let dir = root.0.join("log");
    let mut log = prefix(&dir, 9);
    let mut writer = SequenceWriter::new(&dir);
    let u = log.report.history.last().unwrap().reading;
    for (after_um, force_n) in [([0.21, 0.], u.force_n), ([0.; 2], 0.76)] {
        let trial = check(
            &log,
            BaselineReading::SameMount {
                before_um: [0.; 2],
                after_um,
                loaded: SequenceReading { force_n, ..u },
            },
        );
        log = writer.submit(trial).unwrap();
        assert_eq!(
            log.checks.last().unwrap().verdict,
            BaselineVerdict::Inconclusive
        );
        assert!(log.baseline.is_some());
    }
    let invalid = repeat(&log, [f64::NAN, 0.], [0.; 2]);
    assert!(writer.submit(invalid).is_err());
    let stopped = writer
        .submit(check(&log, BaselineReading::ChangedMount))
        .unwrap();
    assert_eq!(stopped.report.remaining, 28);
    assert!(stopped.baseline.unwrap().remount);
    assert!(
        SequenceCheckpoint::reopen(&dir)
            .unwrap()
            .baseline
            .unwrap()
            .remount
    );
}

#[test]
fn reserve_protects_future_checks_and_new_stations_are_not_charged() {
    let root = Temp::new();
    let dir = root.0.join("log");
    let mut q = request();
    q.costs.limit = 132;
    let reading = q.replay_sequence(100, 1).unwrap().history[0].reading;
    let setup = ManualSetup {
        thickness_mm: q.specimens.each_ref().map(|s| s.thickness_mm),
        force_error_n: q.specimens[0].force_error_n,
    };
    let empty = SequenceCheckpoint::create(&dir, q, 100, Some(setup)).unwrap();
    SequenceCheckpoint::append(&dir, submit(&empty, Some(reading))).unwrap();
    let tight = SequenceCheckpoint::reopen(&dir).unwrap();
    let gate = tight.baseline.as_ref().unwrap();
    assert_eq!((gate.shortfall, gate.reserve), (8, 43));
    assert!(
        SequenceWriter::new(&dir)
            .submit(repeat(&tight, [0.; 2], [0.; 2]))
            .is_err()
    );
    assert_eq!(
        SequenceCheckpoint::reopen(&dir).unwrap().report.remaining,
        43
    );
    for n in [0, 3, 5, 8, 11] {
        assert!(prefix(&root.0.join(n.to_string()), n).baseline.is_none());
    }
}

#[test]
fn partial_writes_do_not_block_retry_and_missing_or_corrupt_records_are_not_skipped() {
    let temp = Temp::new();
    let dir = temp.0.join("sim");
    let first = start(&dir, false);
    let entry = submit(&first, None);
    fs::write(dir.join(".step-01.json.123-456.pending"), b"{").unwrap();
    let resume = SequenceCheckpoint::reopen(&dir).unwrap();
    assert_eq!(resume.report.spent, 0);
    let second = SequenceCheckpoint::append(&dir, entry).unwrap();
    let third = SequenceCheckpoint::append(&dir, submit(&second, None)).unwrap();
    assert_eq!(third.report.spent, 93);
    let path = dir.join("step-01.json");
    let bytes = fs::read(&path).unwrap();
    fs::remove_file(&path).unwrap();
    assert!(SequenceCheckpoint::reopen(&dir).is_err());
    fs::write(&path, &bytes).unwrap();
    let path = dir.join("step-02.json");
    let mut value = journal::read(&path).unwrap().0;
    value["data"]["action"]["cost"] = json!(0);
    fs::write(&path, serde_json::to_vec(&value).unwrap()).unwrap();
    assert!(SequenceCheckpoint::reopen(&dir).is_err());
    assert!(SequenceCheckpoint::append(&dir, submit(&third, None)).is_err());
}

#[test]
fn log_binds_origin_revision_and_measurement_before_billing() {
    let temp = Temp::new();
    let dir = temp.0.join("manual");
    let a = start(&dir, true);
    let sim_dir = temp.0.join("sim");
    let b = start(&sim_dir, false);
    let pair = request().replay_sequence(100, 1).unwrap().history[0].reading;
    for e in [
        submit(&a, None),
        submit(&b, Some(pair)),
        submit(
            &a,
            Some(SequenceReading {
                force_n: 3.,
                ..pair
            }),
        ),
    ] {
        assert!(SequenceCheckpoint::append(&dir, e).is_err());
    }
    assert!(SequenceCheckpoint::append(&sim_dir, submit(&b, Some(pair))).is_err());
    assert!(SequenceCheckpoint::create(&dir, request(), 100, None).is_err());
    assert_eq!(SequenceCheckpoint::reopen(&dir).unwrap().report.spent, 0);
    let pending = submit(&a, Some(pair));
    let wins = std::thread::scope(|scope| {
        let workers = [0, 1]
            .map(|_| scope.spawn(|| SequenceCheckpoint::append(&dir, pending.clone()).is_ok()));
        workers.map(|w| w.join().unwrap())
    });
    assert_ne!(wins[0], wins[1]);
    assert_eq!(SequenceCheckpoint::reopen(&dir).unwrap().report.spent, 89);
}
