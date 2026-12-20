use super::*;
use serde_json::{Value, json};
use std::cell::Cell;

#[path = "distinct_tests.rs"]
mod distinct_tests;

fn beam() -> Program {
    serde_json::from_str(include_str!(
        "../../fixtures/robust-cantilever.workflow.json"
    ))
    .unwrap()
}

fn bars() -> Program {
    serde_json::from_str(include_str!(
        "../../fixtures/robust-bar-chain.workflow.json"
    ))
    .unwrap()
}

fn plan(p: Program) -> SdkResult<Plan> {
    p.compile(&["solve.beam_1d", "solve.bar_1d"], 65536)
}

fn expr(v: Value) -> Expr {
    serde_json::from_value(v).unwrap()
}

fn close(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-11 * b.abs().max(1e-15), "{a} != {b}");
}

// Independent closed-form results. Consume the emitted native inputs, not the
// optimization expressions or evaluation code, even in the chained case.
fn solve(model: &Value) -> Value {
    let n = |x: &Value| x.as_f64().unwrap();
    if model.get("tip_force").is_some() {
        let u = n(&model["tip_force"]) * n(&model["length"])
            / (n(&model["area"]) * n(&model["youngs_modulus"]));
        return json!({"tip_displacement":u});
    }
    let span = &model["elements"][0];
    let tip = &model["nodes"][2];
    let f = -n(&tip["load_y"]);
    let l = n(&tip["x"]);
    let u = f * l.powi(3) / (3. * n(&span["youngs_modulus"]) * n(&span["moment_of_inertia"]));
    json!({"max_displacement":u,"max_stress":f*l/n(&span["section_modulus"]),
        "total_strain_energy":0.5*f*u,"max_moment":f*l})
}

fn reply(batch: &Batch) -> Value {
    let mut cases = batch.input_artifacts["input"]["cases"].clone();
    let rows = cases.as_array_mut().unwrap();
    for row in rows.iter_mut() {
        row["result_status"] = json!("joined");
        row["summary"] = solve(&row["model"]);
    }
    let n = rows.len();
    let mut reply = json!({
        "job":{"job_id":format!("job-{}",batch.graph.id),"status":"completed","progress":1.0,"has_result":true},
        "result":{"workflow_id":batch.graph.id,"completed_nodes":["input","mapped","output"],
            "failed_nodes":[],"skipped_nodes":[],"node_failures":[],
            "artifacts":{"input.cases":batch.input_artifacts["input"],"mapped.joined":{
                "missing_case_ids":[],"unmatched_result_ids":[],"rejected_results":[],
                "matching_mode":"case_id","join_complete":true,"case_count":n,
                "joined_summary_count":n,"missing_summary_count":0,"rejected_result_count":0,
                "unmatched_result_count":0,"joined_summary_field":"summary","cases":cases
            }}}
    });
    reply["result"]["artifacts"]["output.joined"] =
        reply["result"]["artifacts"]["mapped.joined"].clone();
    reply
}

fn study(p: Program) -> Report {
    plan(p)
        .unwrap()
        .run_with(|b| Ok(reply(b)), |_| Ok(()))
        .unwrap()
}

#[test]
fn independent_beam_matches_boundary_across_chunks() {
    let p = plan(beam()).unwrap();
    let preview = p.preview();
    assert_eq!(
        (
            preview.designs,
            preview.cases_per_design,
            preview.samples.len(),
            preview.solves,
            preview.workflow_jobs
        ),
        (12, 3, 17, 612, 20)
    );
    assert_eq!(
        preview.samples[2],
        BTreeMap::from([
            ("b_um".into(), -1.),
            ("h_um".into(), -1.),
            ("E_GPa".into(), -1.),
            ("force_N".into(), 1.)
        ])
    );
    let mut seen = 0;
    let r = p
        .run_with(
            |b| Ok(reply(b)),
            |row| {
                seen += 1;
                assert_eq!(row.jobs.len(), 1);
                let v = row.values;
                let (e, b, h, f) = (
                    v["E_GPa"] * 1000.,
                    v["b_um"] / 1000.,
                    v["h_um"] / 1000.,
                    v["force_N"],
                );
                close(
                    v["beam.max_displacement"] * 1000.,
                    4. * f * 200_f64.powi(3) / (e * b * h.powi(3)),
                );
                close(v["beam.max_stress"] / 1e6, 6. * f * 200. / (b * h.powi(2)));
                Ok(())
            },
        )
        .unwrap();
    assert_eq!(seen, 612);
    assert_eq!(r.receipts.last().unwrap().case_count, 4);
    assert_eq!(r.feasible, 9);
    assert_eq!(r.winners, vec![4]);
    let near = &r.designs[1];
    assert!(near.nominal.passed && !near.worst.passed);
    let chosen = &r.designs[3];
    let c = &chosen.worst.constraints["displacement"];
    assert_eq!(c.governing.point_id, "d4-c3-s2");
    close(c.governing.value, 0.999951919249164);
    close(chosen.nominal.objective.value, 34.6653);
    close(chosen.worst.objective.value, 34.906464);
    assert_ne!(c.governing.sample, chosen.worst.objective.sample);

    // A hard as-built thickness limit changes the winner without a solver change.
    let mut modified = beam();
    modified.constraints.push(
        serde_json::from_value(json!({"id":"size","value":"h_um",
        "limit":5000,"relation":"le","unit":"um"}))
        .unwrap(),
    );
    let alternative = plan(modified).unwrap();
    assert_ne!(preview.program_sha256, alternative.preview().program_sha256);
    assert_eq!(
        alternative
            .run_with(|b| Ok(reply(b)), |_| Ok(()))
            .unwrap()
            .winners,
        vec![5]
    );
}

#[test]
fn chaining_forwards_each_sample_and_maximizes_its_minimum() {
    let mut n = 0;
    let r = plan(bars())
        .unwrap()
        .run_with(
            |b| Ok(reply(b)),
            |row| {
                n += 1;
                assert_eq!(row.jobs.len(), 2);
                assert_eq!(row.jobs[0].stage, "cal");
                assert_eq!(row.jobs[1].stage, "sensor");
                let v = row.values;
                close(v["cal.tip_displacement"], v["force_N"] / 2e7);
                close(
                    v["sensor.tip_displacement"],
                    v["force_N"] / 4e5 / v["area_mm2"],
                );
                Ok(())
            },
        )
        .unwrap();
    assert_eq!(
        (
            n,
            r.preview.solves,
            r.receipts.len(),
            r.nominal_feasible,
            r.feasible
        ),
        (40, 80, 4, 3, 2)
    );
    assert_eq!(r.winners, vec![2]);
    close(r.designs[1].worst.objective.value, 900. * 2.5 / 105.);
    assert!(r.designs[0].worst.constraints["travel"].margin < 0.);
    assert!(r.designs[3].worst.constraints["minimum_signal"].margin < 0.);
}

#[test]
fn interior_samples_are_real_and_a_zero_vector_is_not_counted_twice() {
    let mut p = bars();
    p.variables[0].levels.truncate(1);
    p.cases.truncate(1);
    p.uncertainties.truncate(1);
    p.constraints.truncate(1);
    let c = &mut p.constraints[0];
    c.value = expr(json!({"op":"abs","args":[{"op":"sub","args":["area_mm2",82.5]}]}));
    c.limit = Expr::Constant(1.);
    c.relation = Relation::Ge;
    let r = study(p.clone());
    assert_eq!((r.feasible, r.preview.solves), (1, 6));
    p.uncertainties[0].interior = vec![0., 0.5];
    let r = study(p.clone());
    assert_eq!(
        (r.nominal_feasible, r.feasible, r.preview.solves),
        (1, 0, 8)
    );
    assert_eq!(r.outcome, "infeasible");
    assert!(r.winners.is_empty());
    assert_eq!(r.designs[0].worst.constraints["travel"].governing.sample, 2);
    p.uncertainties.clear();
    assert_eq!(study(p).preview.solves, 2);
}

#[test]
fn tied_scores_retain_all_winners_and_limits_follow_the_sample() {
    let mut p = bars();
    p.objective.value = Expr::Constant(1.);
    assert_eq!(study(p.clone()).winners, vec![2, 3]);
    p.constraints.truncate(1);
    let c = &mut p.constraints[0];
    c.value = Expr::Reference("area_mm2".into());
    c.limit = expr(json!({"op":"sub","args":[{"op":"mul","args":[2,"area_mm2"]},96]}));
    let r = study(p);
    let bound = &r.designs[1].worst.constraints["travel"];
    assert_eq!(
        (bound.margin, bound.governing.value, bound.limit),
        (-1., 95., 94.)
    );
    assert_eq!(r.winners, vec![3, 4]);
}

#[test]
fn incomplete_or_misidentified_evidence_never_produces_a_ranking() {
    let p = plan(bars()).unwrap();
    for (pointer, changed) in [
        (
            "/result/artifacts/output.joined/cases/0/summary/tip_displacement",
            json!(1),
        ),
        (
            "/result/artifacts/input.cases/cases/0/model/tip_force",
            json!(2),
        ),
        ("/job/status", json!("failed")),
        ("/job/progress", json!(0.9)),
        ("/job/job_id", json!("")),
        ("/result/completed_nodes", json!(["input", "mapped"])),
        ("/result/workflow_id", json!("wrong")),
        (
            "/result/artifacts/mapped.joined/matching_mode",
            json!("position"),
        ),
        (
            "/result/artifacts/mapped.joined/unmatched_result_count",
            json!(1),
        ),
        (
            "/result/artifacts/mapped.joined/cases/0/summary/tip_displacement",
            json!("0.1"),
        ),
        (
            "/result/artifacts/mapped.joined/cases/0/model/area",
            json!(0.00010000000001),
        ),
        (
            "/result/artifacts/mapped.joined/cases/0/metadata/stage",
            json!("sensor"),
        ),
        (
            "/result/artifacts/mapped.joined/cases/0/metadata/program",
            json!("older"),
        ),
        (
            "/result/artifacts/mapped.joined/cases/1/id",
            json!("d1-c1-s0"),
        ),
        (
            "/result/artifacts/mapped.joined/cases/1/result_status",
            json!("missing"),
        ),
        ("/result/artifacts/mapped.joined/cases", json!([])),
    ] {
        let calls = Cell::new(0);
        let err = p.run_with(
            |batch| {
                calls.set(calls.get() + 1);
                let mut result = reply(batch);
                *result.pointer_mut(pointer).unwrap() = changed.clone();
                if pointer.starts_with("/result/artifacts/mapped.joined") {
                    result["result"]["artifacts"]["output.joined"] =
                        result["result"]["artifacts"]["mapped.joined"].clone();
                }
                Ok(result)
            },
            |_| panic!("invalid input reached observations"),
        );
        assert!(err.is_err(), "{pointer}");
        assert_eq!(calls.get(), 1);
    }
    let duplicate = p.run_with(
        |b| {
            let mut r = reply(b);
            r["job"]["job_id"] = json!("same");
            Ok(r)
        },
        |_| panic!("second stage reused a job"),
    );
    assert!(duplicate.is_err());
    let mut seen = 0;
    let result = p.run_with(
        |b| Ok(reply(b)),
        |_| {
            seen += 1;
            if seen == 39 {
                return Err(invalid("trace write failed"));
            }
            Ok(())
        },
    );
    assert!(result.is_err());
    assert_eq!(seen, 39);
}

#[test]
fn input_identity_is_numeric_but_never_lossy() {
    use super::graph::same_input;
    for (x, y, want) in [
        (json!([-3.0]), json!([-3]), true),
        (json!(1.1), json!(1), false),
        (
            json!(9007199254740992.0),
            json!(9007199254740993_u64),
            false,
        ),
        (json!(u64::MAX), json!(u64::MAX as f64), false),
        (json!({"x":0.0}), json!({"y":0.0}), false),
    ] {
        assert_eq!(same_input(&x, &y), want);
        assert_eq!(same_input(&y, &x), want);
    }
}

#[test]
fn preflight_rejects_bad_ranges_symbols_or_unapproved_work() {
    assert!(beam().compile(&["solve.bar_1d"], 612).is_err());
    assert!(beam().compile(&["solve.beam_1d"], 611).is_err());
    assert!(bars().compile(&["solve.bar_1d"], 79).is_err());
    let mut extra = serde_json::to_value(beam()).unwrap();
    extra["endpoint"] = json!("invalid");
    assert!(serde_json::from_value::<Program>(extra).is_err());
    let bad: [fn(&mut Program); 18] = [
        |p| p.schema_version = "v0".into(),
        |p| p.variables[0].levels[1].id = "A".into(),
        |p| {
            p.variables[0].levels[1].values.remove("density");
        },
        |p| p.uncertainties[0].variable = "force_N".into(),
        |p| p.uncertainties[1].radius = Expr::Constant(-1.),
        |p| p.uncertainties[1].interior = vec![-0.2, -0.3],
        |p| p.uncertainties[0].interior = vec![1.],
        |p| p.derived[0].id = "E_GPa".into(),
        |p| p.derived[0].value = Expr::Reference("E".into()),
        |p| p.stages[0].fields.clear(),
        |p| p.stages[0].model = json!({"n":{"$expr":"beam.max_stress"}}),
        |p| p.stages[0].model = json!({"n":{"$expr":2,"extra":3}}),
        |p| p.constraints[1].id = "displacement".into(),
        |p| p.objective.value = expr(json!({"op":"abs","args":[1,2]})),
        |p| p.objective.value = expr(json!({"op":"div","args":["beam.max_stress",0]})),
        |p| p.max_parallel_solves = 9,
        |p| p.constraints[0].limit = Expr::Reference("beam.unknown".into()),
        |p| p.stages[0].model = json!({"n":{"$expr":{"op":"sqrt","args":[-1]}}}),
    ];
    for (i, edit) in bad.into_iter().enumerate() {
        let mut p = beam();
        edit(&mut p);
        assert!(plan(p).is_err(), "check {i}");
    }
    let mut p = beam();
    p.variables[2].levels[1].values.insert("h_um".into(), 1e25);
    assert!(plan(p).is_err()); // 25 um perturbation would round away
    let mut p = bars();
    p.stages[1].model["tip_force"] = json!({"$expr":{"op":"div","args":[
        "cal.tip_displacement",{"op":"sub","args":[145,"area_mm2"]}]}});
    assert!(plan(p).is_err()); // zero denominator in a late candidate
}

#[test]
fn adjacent_floats_are_flagged_but_do_not_silently_relax_limits() {
    let mut p = bars();
    p.constraints.truncate(1);
    p.constraints[0].value = Expr::Constant(60_f64.next_up());
    let r = study(p.clone());
    assert_eq!(r.feasible, 0);
    assert!(r.designs[0].worst.constraints["travel"].at_numeric_boundary());
    p.constraints[0].value = Expr::Constant(60.);
    let r = study(p.clone());
    assert_eq!(r.feasible, 4);
    assert!(r.designs[0].worst.constraints["travel"].at_numeric_boundary());
    p.constraints[0].value = Expr::Constant(60_f64.next_down().next_down());
    assert!(!study(p).designs[0].worst.constraints["travel"].at_numeric_boundary());
}

#[test]
fn duplicate_parameters_and_model_fields_cannot_be_silently_overwritten() {
    let src = serde_json::to_string(&beam()).unwrap();
    for (key, replacement) in [
        (r#""E_GPa":69.0"#, r#""E_GPa":68,"E_GPa":69.0"#),
        (r#""load_y":0"#, r#""load_y":99,"load_y":0"#),
        (r#""$expr":"I""#, r#""$expr":"Z","$expr":"I""#),
    ] {
        let json = src.replacen(key, replacement, 1);
        assert_ne!(json, src);
        assert!(serde_json::from_str::<Program>(&json).is_err());
    }
}

#[test]
fn offline_rescore_equals_fresh_run_but_cannot_reuse_a_different_model() {
    let original = plan(bars()).unwrap();
    let mut rules = bars();
    rules.objective.direction = Direction::Minimize;
    rules.constraints[0].limit = Expr::Constant(55.);
    let fresh = study(rules.clone());
    let new = plan(rules).unwrap();
    let mut calls = 0;
    let (source, review) = original
        .rescore_with(
            &new,
            |batch| {
                calls += 1;
                assert!(batch.graph.id.contains(&original.info.program_sha256[..32]));
                Ok(reply(batch))
            },
            |_| Ok(()),
        )
        .unwrap();
    assert_eq!(calls, 4);
    assert_eq!(source.winners, [2]);
    assert_eq!(review.ranking.winners, [3]);
    assert_eq!(review.source_report_sha256, digest(&study(bars())).unwrap());
    assert_eq!(review.revised_program_sha256, fresh.preview.program_sha256);
    assert_eq!(
        digest(&review.ranking.designs).unwrap(),
        digest(&fresh.designs).unwrap()
    );
    let changes: [fn(&mut Program); 4] = [
        |p| {
            p.cases[0].values.insert("force_N".into(), 999.);
        },
        |p| p.variables[0].levels.swap(0, 1),
        |p| p.uncertainties[0].radius = Expr::Constant(6.),
        |p| p.stages[1].model["elements"] = json!(3),
    ];
    for change in changes {
        let mut p = bars();
        change(&mut p);
        let other = plan(p).unwrap();
        assert!(
            original
                .rescore_with(&other, |_| panic!("changed inputs"), |_| unreachable!())
                .is_err()
        );
    }
}

// Digests from the published v1 example. Verify under default serde_json and
// when a downstream dependency enables preserve_order.
#[test]
fn record_keys_are_stable_across_json_map_backends() {
    let study = plan(beam()).unwrap();
    assert_eq!(
        study.preview().program_sha256,
        "d83957e5323f463f3454cbc6ea45ddfc71bf674ab15fa562f8dd75e205af57d1"
    );
    let points = (0..32)
        .map(|i| study.point(i))
        .collect::<SdkResult<Vec<_>>>()
        .unwrap();
    assert_eq!(
        study.batch(0, 0, &points).unwrap().sha256().unwrap(),
        "d1177d0d5c8b1c287177e966cace7e7231ba6587fa5bf28dcd82b9cb50782472"
    );
}

// A durable comparison against a closed-form oracle, with no network access.
#[test]
fn full_reference_grid_reproduces_the_robust_and_nominal_frontiers() {
    let program: Program = serde_json::from_str(include_str!(
        "../../fixtures/robust-cantilever-500.workflow.json"
    ))
    .unwrap();
    let original = plan(program.clone()).unwrap();
    assert_eq!(
        (
            original.info.designs,
            original.info.solves,
            original.info.workflow_jobs
        ),
        (500, 25500, 797)
    );
    let mut strict = program;
    strict.constraints[0].limit = Expr::Constant(0.99);
    let (r, review) = original
        .rescore_with(&plan(strict).unwrap(), |b| Ok(reply(b)), |_| Ok(()))
        .unwrap();
    assert_eq!((r.nominal_feasible, r.feasible), (338, 218));
    assert_eq!(r.winners, [144]);
    let best = &r.designs[143];
    assert_eq!(best.selection["grade"], "A");
    assert_eq!(best.selection["section"], "12839x5000");
    close(best.worst.objective.value, 34.906464);
    assert_eq!(review.ranking.feasible, 206);
    assert_eq!(review.ranking.winners, [163]);
    close(review.ranking.designs[162].worst.objective.value, 35.336304);
}
