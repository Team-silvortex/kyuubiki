//! Week-one nominal predictions. No controller, model API or external operator required.
use kyuubiki_headless_sdk::SolverRpcClient;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{env, error::Error, fs, net::SocketAddr, path::Path, time::SystemTime};

const L: f64 = 0.200;
const WIDTH: f64 = 0.020;
const YOUNG: f64 = 69e9;
const LIMIT_M: f64 = 0.001;
const ABS_M: f64 = 1e-12;
const REL: f64 = 1e-9;
type ResultOf<T> = Result<T, Box<dyn Error>>;

fn model(t: f64, force: f64, job: &str) -> Value {
    let nodes: Vec<_> = ["clamp", "mid", "tip"]
        .iter()
        .enumerate()
        .map(|(i, id)| {
            json!({"id":id, "x":L*i as f64/2., "fix_y":i==0, "fix_rz":i==0,
               "load_y":if i==2 {-force} else {0.}, "moment_z":0.})
        })
        .collect();
    let elements: Vec<_> = (0..2)
        .map(|i| {
            json!({"id":format!("span-{i}"), "node_i":i, "node_j":i+1,
               "youngs_modulus":YOUNG, "moment_of_inertia":WIDTH*t.powi(3)/12.,
               "section_modulus":WIDTH*t*t/6., "distributed_load_y":0.})
        })
        .collect();
    json!({"job_id":job, "nodes":nodes, "elements":elements})
}

fn compare(result: &Value, t: f64, force: f64) -> ResultOf<Value> {
    // Rectangular-section closed form, independent of the assembled mesh and its I.
    let tip = -4. * force * L.powi(3) / (YOUNG * WIDTH * t.powi(3));
    let nodes = result["nodes"].as_array().ok_or("missing beam nodes")?;
    if nodes.len() != 3 {
        return Err("expected three beam nodes".into());
    }
    let uy = |id: &str| -> ResultOf<f64> {
        nodes
            .iter()
            .find(|n| n["id"] == id)
            .and_then(|n| n["uy"].as_f64())
            .filter(|v| v.is_finite())
            .ok_or_else(|| format!("missing or invalid {id} displacement").into())
    };
    let (clamp, mid, actual) = (uy("clamp")?, uy("mid")?, uy("tip")?);
    let mid_reference = tip * 5. / 16.;
    let close = |v: f64, r: f64| (v - r).abs() <= ABS_M + REL * r.abs();
    Ok(json!({"tip_uy_m":actual,"analytic_tip_uy_m":tip,
        "abs_error_m":(actual-tip).abs(),"relative_error":((actual-tip)/tip).abs(),
        "mid_uy_m":mid,"analytic_mid_uy_m":mid_reference,"clamp_uy_m":clamp,
        "within_nominal_tip_limit":actual.abs() <= LIMIT_M,
        "passed":close(actual,tip) && close(mid,mid_reference) && close(clamp,0.)}))
}

fn retain(root: &Path, name: &str, v: &Value) -> ResultOf<String> {
    let bytes = serde_json::to_vec_pretty(v)?;
    fs::write(root.join(name), &bytes)?;
    Ok(format!("{:x}", Sha256::digest(&bytes)))
}

fn main() -> ResultOf<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    let [endpoint, agent_id, out] = args.as_slice() else {
        return Err(
            "usage: cantilever_lab_pilot <loopback-IP:port> <expected-agent-id> <new-output-dir>"
                .into(),
        );
    };
    let addr: SocketAddr = endpoint.parse()?;
    if !addr.ip().is_loopback() {
        return Err("week-one diagnostic is loopback-only; no plaintext LAN connection".into());
    }
    let client = SolverRpcClient::new(addr.ip().to_string(), addr.port());
    let check_identity = || -> ResultOf<()> {
        let description = client.describe_agent()?.result;
        if description["deployment_readiness"]["agent_id"].as_str() != Some(agent_id.as_str()) {
            return Err("endpoint is not the requested Agent".into());
        }
        Ok(())
    };
    check_identity()?;
    let root = Path::new(out);
    fs::create_dir(root)?;
    let started = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)?
        .as_nanos();
    let run_id = format!("beam-{started}");
    let mut rows = Vec::new();
    for thickness_mm in [3, 4] {
        let t = f64::from(thickness_mm) / 1000.;
        for (index, force) in [0.5, 1., 2.].into_iter().enumerate() {
            let case = format!("T{thickness_mm}-F{}", index + 1);
            let job = format!("{run_id}-{case}");
            let input = model(t, force, &job);
            let input_hash = retain(root, &format!("{case}-input.json"), &input)?;
            let response = client.solve_study("beam_1d", input)?.result;
            let result_hash = retain(root, &format!("{case}-result.json"), &response)?;
            let checked = compare(&response, t, force)?;
            println!(
                "{case}: tip={:.9} mm, absolute error={:.3e} m, pass={}",
                checked["tip_uy_m"].as_f64().unwrap() * 1000.,
                checked["abs_error_m"].as_f64().unwrap(),
                checked["passed"]
            );
            rows.push(json!({"case":case,"job_id":job,"thickness_mm":thickness_mm,
                "downward_force_n":force,"input_sha256":input_hash,"result_sha256":result_hash,
                "check":checked}));
        }
    }
    check_identity()?;
    let passed = rows.len() == 6 && rows.iter().all(|r| r["check"]["passed"] == true);
    let digest = retain(
        root,
        "predictions.json",
        &json!({
            "scope":"nominal simulation only; no physical measurements","run_id":run_id,
            "agent_id":agent_id,"method":"solve_beam_1d","sdk_version":env!("CARGO_PKG_VERSION"),
            "definition_sha256":format!("{:x}",Sha256::digest(include_bytes!("cantilever_lab_pilot.rs"))),
            "span_m":L,"width_m":WIDTH,"assumed_E_pa":YOUNG,"design_limit_m":LIMIT_M,
            "numerical_tolerance":{"absolute_m":ABS_M,"relative":REL},
            "rows":rows,"passed":passed
        }),
    )?;
    println!("predictions.json sha256: {digest}");
    if !passed {
        return Err("numerical comparison failed; retain this run, do not publish a pass".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_signed_tip_and_midspan_not_just_a_matching_maximum() {
        let tip = -0.0017176596886205046;
        let mut response = json!({"nodes":[{"id":"tip","uy":tip},{"id":"mid","uy":tip*5./16.},{"id":"clamp","uy":0.}]});
        assert_eq!(compare(&response, 0.003, 2.).unwrap()["passed"], true);
        response["nodes"][1]["uy"] = json!(tip);
        assert_eq!(compare(&response, 0.003, 2.).unwrap()["passed"], false);
        response["nodes"][1]["uy"] = json!(tip * 5. / 16.);
        response["nodes"][0]["uy"] = json!(-tip);
        assert_eq!(compare(&response, 0.003, 2.).unwrap()["passed"], false);
        response["nodes"][0]["uy"] = Value::Null;
        assert!(compare(&response, 0.003, 2.).is_err());
    }
}
