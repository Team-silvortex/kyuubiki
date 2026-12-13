use super::*;
use kyuubiki_headless_sdk::cantilever::{Parameters, run_with_parameters, verified_run};

pub(super) fn check(addr: SocketAddr, agent: &str, parent: &Path, loaded: &Summary) {
    let c = sweep::Capability::from_um(1., 10., 1.).unwrap();
    let optimum = loaded.optimize_manufacturing(c).unwrap();
    let base = optimum.input.observation(sweep::Material::B, 1.).unwrap();
    let solve = |name: &str, thickness_mm, youngs_gpa, factor| {
        let params = Parameters {
            span_mm: 250.,
            width_mm: 25.,
            thickness_mm,
            youngs_gpa,
            loads_n: [0.75, 1.5, 3.].map(|n| n * factor),
        };
        let dir = parent.join(format!("observe-{name}"));
        run_with_parameters(addr, agent, &dir, params, || false, |_| {}).unwrap();
        let verified = verified_run(&dir).unwrap();
        params.loads_n.map(|force| {
            let cases = verified.at_load(force, [None, None]).unwrap().unwrap();
            [0, 1].map(|i| cases.samples[i].tip_m.abs() * 1e9)
        })
    };
    let nominal = solve("nominal", [3.701, 3.728], [200.; 2], 1.);
    check_calibration(addr, agent, parent, base);
    let mut reports = vec![];
    for (name, load_pct, youngs_pct) in [
        ("saved", 10., 5.),
        ("medium", 0.1, 0.1),
        ("tight", 0.05, 0.05),
    ] {
        let request = sweep::ObservationRequest {
            load_pct,
            youngs_pct,
            ..base
        };
        let input = serde_json::from_value(serde_json::json!(request)).unwrap();
        let report = study_observation(input).unwrap();
        assert_eq!(report.pair_nm, Some([3_701_000, 3_728_000]));
        assert_eq!(report.readings.len(), 3);
        let e = [
            200. * (1. + youngs_pct / 100.),
            200. * (1. - youngs_pct / 100.),
        ];
        let low = solve(
            &format!("{name}-low"),
            [3.711, 3.718],
            e,
            1. - load_pct / 100.,
        );
        let high = solve(
            &format!("{name}-high"),
            [3.711, 3.718],
            e,
            1. + load_pct / 100.,
        );
        for (j, row) in report.readings.iter().enumerate() {
            let gap = low[j][0] - high[j][1] - 2000.;
            let delta = gap - row.reading_gap_nm as f64;
            assert!((-0.001..=2.001).contains(&delta), "{name} {j}: {delta} nm");
            assert!((nominal[j][0] - nominal[j][1] - row.nominal_gap_um * 1000.).abs() < 0.001);
            assert_eq!(row.lightest_nm.is_some(), gap > 0.);
        }
        if name == "tight" {
            assert_eq!(report.readings[2].lightest_nm, Some([3_701_000, 3_727_000]));
            // Thick specimen at each adjacent command minus the 10 um process bound.
            let edge = solve("adjacent", [3.716, 3.717], [e[1]; 2], 1. + load_pct / 100.);
            assert!(low[2][0] - edge[2][0] <= 2000.);
            assert!(low[2][0] - edge[2][1] > 2000.);
            let bound = report.readings[2].lightest_gap_nm.unwrap() as f64;
            assert!((-0.001..=2.001).contains(&(low[2][0] - edge[2][1] - 2000. - bound)));
        }
        reports.push(report);
    }
    std::fs::write(
        parent.join("observation.json"),
        serde_json::to_vec(&reports).unwrap(),
    )
    .unwrap();
}

fn check_calibration(
    addr: SocketAddr,
    agent: &str,
    parent: &Path,
    observation: sweep::ObservationRequest,
) {
    let params = Parameters {
        span_mm: 250.,
        width_mm: 25.,
        thickness_mm: [3.704, 3.724],
        youngs_gpa: [196., 202.],
        loads_n: [0.7501, 1.4998, 3.0005],
    };
    let dir = parent.join("calibration-synthetic");
    run_with_parameters(addr, agent, &dir, params, || false, |_| {}).unwrap();
    let study = verified_run(&dir).unwrap();
    let mut reports = vec![];
    for (i, target_nm) in [3_701_000, 3_728_000].into_iter().enumerate() {
        let tips_um = params.loads_n.map(|f| {
            let cases = study.at_load(f, [None, None]).unwrap().unwrap();
            (cases.samples[i].tip_m.abs() * 1e7).round() / 10.
        });
        let sample = sweep::TipReadings {
            source: sweep::ReadingSource::Simulation,
            target_nm,
            thickness_mm: params.thickness_mm[i],
            force_error_n: 0.0001,
            loads_n: params.loads_n,
            tips_um,
        };
        let input = sweep::CalibrationRequest {
            observation,
            sample,
        };
        let result =
            study_calibration(serde_json::from_value(serde_json::json!(input)).unwrap()).unwrap();
        let fit = result.fit.as_ref().unwrap();
        let known = params.youngs_gpa[i];
        assert!(fit.consistent && (fit.effective_gpa - known).abs() < 0.05);
        assert!(fit.bounds_gpa[0] <= known && fit.bounds_gpa[1] >= known);
        assert!((result.original_um[2] - tips_um[2]).abs() > 5.);
        let mut changed = input;
        changed.sample.tips_um[2] = (tips_um[2] * 10. + 80.).round() / 10.;
        let mismatch = study_calibration(changed).unwrap();
        let other = mismatch.fit.as_ref().unwrap();
        assert!(!other.consistent);
        assert_eq!(fit.effective_gpa, other.effective_gpa);
        assert_eq!(fit.holdout_um, other.holdout_um);
        reports.extend([result, mismatch]);
    }
    std::fs::write(
        parent.join("calibration.json"),
        serde_json::to_vec(&reports).unwrap(),
    )
    .unwrap();
    check_repeats(
        addr,
        agent,
        parent,
        params,
        [reports[0].input, reports[2].input],
    );
    check_joint(addr, agent, parent, params, observation);
}

// Use the Agent's actual two-node readings. Fixture motion is a controlled
// addition to those readings, not a claim that the beam models clamp contact.
fn check_joint(
    addr: SocketAddr,
    agent: &str,
    parent: &Path,
    params: Parameters,
    observation: sweep::ObservationRequest,
) {
    let mut reports = Vec::new();
    for (group, youngs_gpa) in [[200.; 2], params.youngs_gpa].into_iter().enumerate() {
        let runs = [150., 200., 250.].map(|span_mm| {
            let dir = parent.join(format!("joint-{group}-{span_mm}"));
            let input = Parameters {
                span_mm,
                youngs_gpa,
                ..params
            };
            run_with_parameters(addr, agent, &dir, input, || false, |_| {}).unwrap();
            verified_run(&dir).unwrap()
        });
        for (shift, rotation) in [(0., 0.), (4., 8.)] {
            for (i, target_nm) in [3_701_000, 3_728_000].into_iter().enumerate() {
                let spans = runs
                    .iter()
                    .map(|run| {
                        let x = run.parameters.span_mm / params.span_mm;
                        let readings = |field: &str, position: f64| {
                            params.loads_n.map(|force| {
                                let id = run.at_load(force, [None, None]).unwrap().unwrap().samples
                                    [i]
                                    .job_id
                                    .clone();
                                let row = run.rows.iter().find(|r| r["job_id"] == id).unwrap();
                                let beam = -row["check"][field].as_f64().unwrap() * 1e6;
                                let mount = force * (shift + rotation * x * x * position);
                                ((beam + mount) * 10.).round() / 10.
                            })
                        };
                        sweep::SpanReadings {
                            span_mm: run.parameters.span_mm,
                            loads_n: params.loads_n,
                            probe_pct: 50,
                            probe_um: readings("mid_uy_m", 0.5),
                            tips_um: readings("tip_uy_m", 1.),
                        }
                    })
                    .collect();
                let input = sweep::JointRequest {
                    observation,
                    source: sweep::ReadingSource::Simulation,
                    target_nm,
                    thickness_mm: params.thickness_mm[i],
                    force_error_n: 0.0001,
                    second_n: None,
                    spans,
                };
                let report =
                    joint::study_joint(serde_json::from_value(serde_json::json!(input)).unwrap())
                        .unwrap();
                let fit = report.fit.as_ref().unwrap();
                for ([lo, hi], known) in [
                    (fit.modulus_gpa.unwrap(), youngs_gpa[i]),
                    (fit.translation_um_per_n, shift),
                    (fit.rotation_tip_um_per_n, rotation),
                ] {
                    assert!(lo <= known && known <= hi);
                }
                assert!(report.checks.iter().all(|c| c.consistent));
                let archive = parent.join(input.save_new(parent).unwrap());
                let opened = sweep::JointRequest::reopen(&archive, observation).unwrap();
                assert_eq!(serde_json::json!(report), serde_json::json!(opened));
                reports.push(report);
            }
        }
    }
    let mut bad = reports[6].input.clone();
    check_design(addr, parent, params, &reports[6..8]);
    bad.spans[0].probe_um[2] += 8.;
    let mismatch = joint::study_joint(bad).unwrap();
    assert_eq!(mismatch.finding, sweep::JointFinding::HoldoutMismatch);
    assert_eq!(
        serde_json::json!(mismatch.fit),
        serde_json::json!(reports[6].fit)
    );
    reports.push(mismatch);
    for i in [6, 7] {
        assert_eq!(reports[i].finding, sweep::JointFinding::FixtureRequired);
        // Simulated sensitivity only: never treat the saved 1 µm archive as a
        // measurement acquired with a more precise instrument.
        let mut precise = reports[i].input.clone();
        precise.observation.sensor_nm = 100;
        let tighter = joint::study_joint(precise).unwrap();
        assert_eq!(tighter.finding, sweep::JointFinding::BothRequired);
        reports.push(tighter);
    }
    std::fs::write(
        parent.join("joint.json"),
        serde_json::to_vec(&reports).unwrap(),
    )
    .unwrap();
}

// Keep the detector blind to the known material and imposed root motion.
// Move the interior node in the actual RPC model; never rescale the old uy.
fn check_design(addr: SocketAddr, parent: &Path, params: Parameters, base: &[sweep::JointReport]) {
    use kyuubiki_headless_sdk::SolverRpcClient;
    use serde_json::{Value, json};
    assert!(addr.ip().is_loopback());
    let rpc = SolverRpcClient::new(addr.ip().to_string(), addr.port());
    let plan = sweep::ExperimentRequest {
        observation: base[0].input.observation,
        force_error_n: base[0].input.force_error_n,
    }
    .estimate()
    .unwrap();
    let best = plan.recommended.unwrap();
    let original = plan.baseline.unwrap();
    let mut comparisons = Vec::new();
    let mut archives = Vec::new();
    let mut setup = Vec::new();
    for (k, layout) in [
        sweep::ExperimentLayout {
            loads_n: best.loads_n,
            ..original
        },
        sweep::ExperimentLayout {
            loads_n: original.loads_n,
            ..best
        },
        best,
    ]
    .into_iter()
    .enumerate()
    {
        for (i, name) in ["A", "B"].into_iter().enumerate() {
            let path = parent.join(format!("joint-1-250/{name}-F1-input.json"));
            let template: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            let mut input = base[i].input.clone();
            input.second_n = Some(layout.loads_n[1]);
            for (h, span) in input.spans.iter_mut().enumerate() {
                span.span_mm = layout.spans_mm[h];
                span.probe_pct = layout.probe_pct[h];
                let x = span.span_mm / params.span_mm;
                let r = span.probe_pct as f64 / 100.;
                for j in 0..3 {
                    let f = layout.loads_n[j] + (params.loads_n[j] - original.loads_n[j]);
                    span.loads_n[j] = f;
                    let mut model = template.clone();
                    let l = span.span_mm / 1000.;
                    model["nodes"][1]["x"] = json!(l * r);
                    model["nodes"][2]["x"] = json!(l);
                    model["nodes"][2]["load_y"] = json!(-f);
                    model["job_id"] = json!(format!(
                        "{}-design-{k}-{h}-{j}",
                        template["job_id"].as_str().unwrap()
                    ));
                    let result = rpc.solve_study("beam_1d", model.clone()).unwrap().result;
                    model.as_object_mut().unwrap().remove("job_id");
                    assert_eq!(result["input"], model);
                    let read = |id: &str, q: f64| {
                        let node = result["nodes"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .find(|v| v["id"] == id)
                            .unwrap();
                        let beam = -node["uy"].as_f64().unwrap() * 1e6;
                        let expected = 2.
                            * f
                            * (span.span_mm / params.thickness_mm[i]).powi(3)
                            * q
                            * q
                            * (3. - q)
                            / (params.width_mm * params.youngs_gpa[i]);
                        assert!((beam - expected).abs() < 1e-6);
                        let fixture = f * (4. + 8. * q * x * x);
                        ((beam + fixture) * 10.).round() / 10.
                    };
                    span.probe_um[j] = read("mid", r);
                    span.tips_um[j] = read("tip", 1.);
                }
            }
            let report = joint::study_joint(input.clone()).unwrap();
            let fit = report.fit.as_ref().unwrap();
            for ([lo, hi], truth) in [
                (fit.modulus_gpa.unwrap(), params.youngs_gpa[i]),
                (fit.translation_um_per_n, 4.),
                (fit.rotation_tip_um_per_n, 8.),
            ] {
                assert!(lo <= truth && truth <= hi);
            }
            assert!(report.checks.iter().all(|s| s.consistent));
            if k == 2 {
                let archive = input.save_new(parent).unwrap();
                let reopened =
                    sweep::JointRequest::reopen(&parent.join(&archive), input.observation).unwrap();
                assert_eq!(json!(report), json!(reopened));
                archives.push(archive);
                input.observation.sensor_nm = 400;
                let preview = joint::study_joint(input.clone()).unwrap();
                let assessment = tauri::async_runtime::block_on(joint::study_joint_setup(
                    input,
                    sweep::SetupBudget {
                        probe_mm: 0.1,
                        span_mm: 0.1,
                        remount_pct: 5.,
                    },
                ))
                .unwrap();
                assert_eq!(preview.finding, sweep::JointFinding::BothRequired);
                assert_eq!(assessment.baseline.finding, preview.finding);
                assert_eq!(
                    assessment.combined.finding,
                    sweep::JointFinding::FixtureRequired
                );
                let [low, high] = assessment.combined.modulus_gpa.unwrap();
                assert!(low <= 200. && high >= 200.);
                setup.push(json!({"preview":preview,"assessment":assessment}));
            }
            comparisons.push(report);
        }
    }
    let precision =
        tauri::async_runtime::block_on(joint::plan_study_precision(sweep::PrecisionRequest {
            specimens: [comparisons[4].input.clone(), comparisons[5].input.clone()],
            budget: sweep::SetupBudget {
                probe_mm: 0.1,
                span_mm: 0.1,
                remount_pct: 5.,
            },
            start_sensor_nm: 400,
            min_margin_gpa: 0.2,
            weights: [1.; 4],
        }))
        .unwrap();
    assert_eq!(
        (
            precision.examined,
            precision.passed,
            precision.frontier.len()
        ),
        (384, 99, 21)
    );
    assert!(precision.frontier[0].margin_gpa > 0.349);
    let request = sweep::ResourceRequest {
        specimens: precision.input.specimens.clone(),
        setup: precision.frontier[0].budget,
        min_margin_gpa: precision.input.min_margin_gpa,
        costs: serde_json::from_str(include_str!(
            "../../../../../../sdks/rust/examples/cantilever_lab/resource-costs.json"
        ))
        .unwrap(),
    };
    let solve = |input| tauri::async_runtime::block_on(joint::plan_study_resources(input)).unwrap();
    let resources = solve(request.clone());
    assert_eq!(
        (
            resources.examined,
            resources.qualified,
            resources.affordable
        ),
        (180, 6, 5)
    );
    assert_eq!(resources.plans[0].cost, 132);
    let replay = |q, steps| {
        tauri::async_runtime::block_on(joint::plan_study_sequence(q, 100, steps)).unwrap()
    };
    let sequence: Vec<_> = (0..=11).map(|i| replay(request.clone(), i)).collect();
    assert_eq!(sequence[4].next.unwrap().level, 3);
    assert_eq!(sequence[9].next.unwrap().level, 2);
    assert_eq!(sequence[11].state, sweep::SequenceState::Complete);
    assert_eq!(sequence[11].spent, 144);
    let mut low = request.clone();
    low.costs.limit = 131;
    let blocked = replay(low.clone(), 0);
    assert_eq!(blocked.state, sweep::SequenceState::BudgetStop);
    std::fs::write(
        parent.join("sequence.json"),
        serde_json::to_vec(&json!({"steps":sequence,"blocked":blocked})).unwrap(),
    )
    .unwrap();
    let over = solve(low);
    assert_eq!(over.outcome, sweep::ResourceOutcome::OverBudget);
    let none = solve(sweep::ResourceRequest {
        min_margin_gpa: 5.,
        ..request
    });
    assert_eq!(none.outcome, sweep::ResourceOutcome::NoMatch);
    std::fs::write(
        parent.join("resources.json"),
        serde_json::to_vec(&json!({"resources":resources,"over":over,"none":none})).unwrap(),
    )
    .unwrap();
    std::fs::write(
        parent.join("joint-design.json"),
        serde_json::to_vec(
            &json!({"plan":plan,"comparisons":comparisons,"archives":archives,"setup":setup,"precision":precision}),
        )
        .unwrap(),
    )
    .unwrap();
}

fn check_repeats(
    addr: SocketAddr,
    agent: &str,
    parent: &Path,
    params: Parameters,
    base: [sweep::CalibrationRequest; 2],
) {
    let mut trials = vec![base];
    // Perturb only effective stiffness, retaining the original dimensions.
    for shift in [-0.2, 0.2] {
        let dir = parent.join(format!("remount-{}", trials.len() + 1));
        let perturbed = Parameters {
            youngs_gpa: params.youngs_gpa.map(|e| e + shift),
            ..params
        };
        run_with_parameters(addr, agent, &dir, perturbed, || false, |_| {}).unwrap();
        let study = verified_run(&dir).unwrap();
        let mut trial = base;
        for (i, input) in trial.iter_mut().enumerate() {
            input.sample.tips_um = params.loads_n.map(|f| {
                let cases = study.at_load(f, [None, None]).unwrap().unwrap();
                (cases.samples[i].tip_m.abs() * 1e7).round() / 10.
            });
        }
        trials.push(trial);
    }
    let mut requests = sweep::RepeatRequest {
        observation: base[0].observation,
        mounts: Vec::new(),
    };
    let mut reports = Vec::new();
    let mut singles = Vec::new();
    for i in 0..2 {
        for (k, trial) in trials.iter().enumerate() {
            singles.push(study_calibration(trial[i]).unwrap());
            requests.mounts.push(sweep::Mount {
                id: k as u32 + 1,
                sample: trial[i].sample,
            });
            let input = serde_json::from_value(serde_json::json!(requests)).unwrap();
            reports.push(study_repeats(input).unwrap());
        }
    }
    let joint = reports[5].shared_bias.unwrap();
    assert!(joint.zero_um.is_none() && joint.fixture_um_per_n.is_none());
    assert!(joint.span_delta_mm.is_none() && joint.modulus_gpa.is_none());
    for (i, specimen) in reports[5].specimens.iter().enumerate() {
        let ranges = specimen.bias.as_ref().unwrap().ranges.unwrap();
        assert!(ranges.zero_um.is_none());
        assert_eq!(ranges.fixture_um_per_n.is_some(), i == 0);
        let [start, end] = ranges.span_delta_mm.unwrap();
        assert!(if i == 0 { start > 1.5 } else { end < -0.7 });
        let [lo, hi] = specimen.common_gpa.unwrap();
        assert!(lo < params.youngs_gpa[i] && hi > params.youngs_gpa[i]);
        assert!(
            specimen
                .rows
                .iter()
                .all(|r| r.holdout_ok == Some(true) && !r.cross.as_ref().unwrap().consistent)
        );
    }
    let archive = parent.join(requests.save_new(parent).unwrap());
    let reopened = sweep::RepeatRequest::reopen(&archive, base[0].observation).unwrap();
    assert_eq!(serde_json::json!(reopened), serde_json::json!(reports[5]));
    let mut other_settings = base[0].observation;
    other_settings.sensor_nm += 1;
    assert!(sweep::RepeatRequest::reopen(&archive, other_settings).is_err());
    let mut changed = base[0];
    changed.sample.tips_um[2] = (changed.sample.tips_um[2] * 10. + 80.).round() / 10.;
    requests.mounts[0].sample = changed.sample;
    singles.push(study_calibration(changed).unwrap());
    let bad = study_repeats(requests).unwrap();
    assert!(bad.specimens[0].rows[0].review);
    assert!(bad.specimens[0].common_gpa.is_none());
    assert!(bad.specimens[1].rows.iter().all(|r| r.cross.is_none()));
    reports.push(bad);
    std::fs::write(
        parent.join("repeats.json"),
        serde_json::to_vec(&serde_json::json!({"singles":singles,"reports":reports})).unwrap(),
    )
    .unwrap();
}
