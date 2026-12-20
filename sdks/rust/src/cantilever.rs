//! Guided cantilever comparisons. No controller, model API or external operator required.
use crate::{SolverRpcClient, SolverRpcLimits};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{error::Error, fs, net::SocketAddr, path::Path, time::SystemTime};
mod journal;
mod review;
pub mod screening;
pub mod sweep;
pub use journal::inspect;
use journal::retain;
pub use review::{VerifiedRun, export, verified_run};

pub const REVIEW_FILE: &str = "cantilever-review.kyuubiki.json";

const LIMIT_M: f64 = 0.001;
const ABS_M: f64 = 1e-12;
const REL: f64 = 1e-9;
const TIP_LIMIT_RULE: &str = "numerical-band/v1";

/// A numerical comparison is not a design approval. The guard band accounts
/// for solver tolerance only, not experimental or manufacturing uncertainty.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LimitStatus {
    Below,
    Boundary,
    Above,
    Unverified,
}

impl LimitStatus {
    pub fn nominal_tip(tip_m: f64, verified: bool) -> Self {
        let tolerance = ABS_M + REL * LIMIT_M;
        if !verified || !tip_m.is_finite() {
            Self::Unverified
        } else if tip_m.abs() < LIMIT_M - tolerance {
            Self::Below
        } else if tip_m.abs() > LIMIT_M + tolerance {
            Self::Above
        } else {
            Self::Boundary
        }
    }

    fn within(self) -> Option<bool> {
        match self {
            Self::Below => Some(true),
            Self::Above => Some(false),
            Self::Boundary | Self::Unverified => None,
        }
    }
}

pub type ResultOf<T> = Result<T, Box<dyn Error>>;

/// Two rectangular beam designs, compared at the same three downward point loads.
/// Material is specified by its linear elastic modulus, not a strength rating.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Parameters {
    pub span_mm: f64,
    pub width_mm: f64,
    pub thickness_mm: [f64; 2],
    pub youngs_gpa: [f64; 2],
    pub loads_n: [f64; 3],
}

impl Default for Parameters {
    fn default() -> Self {
        Self {
            span_mm: 200.,
            width_mm: 20.,
            thickness_mm: [3., 4.],
            youngs_gpa: [69., 69.],
            loads_n: [0.5, 1., 2.],
        }
    }
}

impl Parameters {
    /// Conservative limits for this guided exercise, not solver-wide design criteria.
    pub fn validate(&self) -> ResultOf<()> {
        if !(10.0..=5000.).contains(&self.span_mm)
            || !(1.0..=1000.).contains(&self.width_mm)
            || !self.thickness_mm.iter().all(|t| (0.1..=100.).contains(t))
            || !self.youngs_gpa.iter().all(|e| (0.1..=1000.).contains(e))
            || !self.loads_n.iter().all(|f| (0.001..=10000.).contains(f))
        {
            return Err("parameters outside the cantilever study range".into());
        }
        if !self.loads_n.windows(2).all(|pair| pair[0] < pair[1]) {
            return Err("enter three increasing loads".into());
        }
        if self.thickness_mm[0] == self.thickness_mm[1] && self.youngs_gpa[0] == self.youngs_gpa[1]
        {
            return Err("the two designs must differ in thickness or modulus".into());
        }
        for beam in self.beams() {
            if self.span_mm < 10. * beam.thickness_mm {
                return Err("guided study requires L >= 10 t".into());
            }
            if beam.tip(self.loads_n[2]).abs() > 0.05 * beam.span {
                return Err(
                    "guided study requires predicted tip displacement <= 5% of span".into(),
                );
            }
        }
        Ok(())
    }

    fn nominal(self) -> bool {
        self == Self::default()
    }

    fn beams(self) -> [Beam; 2] {
        [0, 1].map(|i| Beam {
            span: self.span_mm / 1000.,
            width: self.width_mm / 1000.,
            young: self.youngs_gpa[i] * 1e9,
            thickness_mm: self.thickness_mm[i],
            label: if self.nominal() {
                ["T3", "T4"][i]
            } else {
                ["A", "B"][i]
            },
        })
    }
}

#[derive(Clone, Copy)]
struct Beam {
    span: f64,
    width: f64,
    young: f64,
    thickness_mm: f64,
    label: &'static str,
}

impl Beam {
    fn thickness_record(self) -> Value {
        // Nominal v1 receipts use integer thicknesses, including in their hashes.
        match self.label {
            "T3" => json!(3),
            "T4" => json!(4),
            _ => json!(self.thickness_mm),
        }
    }

    fn tip(self, force: f64) -> f64 {
        -4. * force * self.span.powi(3)
            / (self.young * self.width * (self.thickness_mm / 1000.).powi(3))
    }

    fn stress(self, force: f64) -> f64 {
        6. * force * self.span / (self.width * (self.thickness_mm / 1000.).powi(2))
    }
}

fn model(beam: Beam, force: f64, job: &str) -> Value {
    let t = beam.thickness_mm / 1000.;
    let nodes: Vec<_> = ["clamp", "mid", "tip"]
        .iter()
        .enumerate()
        .map(|(i, id)| {
            json!({"id":id, "x":beam.span*i as f64/2., "fix_y":i==0, "fix_rz":i==0,
               "load_y":if i==2 {-force} else {0.}, "moment_z":0.})
        })
        .collect();
    let elements: Vec<_> = (0..2)
        .map(|i| {
            json!({"id":format!("span-{i}"), "node_i":i, "node_j":i+1,
               "youngs_modulus":beam.young, "moment_of_inertia":beam.width*t.powi(3)/12.,
               "section_modulus":beam.width*t*t/6., "distributed_load_y":0.})
        })
        .collect();
    json!({"job_id":job, "nodes":nodes, "elements":elements})
}

fn compare(result: &Value, beam: Beam, force: f64) -> ResultOf<Value> {
    // Rectangular-section closed form, independent of the assembled mesh and its I.
    let tip = beam.tip(force);
    let nodes = result["nodes"].as_array().ok_or("missing beam nodes")?;
    if nodes.len() != 3 {
        return Err("expected three beam nodes".into());
    }
    let uy = |id: &str, x: f64| -> ResultOf<f64> {
        nodes
            .iter()
            .find(|n| n["id"] == id && n["x"].as_f64() == Some(x))
            .and_then(|n| n["uy"].as_f64())
            .filter(|v| v.is_finite())
            .ok_or_else(|| format!("missing or invalid {id} displacement").into())
    };
    let (clamp, mid, actual) = (
        uy("clamp", 0.)?,
        uy("mid", beam.span / 2.)?,
        uy("tip", beam.span)?,
    );
    let mid_reference = tip * 5. / 16.;
    let close = |v: f64, r: f64| (v - r).abs() <= ABS_M + REL * r.abs();
    let mut mechanics = serde_json::Map::new();
    let mut mechanics_passed = true;
    for (field, unit, reference) in [
        ("max_moment", "N m", force * beam.span),
        ("max_stress", "Pa", beam.stress(force)),
        ("total_strain_energy", "J", -0.5 * force * tip),
    ] {
        let value = result[field]
            .as_f64()
            .filter(|v| v.is_finite())
            .ok_or_else(|| format!("missing or invalid {field}"))?;
        let passed = (value - reference).abs() <= REL * reference;
        mechanics_passed &= passed;
        mechanics.insert(
            field.into(),
            json!({"value":value,"analytic":reference,"unit":unit,"passed":passed}),
        );
    }
    let passed =
        mechanics_passed && close(actual, tip) && close(mid, mid_reference) && close(clamp, 0.);
    let status = LimitStatus::nominal_tip(actual, passed);
    Ok(json!({"tip_uy_m":actual,"analytic_tip_uy_m":tip,
        "abs_error_m":(actual-tip).abs(),"relative_error":((actual-tip)/tip).abs(),
        "mid_uy_m":mid,"analytic_mid_uy_m":mid_reference,"clamp_uy_m":clamp,
        "tip_limit_status":status, "within_nominal_tip_limit":status.within(),
        "mechanics":mechanics, "passed":passed}))
}

fn check_echo(mut input: Value, result: &Value) -> ResultOf<()> {
    // job_id is RPC metadata; the solver echoes the physical model, not the job envelope.
    input
        .as_object_mut()
        .ok_or("invalid submitted model")?
        .remove("job_id");
    if result["input"] != input {
        return Err("returned beam input differs from this case; do not accept the result".into());
    }
    Ok(())
}

fn local_client(addr: SocketAddr) -> ResultOf<SolverRpcClient> {
    if !addr.ip().is_loopback() {
        return Err("week-one diagnostic is loopback-only; no plaintext LAN connection".into());
    }
    // This fixed two-element case must not inherit the long-running mesh budget.
    let limits = SolverRpcLimits {
        call_timeout: std::time::Duration::from_secs(30),
        ..SolverRpcLimits::default()
    };
    Ok(SolverRpcClient::new(addr.ip().to_string(), addr.port()).with_limits(limits)?)
}

/// Read the local Agent identity without submitting a case.
pub fn local_agent(addr: SocketAddr) -> ResultOf<String> {
    let description = local_client(addr)?.describe_agent()?.result;
    Ok(description["deployment_readiness"]["agent_id"]
        .as_str()
        .filter(|id| !id.trim().is_empty())
        .ok_or("missing local Agent identity")?
        .to_owned())
}

/// Run only in a new directory. A stop never interrupts a case between dispatch
/// and its durable receipt. An uncertain outcome is never resent automatically.
pub fn run(
    addr: SocketAddr,
    agent_id: &str,
    root: &Path,
    stop: impl FnMut() -> bool,
    on_receipt: impl FnMut(&Value),
) -> ResultOf<()> {
    run_with_parameters(
        addr,
        agent_id,
        root,
        Parameters::default(),
        stop,
        on_receipt,
    )
}

/// Validate before contacting the Agent or creating the run directory.
pub fn run_with_parameters(
    addr: SocketAddr,
    agent_id: &str,
    root: &Path,
    parameters: Parameters,
    mut stop: impl FnMut() -> bool,
    mut on_receipt: impl FnMut(&Value),
) -> ResultOf<()> {
    parameters.validate()?;
    let client = local_client(addr)?;
    let check_identity = || -> ResultOf<()> {
        if local_agent(addr)? != agent_id {
            return Err("endpoint is not the requested Agent".into());
        }
        Ok(())
    };
    check_identity()?;
    fs::create_dir(root)?;
    let started = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)?
        .as_nanos();
    let run_id = format!("beam-{started}");
    let definition = format!("{:x}", Sha256::digest(include_bytes!("cantilever.rs")));
    let mut intent = json!({"schema":"kyuubiki.cantilever-attempt/v1","tip_limit_rule":TIP_LIMIT_RULE,
        "run_id":run_id,"agent_id":agent_id,"method":"solve_beam_1d",
        "sdk_version":env!("CARGO_PKG_VERSION"),"definition_sha256":definition});
    if !parameters.nominal() {
        intent["schema"] = json!("kyuubiki.cantilever-attempt/v2");
        intent["parameters"] = json!(parameters);
    }
    retain(root, "run-intent.json", &intent)?;
    let mut rows = Vec::new();
    for beam in parameters.beams() {
        for (index, force) in parameters.loads_n.into_iter().enumerate() {
            if stop() {
                return Err("stopped before next case".into());
            }
            let case = format!("{}-F{}", beam.label, index + 1);
            let job = format!("{run_id}-{case}");
            let input = model(beam, force, &job);
            let input_hash = retain(root, &format!("{case}-input.json"), &input)?;
            let response = client.solve_study("beam_1d", input.clone()).map_err(|e|
                format!("{job}: execution outcome unknown ({e}); inspect the run with --inspect; do not resend automatically"))?.result;
            let result_hash = retain(root, &format!("{case}-result.json"), &response)?;
            check_echo(input, &response)?;
            let checked = compare(&response, beam, force)?;
            let row = json!({"case":case,"job_id":job,"agent_id":agent_id,"thickness_mm":beam.thickness_record(),
                "downward_force_n":force,"input_sha256":input_hash,"result_sha256":result_hash,
                "check":checked});
            retain(root, &format!("{case}-receipt.json"), &row)?;
            on_receipt(&row);
            rows.push(row);
        }
    }
    check_identity()?;
    let passed = rows.len() == 6 && rows.iter().all(|r| r["check"]["passed"] == true);
    let mut summary = json!({
        "scope":"nominal simulation only; no physical measurements","run_id":run_id,
        "agent_id":agent_id,"method":"solve_beam_1d","sdk_version":env!("CARGO_PKG_VERSION"),
        "definition_sha256":definition,
        "span_m":parameters.span_mm/1000.,"width_m":parameters.width_mm/1000.,"design_limit_m":LIMIT_M,
        "tip_limit_rule":TIP_LIMIT_RULE,"numerical_tolerance":{"absolute_m":ABS_M,"relative":REL},
        "rows":rows,"passed":passed
    });
    if parameters.nominal() {
        summary["assumed_E_pa"] = json!(parameters.beams()[0].young);
    } else {
        summary["parameters"] = json!(parameters);
    }
    let digest = retain(root, "predictions.json", &summary)?;
    println!("predictions.json sha256: {digest}");
    if !passed {
        return Err("numerical comparison failed; retain this run, do not publish a pass".into());
    }
    review::export(root, &root.join(REVIEW_FILE))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_invalid_designs_and_out_of_scope_deflections() {
        let p = Parameters::default();
        assert!(p.validate().is_ok());
        let common = Parameters {
            thickness_mm: [3., 3.],
            ..p
        };
        assert!(
            Parameters {
                youngs_gpa: [69., 200.],
                ..common
            }
            .validate()
            .is_ok()
        );
        for bad in [
            common,
            Parameters {
                loads_n: [1., 1., 2.],
                ..p
            },
            Parameters {
                loads_n: [-0.1, 1., 2.],
                ..p
            },
            Parameters {
                loads_n: [0.5, 1., 100.],
                ..p
            },
            Parameters { span_mm: 30., ..p },
            Parameters {
                width_mm: f64::NAN,
                ..p
            },
            Parameters {
                youngs_gpa: [69., 0.],
                ..p
            },
        ] {
            assert!(bad.validate().is_err(), "{bad:?}");
        }
    }

    #[test]
    fn numerical_band_is_inclusive_and_never_silently_decides() {
        use LimitStatus::*;
        let band = ABS_M + REL * LIMIT_M;
        let low = LIMIT_M - band;
        let high = LIMIT_M + band;
        for v in [low, LIMIT_M.next_down(), LIMIT_M, LIMIT_M.next_up(), high] {
            for sign in [-1., 1.] {
                assert_eq!(LimitStatus::nominal_tip(v * sign, true), Boundary);
            }
        }
        assert_eq!(LimitStatus::nominal_tip(-low.next_down(), true), Below);
        assert_eq!(LimitStatus::nominal_tip(-high.next_up(), true), Above);
        assert_eq!(LimitStatus::nominal_tip(0., false), Unverified);
        assert_eq!(LimitStatus::nominal_tip(f64::NAN, true), Unverified);
        assert_eq!(Boundary.within(), None);
        assert_eq!(Unverified.within(), None);
    }

    #[test]
    fn requires_signed_tip_and_midspan_not_just_a_matching_maximum() {
        let beam = Parameters::default().beams()[0];
        let tip = -0.0017176596886205046;
        let mut response = json!({"nodes":[{"id":"tip","x":0.2,"uy":tip},{"id":"mid","x":0.1,"uy":tip*5./16.},{"id":"clamp","x":0.0,"uy":0.}],
            "max_moment":0.4,"max_stress":0.4/3e-8,"total_strain_energy":-tip});
        let verified = compare(&response, beam, 2.).unwrap();
        assert_eq!(verified["passed"], true);
        assert_eq!(verified["tip_limit_status"], "above");
        assert_eq!(verified["within_nominal_tip_limit"], false);
        response["total_strain_energy"] = json!(-2. * tip);
        let invalid = compare(&response, beam, 2.).unwrap();
        assert_eq!(invalid["tip_limit_status"], "unverified");
        assert_eq!(invalid["within_nominal_tip_limit"], Value::Null);
        assert_eq!(compare(&response, beam, 2.).unwrap()["passed"], false);
        response["total_strain_energy"] = json!(-tip);
        response["nodes"][1]["x"] = json!(0.2);
        assert!(compare(&response, beam, 2.).is_err());
        response["nodes"][1]["x"] = json!(0.1);
        response["nodes"][1]["uy"] = json!(tip);
        assert_eq!(compare(&response, beam, 2.).unwrap()["passed"], false);
        response["nodes"][1]["uy"] = json!(tip * 5. / 16.);
        response["nodes"][0]["uy"] = json!(-tip);
        assert_eq!(compare(&response, beam, 2.).unwrap()["passed"], false);
        response["nodes"][0]["uy"] = Value::Null;
        assert!(compare(&response, beam, 2.).is_err());
    }

    #[test]
    fn rejects_a_result_from_a_different_thickness_even_with_the_same_load() {
        let [thin, thick] = Parameters::default().beams();
        let input = model(thin, 2., "T3-F3");
        let mut echo = input.clone();
        echo.as_object_mut().unwrap().remove("job_id");
        let result = json!({"input":echo});
        check_echo(input, &result).unwrap();
        assert!(check_echo(model(thick, 2., "T4-F3"), &result).is_err());
    }
}
