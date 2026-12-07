use serde_json::{Value, json};
use std::error::Error;
#[allow(dead_code)]
#[path = "support/agent_lifecycle.rs"]
mod support;
use support::{LiveAgent, successful_result};

#[test]
fn direct_agent_rejects_misrouted_orders_and_integrates_the_surface_resultant()
-> Result<(), Box<dyn Error>> {
    let a = LiveAgent::start()?;
    let mesh: Value = serde_json::from_str(include_str!(
        "../../../../../sdks/rust/fixtures/solid-tetra-unloaded-box.json"
    ))?;
    let mut p2 = mesh.clone();
    p2["element_order"] = json!("P2");
    p2["supports"] = json!([{"side":"x_min","fix":[true,true,true]}]);
    p2["faces"] = json!([{"side":"x_max","total_force_n":[-350.,0.,0.]}]);
    for (method, wrong) in [
        ("solve_solid_tetra_3d", &p2),
        ("solve_solid_tetra_p2", &mesh),
    ] {
        let reply = a.request("order-mismatch", method, wrong.clone())?;
        assert_eq!(reply["ok"], false, "{reply}");
    }
    let r = a.request("quadratic", "solve_solid_tetra_p2", p2.clone())?;
    let result = successful_result(&r, "quadratic");
    let descriptor = a.request("build", "describe_agent", json!({}))?;
    let build = &descriptor["result"]["solver_build"];
    let binary = std::env::var_os("KYUUBIKI_TEST_AGENT_BINARY")
        .unwrap_or_else(|| env!("CARGO_BIN_EXE_kyuubiki-cli").into());
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    std::io::copy(&mut std::fs::File::open(binary)?, &mut hash)?;
    assert_eq!(build["executable_sha256"], format!("{:x}", hash.finalize()));
    assert_eq!(&result["_solver_provenance"]["agent_build"], build);
    let mut wrong_arch = build.clone();
    wrong_arch["arch"] = json!("different");
    let mut wrong_binary = build.clone();
    wrong_binary["executable_sha256"] = json!("0".repeat(64));
    for invalid in [Value::Null, wrong_arch, wrong_binary] {
        let rejected = a.request(
            "wrong-build",
            "solve_solid_tetra_p2",
            json!({"_required_solver_build":invalid}),
        )?;
        assert_eq!(rejected["ok"], false);
        assert_eq!(
            rejected["error"]["code"], "solid_grid_resume_solver_build_mismatch",
            "{rejected}"
        );
    }
    assert_eq!(result["element_order"], "P2");
    assert_eq!(result["nodes"].as_array().unwrap().len(), 27);
    assert_eq!(result["elements"][0].as_array().unwrap().len(), 10);
    let f: f64 = result["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["load"][0].as_f64().unwrap())
        .sum();
    assert!((f + 350.).abs() < 1e-10);
    p2["faces"] = json!([{"side":"x_max","pressure_pa":700.}]);
    p2["_required_solver_build"] = build.clone();
    let p = a.request("pressure", "solve_solid_tetra_p2", p2)?;
    let energy = |v: &Value| v["total_strain_energy"].as_f64().unwrap();
    assert!((energy(result) / energy(successful_result(&p, "pressure")) - 1.).abs() < 1e-10);
    let linear = a.request("legacy", "solve_solid_tetra_3d", mesh)?;
    assert_eq!(successful_result(&linear, "legacy")["element_order"], "P1");
    Ok(())
}
