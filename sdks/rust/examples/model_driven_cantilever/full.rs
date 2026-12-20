//! Full Cartesian replay. Keep all pass bits and the 17 distinct modes per
//! section. Neither an envelope bound nor a prior run is used as a measurement.
use super::{
    ResultOf,
    coupled::{Proposal, Section},
    coupled_model::{APPROVED, program},
};
use kyuubiki_headless_sdk::{SdkError, SolverRpcClient, workflow_optimization::ProbeReading};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const CASES: usize = 3;
const SAMPLES: usize = 65;
const MODES: usize = 17;
const METRICS: [&str; 9] = [
    "heat.max_temperature",
    "heat.max_heat_flux",
    "bend.max_displacement",
    "bend.max_stress",
    "bend.max_moment",
    "bend.max_temperature_gradient",
    "bend.total_strain_energy",
    "modal.total_mass",
    "modal.min_frequency_hz",
];

#[derive(Default)]
struct Coverage {
    count: usize,
    bits: [u128; CASES],
    modes: [Option<f64>; MODES],
    peak_energy: f64,
    digest: Sha256,
}

fn invalid() -> SdkError {
    SdkError::Validation {
        errors: vec!["inconsistent complete-corner probe".to_owned()],
    }
}

impl Coverage {
    fn observe(&mut self, row: ProbeReading<'_>) -> Result<(), SdkError> {
        let case = self.count / SAMPLES;
        let sample = self.count % SAMPLES;
        if case >= CASES
            || row.evaluation.objective.sample != sample
            || row.evaluation.objective.case != ["F1", "F2", "F3"][case]
        {
            return Err(invalid());
        }
        // k and duty are the two innermost signs. A fundamental mode may not
        // depend on either, or on the load case, in this unloaded eigenproblem.
        let i = if sample == 0 { 0 } else { 1 + (sample - 1) / 4 };
        let hz = row.values["modal.min_frequency_hz"];
        if self.modes[i].is_some_and(|prior| prior != hz) {
            return Err(invalid());
        }
        self.modes[i] = Some(hz);
        for key in METRICS {
            let value = row.values[key];
            if !value.is_finite() || value <= 0. {
                return Err(invalid());
            }
            self.digest.update(value.to_le_bytes());
        }
        self.peak_energy = self.peak_energy.max(row.values["bend.total_strain_energy"]);
        self.bits[case] |= u128::from(row.evaluation.passed) << sample;
        self.count += 1;
        Ok(())
    }
}

pub(super) fn block(
    client: &SolverRpcClient,
    grid: &[Section],
    n: usize,
) -> ResultOf<(Vec<Value>, Value)> {
    let input = Proposal {
        designs: grid.to_vec(),
    };
    let spec = program(&input, n)?;
    let plan = spec.compile(APPROVED, 65536)?;
    let mut coverage = grid.iter().map(|_| Coverage::default()).collect::<Vec<_>>();
    let mut conn = client.session();
    let report = plan.probe_grid_with(
        APPROVED,
        |operator, model| {
            let kind = operator.strip_prefix("solve.").ok_or_else(invalid)?;
            Ok(conn.solve_study(kind, model.clone())?.result)
        },
        |row| coverage[row.design - 1].observe(row),
    )?;
    if report.ranking.designs.len() != grid.len()
        || report.measured["modal"] != grid.len() * MODES
        || report.measured["bend"] != grid.len() * CASES * SAMPLES
    {
        return Err(invalid().into());
    }
    let mut rows = Vec::with_capacity(grid.len());
    for ((section, test), decision) in grid.iter().zip(coverage).zip(report.ranking.designs) {
        let all = (1u128 << SAMPLES) - 1;
        if test.count != SAMPLES * CASES
            || test.modes.iter().any(Option::is_none)
            || decision.worst.passed != test.bits.iter().all(|b| *b == all)
            || decision.nominal.passed != test.bits.iter().all(|b| b & 1 == 1)
        {
            return Err(invalid().into());
        }
        let worst = &decision.worst.constraints;
        rows.push(json!({
            "section":section,"frequencies_hz":test.modes,
            "pass_bits":test.bits.map(|n|format!("{n:017x}")),
            "measurements_sha256":format!("{:x}",test.digest.finalize()),
            "deflection_mm":worst["deflection"].governing.value,
            "stress_mpa":worst["stress"].governing.value,
            "delta_t_k":worst["delta_T"].governing.value,
            "strain_energy_j":test.peak_energy,"mass_g":decision.worst.objective.value,
            "corner_pass":decision.worst.passed,
        }));
    }
    Ok((
        rows,
        json!({"count":grid.len(),"program_sha256":report.preview.program_sha256,
        "logical_solves":report.preview.solves,"calls":report.measured}),
    ))
}
