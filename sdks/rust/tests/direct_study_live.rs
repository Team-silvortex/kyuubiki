//! No desktop, controller service or Lese. The Agent and its journal are temporary.
#[path = "support/durable_modal_agent.rs"]
pub mod support;

use kyuubiki_headless_sdk::{JobRequest, KyuubikiSession, SdkError};
use serde_json::{Value, json};
use std::ops::ControlFlow::{Break, Continue};
use support::{Agent, Result};

fn truss() -> JobRequest {
    serde_json::from_str(include_str!("../examples/controlled_study/truss.json")).unwrap()
}

fn starts(agent: &Agent) -> Result<u64> {
    let status = agent.client().describe_agent()?.result;
    Ok(status["watchdog"]["total_started_execution_count"]
        .as_u64()
        .ok_or("missing start count")?)
}

fn number(field: &Value) -> f64 {
    field
        .as_f64()
        .filter(|x| x.is_finite())
        .expect("finite reading")
}

#[test]
fn direct_refuses_zero_budget_bad_kind_and_missing_agent_without_an_observation() {
    let empty = KyuubikiSession::new(None, None);
    let unexpected = |_, _| panic!("no observation expected");
    assert!(matches!(
        empty.drive_direct::<()>(truss(), 0, unexpected),
        Err(SdkError::Validation { .. })
    ));
    assert!(empty.drive_direct::<()>(truss(), 1, unexpected).is_err());
    let mut invalid = truss();
    invalid.solve_kind = "not_a_solver".into();
    let unavailable = empty.with_solver_rpc("127.0.0.1", 0);
    assert!(
        unavailable
            .drive_direct::<()>(invalid, 1, unexpected)
            .is_err()
    );
}

#[test]
#[ignore = "set KYUUBIKI_TEST_AGENT_BINARY to a native Agent binary"]
fn measured_displacement_drives_the_second_section_without_a_vm() -> Result<()> {
    let agent = Agent::start()?;
    let native = KyuubikiSession::new(None, Some(agent.client()));
    let baseline = starts(&agent)?;
    let mut observations = Vec::new();
    // Uniformly scale all cross-sections to target at most 1 micrometre,
    // rounding up to the next 0.001 m^2 step only after reading the first solve.
    let final_area = native.drive_direct(truss(), 2, |remaining, result| {
        let max = number(&result["max_displacement"]);
        let uz = number(&result["nodes"][3]["uz"]);
        let energy = number(&result["total_strain_energy"]);
        let area = number(&result["input"]["elements"][0]["area"]);
        assert_eq!(result["input"]["nodes"][3]["load_z"], -1500.0);
        assert!(
            result["input"]["elements"]
                .as_array()
                .unwrap()
                .iter()
                .all(|e| number(&e["area"]) == area)
        );
        assert!(uz < 0. && max >= -uz && (energy + 750. * uz).abs() < 1e-14);
        observations.push((remaining, area, max, energy));
        if max <= 1e-6 {
            return Ok(Break(area));
        }
        let mut next = truss();
        let step = 0.001;
        let target = (area * max / 1e-6 / step).ceil() * step;
        for member in next.payload["elements"].as_array_mut().unwrap() {
            member["area"] = json!(target);
        }
        Ok(Continue(next))
    })?;
    assert_eq!(starts(&agent)? - baseline, 2);
    assert_eq!(observations.len(), 2);
    let [(1, a, u, e), (0, b, v, f)] = observations[..] else {
        panic!("unexpected sequence")
    };
    assert_eq!(final_area, b);
    assert!(u > 1e-6 && v <= 1e-6 && (b - 0.013).abs() < 1e-12);
    assert!((a * u - b * v).abs() < 1e-18 && (a * e - b * f).abs() < 1e-14);
    println!("verified (remaining, area_m2, max_m, energy_J) = {observations:?}");
    Ok(())
}

#[test]
#[ignore = "set KYUUBIKI_TEST_AGENT_BINARY to a native Agent binary"]
fn no_extra_solve_after_exhaustion_or_callback_error() -> Result<()> {
    let agent = Agent::start()?;
    let native = KyuubikiSession::new(None, Some(agent.client()));
    let before = starts(&agent)?;
    let exhausted = native.drive_direct::<()>(truss(), 1, |left, _| {
        assert_eq!(left, 0);
        Ok(Continue(truss()))
    });
    assert!(matches!(exhausted, Err(SdkError::Validation { .. })));
    assert_eq!(starts(&agent)? - before, 1);
    let failed = native.drive_direct::<()>(truss(), 3, |_, _| {
        Err(SdkError::Validation {
            errors: vec!["caller rejected this observation".to_owned()],
        })
    });
    assert!(
        matches!(failed, Err(SdkError::Validation{errors}) if errors==["caller rejected this observation"])
    );
    assert_eq!(starts(&agent)? - before, 2);
    Ok(())
}
