//! Local example boundary: the caller supplies the endpoint and approves the
//! input. Neither the job file nor the optional program selects an endpoint.
use kyuubiki_headless_sdk::{
    ControlledStudy, JobRequest, KyuubikiAgentClient, KyuubikiSession, StudyStage,
};
use serde_json::json;
use std::{io::Read, time::Duration};

pub fn main_with(
    controller: &str,
    control: impl FnOnce(&mut ControlledStudy<'_>) -> Result<Vec<StudyStage>, &'static str>,
) -> Result<(), &'static str> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [mode, port] = args.as_slice() else {
        return Err("usage: --execute PORT (loopback control plane, one JobRequest on stdin)");
    };
    let direct = mode == "--direct-agent" && controller == "callback";
    if !direct && mode != "--execute" {
        return Err("expected explicit execution mode");
    }
    let port = port
        .parse::<u16>()
        .ok()
        .filter(|p| *p != 0)
        .ok_or("expected a loopback port")?;
    let mut buf = vec![];
    const LIMIT: u64 = 1024 * 1024;
    std::io::stdin()
        .lock()
        .take(LIMIT + 1)
        .read_to_end(&mut buf)
        .map_err(|_| "input read failed")?;
    if buf.len() as u64 > LIMIT {
        return Err("expected a compact request of at most 1 MiB");
    }
    let job: JobRequest = serde_json::from_slice(&buf).map_err(|_| "invalid JobRequest")?;
    let input = job.payload.as_object().ok_or("expected model object")?;
    let allowed = match job.solve_kind.as_str() {
        "truss_3d" => {
            input.len() == 2
                && job.payload["nodes"].is_array()
                && job.payload["elements"].is_array()
        }
        "axial_bar_1d" if !direct => {
            input.len() == 5
                && ["length", "area", "tip_force", "youngs_modulus"]
                    .iter()
                    .all(|k| job.payload[*k].is_number())
                && job.payload["elements"]
                    .as_u64()
                    .is_some_and(|n| (1..=1024).contains(&n))
        }
        _ => false,
    };
    if !allowed {
        return Err("expected an unbound 3D truss or orchestrated axial bar");
    }
    if direct {
        let agent = KyuubikiSession::new(None, None).with_solver_rpc("127.0.0.1", port);
        let result = agent
            .drive_direct(job, 1, |_, result| Ok(std::ops::ControlFlow::Break(result)))
            .map_err(|_| "direct solve unconfirmed; do not auto-retry")?;
        println!("{}", json!({"controller":"direct","result":result}));
        return Ok(());
    }
    let session = KyuubikiSession::from_control_plane(&format!("http://127.0.0.1:{port}"), None)
        .map_err(|_| "invalid control plane")?;
    let agent = KyuubikiAgentClient::new(session);
    let mut study = agent
        .prepare_study(
            &job.solve_kind,
            &job.payload,
            Duration::from_millis(100),
            Duration::from_secs(30),
        )
        .map_err(|_| "invalid study")?;
    let report_failure = |study: &ControlledStudy<'_>| {
        let checkpoint = study.checkpoint();
        eprintln!(
            "stage={:?}, job_id={:?}; do not auto-retry",
            checkpoint.stage, checkpoint.job_id
        );
    };
    let steps = control(&mut study).inspect_err(|_| report_failure(&study))?;
    let receipt = study
        .completed_receipt()
        .inspect_err(|_| report_failure(&study))
        .map_err(|_| "unverified result; reconcile without resubmitting")?;
    let report = json!({
        "controller":controller,
        "steps":steps.iter().map(|s| format!("{s:?}")).collect::<Vec<_>>(),
        "job_id":study.checkpoint().job_id, "record":receipt,
    });
    study.into_outcome().map_err(|_| "no terminal receipt")?;
    println!("{report}");
    Ok(())
}
