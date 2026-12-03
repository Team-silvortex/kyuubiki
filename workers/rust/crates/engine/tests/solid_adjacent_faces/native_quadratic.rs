use super::*;
#[derive(serde::Deserialize)]
struct Node {
    position: [f64; 3],
    displacement: [f64; 3],
    reaction: [f64; 3],
    load: [f64; 3],
}
#[derive(serde::Deserialize)]
struct Output {
    nodes: Vec<Node>,
    total_strain_energy: f64,
}

pub(super) fn run(job: WorkflowGraphRunRequest) -> Value {
    assert_eq!(job.graph.id, "workflow.solid-tetra-p2-faces");
    let run = run_workflow_graph(job).unwrap();
    assert!(
        run.failed_nodes.is_empty() && run.skipped_nodes.is_empty(),
        "{:?}",
        run.failed_nodes
    );
    let result = &run.artifacts["output.result"];
    assert_eq!(result["element_order"], "P2");
    kyuubiki_engine::verify_solver_result_provenance(result, "solve.solid_tetra_p2").unwrap();
    result.clone()
}

pub(super) fn check(job: WorkflowGraphRunRequest, [nx, ny, nz]: [usize; 3]) {
    let r: Output = serde_json::from_value(run(job)).unwrap();
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../../tests/fixtures/solid-pressure-p2-width-reference.json"
    ))
    .unwrap();
    let grid = format!("{nx}x{ny}x{nz}");
    let expected = &fixture["grids"][&grid];
    assert_eq!(expected["dofs_before_constraints"], r.nodes.len() * 3);
    let mut force = [0.; 3];
    let mut reactions = [0.; 3];
    let mut torque = [0.; 3];
    let mut reaction_torque = [0.; 3];
    for n in &r.nodes {
        for a in 0..3 {
            force[a] += n.load[a];
            reactions[a] += n.reaction[a];
        }
        moment(&mut torque, n.position, n.load);
        moment(&mut reaction_torque, n.position, n.reaction);
    }
    near(force, [-350., 0., -24.]);
    near(reactions, [350., 0., 24.]);
    near(torque, [-12., -63.5, 175.]);
    near(reaction_torque, [12., 63.5, -175.]);
    let probe = |k: &str| {
        let pos: [f64; 3] = serde_json::from_value(fixture["probes_m"][k].clone()).unwrap();
        r.nodes
            .iter()
            .find(|n| n.position == pos)
            .unwrap()
            .displacement
            .map(|x| 1e9 * x)
    };
    let norm = |[x, y, z]: [f64; 3]| x.hypot(y).hypot(z);
    let mut actual = json!({"grid":grid});
    for (k, v) in [
        ("B_nm", norm(probe("B"))),
        ("bottom_mid_nm", norm(probe("bottom_mid"))),
        ("center_nm", norm(probe("center"))),
        ("center_uz_nm", probe("center")[2]),
        ("energy_uJ", r.total_strain_energy * 1e6),
    ] {
        let target = expected[k].as_f64().unwrap();
        assert!(
            (v / target - 1.).abs() <= fixture["same_mesh_relative_tolerance"].as_f64().unwrap(),
            "{grid} {k}: {v} vs {target}"
        );
        actual[k] = json!(v);
    }
    println!("solid-native-p2={actual}");
}
