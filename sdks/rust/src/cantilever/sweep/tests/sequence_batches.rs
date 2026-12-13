use super::*;
#[path = "sequence_supplement.rs"]
mod supplement;

// Independent Euler-Bernoulli forward model. Change both clamp terms from
// (4,8) to (6,10) um/N. Keep the original measured thickness and E.
fn synthetic(a: SequenceAction, modulus: f64) -> SequenceReading {
    synthetic_at(a, modulus, 100)
}

fn synthetic_at(a: SequenceAction, modulus: f64, nm: u32) -> SequenceReading {
    let t: f64 = if a.target_nm == 3701000 { 3.704 } else { 3.724 };
    let f = [0.7501, 2.3998, 3.0005][usize::from(a.level - 1)];
    let l = a.span_mm;
    let read = |x: f64| {
        let bend = 2. * x * x * (3. * l - x) / (25. * t.powi(3) * modulus);
        let u = f * (bend + 6. + 10. * l * x / 250_f64.powi(2));
        let scale = 1000. / f64::from(nm);
        (u * scale).round() / scale
    };
    SequenceReading {
        force_n: f,
        probe_um: read(l * f64::from(a.probe_pct) / 100.),
        tip_um: read(l),
    }
}

fn start_batch(log: &SequenceCheckpoint, modulus: f64) -> SequenceEvent {
    let restart = log
        .baseline
        .as_ref()
        .unwrap()
        .restart
        .as_ref()
        .unwrap()
        .first
        .unwrap();
    SequenceEvent::Remount(RemountSubmission {
        revision: log.revision.clone(),
        after_step: log.report.history.len(),
        restart,
        reading: synthetic(restart, modulus),
    })
}

fn stop(dir: &Path, n: usize) -> SequenceCheckpoint {
    let log = prefix(dir, n);
    let blocked = SequenceWriter::new(dir)
        .submit(repeat(&log, [0.; 2], [0.4, 1.]))
        .unwrap();
    assert!(blocked.baseline.unwrap().remount);
    SequenceCheckpoint::reopen(dir).unwrap()
}

#[test]
fn both_beams_keep_checked_stations_and_fit_two_distinct_fixtures() {
    for (n, i, modulus) in [(4, 0, 196.), (9, 1, 202.)] {
        let root = Temp::new();
        let dir = root.0.join("log");
        let old = stop(&dir, n);
        let plan = old.baseline.as_ref().unwrap().restart.as_ref().unwrap();
        assert_eq!(
            (plan.batch, plan.retained, plan.excluded, plan.shortfall),
            (2, 3, 1, 0)
        );
        let mut writer = SequenceWriter::new(&dir);
        let first = start_batch(&old, modulus);
        let mut log = writer.submit(first.clone()).unwrap();
        assert!(writer.submit(first).is_err());
        assert_eq!(log.report.spent, old.report.spent + 9);
        assert_eq!(log.report.evidence[i].checked_spans, 0);
        assert!(!log.report.evidence[i].passed);
        assert_eq!(
            serde_json::to_value(&log.report.history[..n]).unwrap(),
            serde_json::to_value(&old.report.history).unwrap()
        );
        assert_eq!(
            serde_json::to_value(log.report.evidence[1 - i]).unwrap(),
            serde_json::to_value(old.report.evidence[1 - i]).unwrap()
        );
        let control = request().replay_sequence(100, 11).unwrap();
        while let Some(a) = log.report.next {
            let u = if a.target_nm == old.report.next.unwrap().target_nm {
                synthetic(a, modulus)
            } else {
                control
                    .history
                    .iter()
                    .find(|h| h.action == a)
                    .unwrap()
                    .reading
            };
            let before = log.report.evidence[usize::from(a.target_nm != 3701000)].modulus_gpa;
            log = writer
                .submit(SequenceEvent::Measurement(submit(&log, Some(u))))
                .unwrap();
            if a.level == 3 {
                assert_eq!(
                    log.report.history.last().unwrap().evidence.modulus_gpa,
                    before
                );
            }
        }
        let r = &log.report;
        println!(
            "after #{n}: {:?}, spent={}, {:?}, {:?}",
            r.state, r.spent, r.evidence, r.batches
        );
        if i == 0 {
            assert_eq!(r.state, SequenceState::Complete);
        } else {
            assert_eq!(r.state, SequenceState::BudgetStop);
            assert!(!r.evidence[i].passed);
            assert_eq!(r.shortfall, 11);
        }
        assert_eq!(r.batches.len(), 2);
        assert_eq!((r.batches[0].included, r.batches[0].excluded), (3, 1));
        assert_eq!(r.batches[1].first_step, n + 1);
        let [lo, hi] = r.evidence[i].modulus_gpa.unwrap();
        assert!(lo <= modulus && modulus <= hi);
        for (b, [t, r]) in r.batches.iter().zip([[4., 8.], [6., 10.]]) {
            for (range, truth) in [(b.translation_um_per_n, t), (b.rotation_tip_um_per_n, r)] {
                let [min, max] = range.unwrap();
                assert!((min..=max).contains(&truth));
            }
        }
        assert_eq!(
            r.spent,
            old.report.spent + 10 + 4 * (r.history.len() - n) as u64 + if i == 0 { 10 } else { 0 }
        );
        let saved = SequenceCheckpoint::reopen(&dir).unwrap();
        assert_eq!(
            serde_json::to_value(saved).unwrap(),
            serde_json::to_value(&log).unwrap()
        );
    }
}

#[test]
fn restart_does_not_bypass_mismatch_or_new_continuity_check() {
    let root = Temp::new();
    let dir = root.0.join("log");
    let log = prefix(&dir, 9);
    let old = SequenceWriter::new(&dir)
        .submit(check(&log, BaselineReading::ChangedMount))
        .unwrap();
    let mut trial = start_batch(&old, 202.);
    if let SequenceEvent::Remount(e) = &mut trial {
        e.restart.cost = 0;
    }
    let mut writer = SequenceWriter::new(&dir);
    assert!(writer.submit(trial).is_err());
    let fresh = writer.submit(start_batch(&old, 202.)).unwrap();
    let saved = SequenceCheckpoint::reopen(&dir).unwrap();
    let gate = saved.baseline.as_ref().unwrap();
    assert!(!gate.remount && gate.restart.is_none());
    let mut resumed = SequenceWriter::new(&dir);
    let a = fresh.report.next.unwrap();
    assert!(
        resumed
            .submit(SequenceEvent::Measurement(submit(
                &fresh,
                Some(synthetic(a, 202.))
            )))
            .is_err()
    );
    let clean = resumed.submit(repeat(&saved, [0.; 2], [0.; 2])).unwrap();
    let second = resumed
        .submit(SequenceEvent::Measurement(submit(
            &clean,
            Some(synthetic(a, 202.)),
        )))
        .unwrap();
    let hold = second.report.next.unwrap();
    assert_eq!(hold.level, 3);
    let mut bad = synthetic(hold, 202.);
    bad.tip_um += 3.;
    let veto = resumed
        .submit(SequenceEvent::Measurement(submit(&second, Some(bad))))
        .unwrap();
    assert_eq!(veto.report.state, SequenceState::CheckHoldout);
    assert_eq!(
        veto.report.evidence[1].modulus_gpa,
        second.report.evidence[1].modulus_gpa
    );
}

#[test]
fn interrupt_after_first_new_reading_cannot_spend_the_holdout_reserve() {
    let root = Temp::new();
    let dir = root.0.join("log");
    let blocked = stop(&dir, 9);
    SequenceWriter::new(&dir)
        .submit(start_batch(&blocked, 202.))
        .unwrap();
    let saved = SequenceCheckpoint::reopen(&dir).unwrap();
    let gate = saved.baseline.as_ref().unwrap();
    assert_eq!((gate.shortfall, gate.reserve), (2, 21));
    let mut writer = SequenceWriter::new(&dir);
    assert!(writer.submit(repeat(&saved, [0.; 2], [0.; 2])).is_err());
    assert_eq!(
        SequenceCheckpoint::reopen(&dir).unwrap().revision,
        saved.revision
    );
}

#[test]
fn material_incompatible_with_old_batch_cannot_be_explained_by_a_new_clamp() {
    let root = Temp::new();
    let dir = root.0.join("log");
    let old = stop(&dir, 9);
    let mut writer = SequenceWriter::new(&dir);
    let mut log = writer.submit(start_batch(&old, 175.)).unwrap();
    while let Some(a) = log.report.next {
        log = writer
            .submit(SequenceEvent::Measurement(submit(
                &log,
                Some(synthetic(a, 175.)),
            )))
            .unwrap();
    }
    assert_eq!(log.report.state, SequenceState::CheckFit);
    assert!(!log.report.evidence[1].passed);
}

#[test]
fn repeated_interruptions_quarantine_empty_batches_and_stop_before_overspending() {
    let root = Temp::new();
    let dir = root.0.join("log");
    let mut saved = prefix(&dir, 9);
    for batch in 2..=5 {
        let mut writer = SequenceWriter::new(&dir);
        let blocked = writer
            .submit(check(&saved, BaselineReading::ChangedMount))
            .unwrap();
        let plan = blocked.baseline.as_ref().unwrap().restart.as_ref().unwrap();
        assert_eq!(
            (plan.batch, plan.retained, plan.excluded),
            (batch, 3, batch - 1)
        );
        if batch == 5 {
            assert!(plan.first.is_none());
            assert_eq!((plan.shortfall, blocked.report.remaining), (9, 17));
            let fake = SequenceEvent::Remount(RemountSubmission {
                revision: blocked.revision.clone(),
                after_step: blocked.report.history.len(),
                restart: blocked.report.history[9].action,
                reading: blocked.report.history[9].reading,
            });
            assert!(writer.submit(fake).is_err());
            assert_eq!(
                SequenceCheckpoint::reopen(&dir).unwrap().revision,
                blocked.revision
            );
            break;
        }
        writer.submit(start_batch(&blocked, 202.)).unwrap();
        saved = SequenceCheckpoint::reopen(&dir).unwrap();
        assert_eq!(saved.report.batches.len(), batch);
        for b in &saved.report.batches[1..batch - 1] {
            assert_eq!((b.included, b.excluded), (0, 1));
            assert!(b.translation_um_per_n.is_none() && b.rotation_tip_um_per_n.is_none());
        }
    }
}

#[test]
fn unverified_last_reading_cannot_bias_or_approve_a_new_batch() {
    let root = Temp::new();
    let mut fits = Vec::new();
    for (k, probe) in [5.7, 5.8].into_iter().enumerate() {
        let dir = root.0.join(k.to_string());
        let mut writer = SequenceWriter::new(&dir);
        let mut log = start(&dir, true);
        for (i, h) in request()
            .replay_sequence(100, 9)
            .unwrap()
            .history
            .iter()
            .enumerate()
        {
            let mut u = h.reading;
            if i == 8 {
                u.probe_um = probe;
            }
            log = writer
                .submit(SequenceEvent::Measurement(submit(&log, Some(u))))
                .unwrap();
        }
        assert_eq!(log.report.next.unwrap().level, if k == 0 { 3 } else { 2 });
        let mut writer = SequenceWriter::new(&dir);
        assert!(
            writer
                .submit(SequenceEvent::Remount(RemountSubmission {
                    revision: log.revision.clone(),
                    after_step: 9,
                    restart: log.report.history[5].action,
                    reading: log.report.history[5].reading,
                }))
                .is_err()
        );
        let closed = writer
            .submit(check(&log, BaselineReading::ChangedMount))
            .unwrap();
        let fresh = writer.submit(start_batch(&closed, 202.)).unwrap();
        fits.push(serde_json::to_value((&fresh.report.evidence, &fresh.report.batches)).unwrap());
    }
    assert_eq!(fits[0], fits[1]);
}
