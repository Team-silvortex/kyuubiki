use std::collections::BTreeMap;

use kyuubiki_engine::{run_transform_operator, run_workflow_graph};
use kyuubiki_protocol::{SolveSolidTetra3dResult, WorkflowGraphRunRequest};
use serde_json::{Value, json};

const GRAPH: &str =
    include_str!("../../../../../sdks/rust/fixtures/solid-tetra-adjacent-faces.workflow.json");
const OP: &str = "bridge.solid_tetra_face_loads";

fn seed(n: usize, graded: bool) -> Value {
    let mut nodes = Vec::new();
    let mut elements = Vec::new();
    let index = |i, j, k| (i * (n + 1) + j) * (n + 1) + k;
    for i in 0..=n {
        for j in 0..=n {
            for k in 0..=n {
                let a = i == 0 && j == 0 && k == 0;
                let b = i == n && j == 0 && k == 0;
                let c = i == 0 && j == n && k == 0;
                let y = j as f64 / n as f64;
                nodes.push(json!({"id":format!("{i}.{j}.{k}"),"x":2.*i as f64/n as f64,
                    "y":if graded {y*y} else {y}, "z":0.5*k as f64/n as f64,
                    "fix_x":a,"fix_y":a||b,"fix_z":a||b||c,"load_x":0,"load_y":0,"load_z":0}));
                if i * j * k == 0 {
                    continue;
                }
                let start = index(i - 1, j - 1, k - 1);
                let end = index(i, j, k);
                let ring = [
                    index(i, j - 1, k - 1),
                    index(i, j, k - 1),
                    index(i - 1, j, k - 1),
                    index(i - 1, j, k),
                    index(i - 1, j - 1, k),
                    index(i, j - 1, k),
                ];
                for f in 0..6 {
                    elements.push(json!({"id":format!("{end}.{f}"),"node_a":start,"node_b":ring[f],
                        "node_c":ring[(f+1)%6],"node_d":end,"youngs_modulus":7e10,"poisson_ratio":0.27}));
                }
            }
        }
    }
    json!({"nodes":nodes,"elements":elements})
}

fn near(actual: [f64; 3], expected: [f64; 3]) {
    for (a, b) in actual.into_iter().zip(expected) {
        assert!((a - b).abs() < 1e-8, "{actual:?} != {expected:?}");
    }
}

fn moment(m: &mut [f64; 3], [x, y, z]: [f64; 3], [fx, fy, fz]: [f64; 3]) {
    m[0] += y * fz - z * fy;
    m[1] += z * fx - x * fz;
    m[2] += x * fy - y * fx;
}

#[test]
fn persisted_graph_reassembles_shared_ridge_and_recovers_six_support_components() {
    for (n, graded) in [(1, false), (2, false), (4, false), (2, true)] {
        let run = run_workflow_graph(WorkflowGraphRunRequest {
            graph: serde_json::from_str(GRAPH).unwrap(),
            input_artifacts: BTreeMap::from([(
                "seed".into(),
                if n == 1 {
                    serde_json::from_str(include_str!(
                        "../../../../../sdks/rust/fixtures/solid-tetra-unloaded-box.json"
                    ))
                    .unwrap()
                } else {
                    seed(n, graded)
                },
            )]),
        })
        .unwrap();
        let result: SolveSolidTetra3dResult =
            serde_json::from_value(run.artifacts["output.result"].clone()).unwrap();
        near(result.equilibrium.applied_force, [8., -3., 1.]);
        near(result.equilibrium.reaction_force, [-8., 3., -1.]);
        let (mut applied, mut reacted) = ([0.; 3], [0.; 3]);
        let mut shared = 0;
        for (node, r) in result.input.nodes.iter().zip(result.nodes) {
            let xyz = [node.x, node.y, node.z];
            let load = [node.load_x, node.load_y, node.load_z];
            let reaction = [r.reaction_x, r.reaction_y, r.reaction_z];
            moment(&mut applied, xyz, load);
            moment(&mut reacted, xyz, reaction);
            if node.x == 2. && node.z == 0.5 {
                shared += 1;
                let j = shared - 1;
                let y = |j: usize| {
                    let t = j as f64 / n as f64;
                    if graded { t * t } else { t }
                };
                // On both faces the same low-to-high diagonal gives this vertex
                // one triangle from the next strip, two from the previous one.
                let hi = if j < n { y(j + 1) - y(j) } else { 0. };
                let lo = if j > 0 { y(j) - y(j - 1) } else { 0. };
                let w = (hi + 2. * lo) / (6. * n as f64);
                near(load, [8. * w, -3. * w, w]);
            }
            if node.fix_x {
                near(reaction, [-8., -2.5, 0.25]);
            } else if node.fix_y {
                near(reaction, [0., 5.5, -0.25]);
            } else if node.fix_z {
                near(reaction, [0., 0., -1.]);
            }
        }
        assert_eq!(shared, n + 1);
        near(applied, [1., -0.5, -11.]);
        near(reacted, [-1., 0.5, 11.]);
    }
}

#[test]
fn face_order_is_irrelevant_and_ambiguous_or_reapplied_loads_are_rejected() {
    let graph: Value = serde_json::from_str(GRAPH).unwrap();
    let cfg = &graph["nodes"][1]["config"];
    let a = &cfg["faces"][0];
    let b = &cfg["faces"][1];
    let mut mesh = seed(2, true);
    let assembled = run_transform_operator(OP, mesh.clone(), cfg.clone()).unwrap();
    assert_eq!(
        assembled,
        run_transform_operator(OP, mesh.clone(), json!({"faces":[b,a]})).unwrap()
    );
    assert!(
        run_transform_operator(OP, assembled, cfg.clone())
            .unwrap_err()
            .contains("unloaded seed")
    );
    assert!(
        run_transform_operator(OP, mesh.clone(), json!({"faces":[a,a]}))
            .unwrap_err()
            .contains("duplicate face")
    );
    let last = mesh["elements"].as_array().unwrap().last().unwrap().clone();
    mesh["elements"].as_array_mut().unwrap().push(last);
    assert!(
        run_transform_operator(OP, mesh, cfg.clone())
            .unwrap_err()
            .contains("duplicate exterior facet")
    );
}
