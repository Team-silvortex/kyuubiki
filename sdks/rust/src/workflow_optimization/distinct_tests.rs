use super::*;

fn observed(model: &Value) -> Value {
    let mut result = solve(model);
    result["input"] = model.clone();
    result
}

#[test]
fn distinct_runs_reuse_exact_inputs_but_keep_every_case_and_dependency() {
    let p = plan(bars()).unwrap();
    let mut expected = vec![];
    let r = p
        .run_with(
            |b| Ok(reply(b)),
            |row| {
                expected.push(json!([row.design, row.values, row.evaluation]));
                Ok(())
            },
        )
        .unwrap();
    assert_eq!(expected.len(), 40);
    let run = |window| {
        let mut reps = vec![];
        let mut i = 0;
        let report = p
            .run_distinct_with(
                &["solve.bar_1d"],
                window,
                |wave| {
                    assert!(wave.len() <= window);
                    let mut out = vec![];
                    for batch in wave {
                        assert!(batch.graph.id.starts_with("distinct-"));
                        let response = reply(batch);
                        reps.push(
                            response["result"]["artifacts"]["mapped.joined"]["cases"].clone(),
                        );
                        out.push(response);
                    }
                    Ok(out)
                },
                |row| {
                    assert_eq!(json!([row.design, row.values, row.evaluation]), expected[i]);
                    assert_eq!(row.sources.len(), 2);
                    i += 1;
                    Ok(())
                },
            )
            .unwrap();
        assert_eq!(i, 40);
        assert_eq!(report.preview.solves, 80);
        assert_eq!(report.submitted_solves, 46);
        assert_eq!(report.stages[0].submitted, 6);
        assert_eq!(report.stages[1].submitted, 40);
        assert_eq!(reps.len(), 3);
        assert_eq!(json!(report.ranking.designs), json!(r.designs));
        json!(report)
    };
    assert_eq!(run(1), run(4));
    let mut origins = vec![];
    let mut point = 0;
    p.run_distinct_with(
        &["solve.bar_1d"],
        4,
        |wave| Ok(wave.iter().map(reply).collect()),
        |row| {
            let design = point / 10 + 1;
            let case = (point / 5) % 2 + 1;
            let sample = point % 5;
            let probe = p.probe_with(design, case, sample, |_, model| Ok(observed(model)))?;
            assert_eq!(
                json!([probe.design, probe.values, probe.evaluation]),
                expected[point]
            );
            assert_eq!(row.sources[0].receipt, 0);
            assert_eq!(row.sources[1].receipt, 1 + point / 32);
            assert_eq!(row.sources[1].case_id, row.evaluation.objective.point_id);
            origins.push(row.sources[0].case_id.clone());
            point += 1;
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(origins[0], origins[10]);
    assert_eq!(origins[1], origins[3]);
    assert_ne!(origins[1], origins[2]);
}

#[test]
fn identical_inputs_are_not_identical_constraints_or_objectives() {
    let mut spec = bars();
    spec.stages[1].model["area"] = json!(0.0001);
    spec.constraints[0].limit = expr(json!("area_mm2"));
    spec.objective.value = expr(json!("area_mm2"));
    let p = plan(spec.clone()).unwrap();
    let expected = study(spec);
    let actual = p
        .run_distinct_with(
            &["solve.bar_1d"],
            3,
            |wave| Ok(wave.iter().map(reply).collect()),
            |_| Ok(()),
        )
        .unwrap();
    assert_eq!(actual.submitted_solves, 12);
    assert_eq!(json!(actual.ranking.designs), json!(expected.designs));
    assert_eq!(actual.ranking.winners, expected.winners);
    assert_ne!(
        actual.ranking.designs[0].worst.objective.value,
        actual.ranking.designs[1].worst.objective.value
    );
}

#[test]
fn no_implicit_permission_or_overcommit() {
    for (window, parallel, approved) in [(0, 1, true), (5, 1, true), (3, 8, true), (4, 4, false)] {
        let mut spec = bars();
        spec.max_parallel_solves = parallel;
        let p = plan(spec).unwrap();
        let allowed: &[&str] = if approved { &["solve.bar_1d"] } else { &[] };
        assert!(
            p.run_distinct_with(allowed, window, |_| unreachable!(), |_| unreachable!())
                .is_err()
        );
    }
    assert!(bars().compile(&["solve.bar_1d"], 46).is_err());
}

#[test]
fn any_incomplete_or_misbound_wave_stops_before_publication() {
    for fault in 0..4 {
        let result = plan(bars()).unwrap().run_distinct_with(
            &["solve.bar_1d"],
            4,
            |wave| {
                let mut replies = wave.iter().map(reply).collect::<Vec<_>>();
                if wave.len() == 2 {
                    match fault {
                        0 => replies.reverse(),
                        1 => {
                            replies.pop();
                        }
                        2 => replies[1]["job"]["job_id"] = replies[0]["job"]["job_id"].clone(),
                        _ => {
                            replies[0]["result"]["artifacts"]["input.cases"]["cases"][0]["id"] =
                                json!("other")
                        }
                    }
                }
                Ok(replies)
            },
            |_| unreachable!(),
        );
        assert!(result.is_err());
    }
}

#[test]
fn native_probe_rejects_foreign_models_missing_metrics_and_bad_coordinates() {
    let p = plan(bars()).unwrap();
    for (d, c, k) in [
        (0, 1, 0),
        (1, 0, 0),
        (5, 1, 0),
        (1, 3, 0),
        (4, 2, 5),
        (usize::MAX, 1, 0),
    ] {
        assert!(p.probe_with(d, c, k, |_, _| unreachable!()).is_err());
    }
    for key in ["input", "tip_displacement"] {
        let mut n = 0;
        assert!(
            p.probe_with(1, 1, 0, |_, m| {
                n += 1;
                let mut value = observed(m);
                value[key] = Value::Null;
                Ok(value)
            })
            .is_err()
        );
        assert_eq!(n, 1);
    }
}

#[test]
fn signed_zero_and_adjacent_floats_never_alias() {
    let t = expression::Template::compile(
        &json!({"a/b":{"~a":[{"$expr":"x"}]}}),
        &["x".to_owned()].into_iter().collect(),
    )
    .unwrap();
    let key = |x| t.exact_key(&Values::from([("x".into(), x)])).unwrap();
    assert_ne!(key(0.), key(-0.));
    assert_ne!(key(1.), key(1.0f64.next_up()));
}

#[test]
fn native_grid_verifies_every_input_and_retains_each_decision_without_tickets() {
    let p = plan(bars()).unwrap();
    let mut expected = vec![];
    let full = p
        .run_with(
            |b| Ok(reply(b)),
            |row| {
                expected.push(json!([row.design, row.values, row.evaluation]));
                Ok(())
            },
        )
        .unwrap();
    let deterministic = &["solve.bar_1d"];
    let mut n = 0;
    let mut i = 0;
    let actual = p
        .probe_grid_with(
            deterministic,
            |op, model| {
                assert_eq!(op, deterministic[0]);
                n += 1;
                Ok(observed(model))
            },
            |row| {
                assert_eq!(json!([row.design, row.values, row.evaluation]), expected[i]);
                i += 1;
                Ok(())
            },
        )
        .unwrap();
    assert_eq!(actual.measured.values().sum::<usize>(), 46);
    assert_eq!((i, n, actual.preview.solves), (40, 46, 80));
    assert_eq!(json!(actual.ranking.designs), json!(full.designs));

    assert!(
        p.probe_grid_with(&[], |_, _| unreachable!(), |_| unreachable!())
            .is_err()
    );
    let mut calls = 0;
    let error = p.probe_grid_with(
        deterministic,
        |_, m| {
            calls += 1;
            let mut reply = observed(m);
            if calls == 2 {
                reply["input"]["load"] = json!(-10);
            }
            Ok(reply)
        },
        |_| unreachable!(),
    );
    assert!(error.is_err());
    assert_eq!(calls, 2);
    let mut rows = 0;
    let aborted = p.probe_grid_with(
        deterministic,
        |_, m| Ok(observed(m)),
        |_| {
            rows += 1;
            Err(invalid("sink stopped"))
        },
    );
    assert!(aborted.is_err());
    assert_eq!(rows, 1);
}

#[test]
fn repeated_references_share_only_key_positions_not_render_locations() {
    let template = expression::Template::compile(
        &json!({"a":{"$expr":"x"},
        "other":{"$expr":"y"},"copy":[{"$expr":"x"},{"$expr":"x"}]}),
        &["x".to_owned(), "y".to_owned()].into_iter().collect(),
    )
    .unwrap();
    let mut v = Values::from([("x".into(), 2.), ("y".into(), 3.)]);
    let key = template.exact_key(&v).unwrap();
    assert_eq!(key.len(), 2);
    assert_eq!(
        template.render(&v).unwrap(),
        json!({"a":2.,"other":3.,"copy":[2.,2.]})
    );
    v.insert("y".into(), 3.0f64.next_up());
    assert_ne!(key, template.exact_key(&v).unwrap());
    v.remove("x");
    assert!(template.preflight(&v).is_ok());
    assert!(template.exact_key(&v).is_err());
}
