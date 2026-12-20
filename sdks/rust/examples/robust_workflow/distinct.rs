//! One wave can race only inside its own bounded ticket set. Never infer
//! permission to POST from a corrupt, incomplete or later wave on resume.
use super::{ALLOWED, Trace, archive::check_plan, execute, problem, read, save};
use kyuubiki_headless_sdk::{
    ControlPlaneClient, SdkResult,
    workflow_optimization::{Batch, Plan},
};
use serde_json::json;
use std::{collections::HashSet, ffi::OsString, path::Path, thread, time::Instant};

pub(super) fn window(plan: &Plan) -> usize {
    4.min(16 / plan.program().max_parallel_solves as usize)
}

fn consume_wave(files: &mut HashSet<OsString>, batches: &[Batch], offline: bool) -> SdkResult<()> {
    let mut missing = 0;
    let mut partial = false;
    for batch in batches {
        let take = |files: &mut HashSet<OsString>, suffix: &str| {
            files.remove(std::ffi::OsStr::new(&format!(
                "{}.{suffix}.json",
                batch.graph.id
            )))
        };
        match (
            take(files, "intent"),
            take(files, "job"),
            take(files, "response"),
        ) {
            (true, true, true) => (),
            (true, true, false) if !offline => partial = true,
            (false, false, false) if !offline => missing += 1,
            (true, false, false) => {
                return Err(problem(
                    "ambiguous shared submission; reconcile before retrying",
                ));
            }
            _ => return Err(problem("incomplete shared ticket")),
        }
    }
    if (missing > 0 && missing != batches.len()) || ((missing > 0 || partial) && !files.is_empty())
    {
        return Err(problem("gap in shared batch wave"));
    }
    Ok(())
}

pub(super) fn run(plan: Plan, dir: &Path, client: Option<ControlPlaneClient>) -> SdkResult<()> {
    let t = Instant::now();
    let window = window(&plan);
    let offline = client.is_none();
    if read(&dir.join("distinct-window.json"), 16)? != serde_json::to_vec(&window)? {
        return Err(problem("shared batch window mismatch"));
    }
    let sealed = offline || dir.join("observations.jsonl").try_exists()?;
    let mut files = check_plan(&plan, dir)?;
    let mut trace = Trace::open(dir, offline)?;
    let batch_dir = dir.join("batches");
    let mut jobs = 0;
    let mut solves = 0;
    let mut boundaries = super::BoundaryStats::default();
    let report = plan.run_distinct_with(
        ALLOWED,
        window,
        |batches| {
            consume_wave(&mut files, batches, sealed)?;
            let replies = thread::scope(|scope| {
                let handles = batches
                    .iter()
                    .map(|b| scope.spawn(|| execute(b, &batch_dir, client.as_ref())))
                    .collect::<Vec<_>>();
                // Drain every in-flight task, even if a sibling already failed.
                let mut results = Vec::with_capacity(handles.len());
                for h in handles {
                    results.push(
                        h.join()
                            .unwrap_or_else(|_| Err(problem("shared dispatch failed"))),
                    );
                }
                results.into_iter().collect::<SdkResult<Vec<_>>>()
            })?;
            jobs += batches.len();
            solves += batches
                .iter()
                .map(|b| {
                    b.input_artifacts["input"]["cases"]
                        .as_array()
                        .unwrap()
                        .len()
                })
                .sum::<usize>();
            if !offline && (jobs <= window || jobs % 25 < window) {
                eprintln!(
                    "{}: {jobs} jobs / {solves} solves / {:.1}s",
                    batches[0].stage,
                    t.elapsed().as_secs_f64()
                );
            }
            Ok(replies)
        },
        |row| {
            boundaries.observe(row.evaluation);
            trace.row(&row)
        },
    )?;
    if !files.is_empty() {
        return Err(problem("unexpected files in shared archive"));
    }
    trace.finish(dir)?;
    let path = dir.join("report.json");
    if offline {
        let expected = serde_json::to_vec(&report)?;
        if expected != read(&path, expected.len())? {
            return Err(problem("shared report differs from replay"));
        }
    } else {
        save(&path, &report)?;
    }
    println!(
        "{}",
        json!({"outcome":report.ranking.outcome,"winners":report.ranking.winners,
       "feasible":report.ranking.feasible,"nominal_feasible":report.ranking.nominal_feasible,
       "logical_solves":report.preview.solves,"submitted_solves":solves,"stages":report.stages,
       "numeric_boundaries":boundaries.count,"first_boundary":boundaries.first,
       "jobs":jobs,"elapsed_s":t.elapsed().as_secs_f64(),"offline":offline})
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use kyuubiki_headless_sdk::workflow_optimization::Program;
    use std::ffi::OsString;

    #[test]
    fn only_complete_siblings_or_known_ids_may_resume_together() {
        let p: Program = serde_json::from_str(include_str!(
            "../../fixtures/robust-cantilever.workflow.json"
        ))
        .unwrap();
        let plan = p.compile(ALLOWED, 65536).unwrap();
        let mut inspected = false;
        let result = plan.run_distinct_with(
            ALLOWED,
            window(&plan),
            |wave| {
                assert_eq!(wave.len(), 4);
                let make = |levels: [usize; 4]| {
                    let mut files = HashSet::new();
                    for (b, n) in wave.iter().zip(levels) {
                        for suffix in &["intent", "job", "response"][..n] {
                            files.insert(OsString::from(format!("{}.{suffix}.json", b.graph.id)));
                        }
                    }
                    files
                };
                for valid in [[0; 4], [3; 4], [2, 3, 2, 3]] {
                    let mut files = make(valid);
                    assert!(consume_wave(&mut files, wave, false).is_ok());
                    assert!(files.is_empty());
                }
                for invalid in [[0, 3, 3, 3], [1, 3, 3, 3], [2, 3, 0, 2]] {
                    assert!(consume_wave(&mut make(invalid), wave, false).is_err());
                }
                for counts in [[0; 4], [3, 3, 2, 3]] {
                    assert!(consume_wave(&mut make(counts), wave, true).is_err());
                    let mut files = make(counts);
                    files.insert(OsString::from("unrecognized.intent.json"));
                    assert!(consume_wave(&mut files, wave, false).is_err());
                }
                inspected = true;
                Err(problem("end of ticket-only test"))
            },
            |_| unreachable!(),
        );
        assert!(inspected && result.is_err());
    }
}
