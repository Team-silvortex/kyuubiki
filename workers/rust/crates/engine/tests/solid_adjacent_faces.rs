use std::collections::BTreeMap;

use kyuubiki_engine::{run_transform_operator, run_workflow_graph};
use kyuubiki_protocol::{SolveSolidTetra3dResult, WorkflowGraphRunRequest};
use serde_json::{Value, json};

const GRAPH: &str =
    include_str!("../../../../../sdks/rust/fixtures/solid-tetra-adjacent-faces.workflow.json");
const OP: &str = "bridge.solid_tetra_face_loads";
#[path = "solid_adjacent_faces/oriented_planes.rs"]
mod oriented_planes;
#[path = "solid_adjacent_faces/workbench_exports.rs"]
mod workbench_exports;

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
fn uniaxial_traction_reproduces_the_affine_field_on_each_mesh() {
    check_axial_field(0.0);
}

#[test]
fn symmetry_planes_allow_both_poisson_contractions_on_each_mesh() {
    check_axial_field(0.30);
}

#[test]
fn signed_six_face_pressure_reproduces_hydrostatic_stress_volume_strain_and_energy() {
    let young = 7e10;
    let nu = 0.27;
    for (n, graded, p, stretch) in [
        (1, false, 700., 1.),
        (2, true, -700., 1.5),
        (4, false, 700., 1.),
    ] {
        let mut mesh = seed(n, graded);
        for node in mesh["nodes"].as_array_mut().unwrap() {
            node["x"] = json!(stretch * node["x"].as_f64().unwrap());
        }
        let mut graph: Value = serde_json::from_str(GRAPH).unwrap();
        let faces = ["x_min", "x_max", "y_min", "y_max", "z_min", "z_max"]
            .map(|side| json!({"side":side,"pressure_pa":p}));
        graph["nodes"][1]["config"] = json!({"faces":faces});
        let solved = run_workflow_graph(WorkflowGraphRunRequest {
            graph: serde_json::from_value(graph).unwrap(),
            input_artifacts: BTreeMap::from([("seed".into(), mesh)]),
        })
        .unwrap();
        let r: SolveSolidTetra3dResult =
            serde_json::from_value(solved.artifacts["output.result"].clone()).unwrap();
        let strain = -(1. - 2. * nu) * p / young;
        let check = |value: f64, target: f64, scale: f64| {
            assert!(
                (value - target).abs() <= scale.abs() * 1e-8,
                "grid {n}, p={p}: {value} != {target}"
            )
        };
        let mut work = 0.;
        for (node, u) in r.input.nodes.iter().zip(&r.nodes) {
            assert_eq!(node.id, u.id);
            for (x, d) in [(node.x, u.ux), (node.y, u.uy), (node.z, u.uz)] {
                check(d, strain * x, strain * 2. * stretch);
            }
            near([u.reaction_x, u.reaction_y, u.reaction_z], [0.; 3]);
            work += node.load_x * u.ux + node.load_y * u.uy + node.load_z * u.uz;
        }
        for e in &r.elements {
            for value in [e.stress_x, e.stress_y, e.stress_z] {
                check(value, -p, p);
            }
            for value in [e.shear_xy, e.shear_yz, e.shear_zx] {
                check(value, 0., p);
            }
            check(e.strain_x + e.strain_y + e.strain_z, 3. * strain, strain);
        }
        let energy = -1.5 * p * strain * stretch; // initial volume is 1 m^3
        check(r.total_strain_energy, energy, energy);
        check(work / 2., energy, energy);
    }
}

#[test]
fn pressure_matches_equivalent_resultant_with_adjacent_tangential_force() {
    let model = seed(2, true);
    let mixed = |face: Value| json!({"faces":[face,{"side":"y_max","total_force_n":[1,2,3]}]});
    let assemble = |face: Value| run_transform_operator(OP, model.clone(), mixed(face));
    for (side, force) in [
        ("x_min", [60, 0, 0]),
        ("x_max", [-60, 0, 0]),
        ("y_min", [0, 120, 0]),
        ("z_min", [0, 0, 240]),
        ("z_max", [0, 0, -240]),
    ] {
        let p = assemble(json!({"side":side,"pressure_pa":120})).unwrap();
        let f = assemble(json!({"side":side,"total_force_n":force})).unwrap();
        for (a, b) in p["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .zip(f["nodes"].as_array().unwrap())
        {
            let loads = |n: &Value| ["load_x", "load_y", "load_z"].map(|k| n[k].as_f64().unwrap());
            near(loads(a), loads(b));
        }
    }
    for face in [
        json!({"side":"z_min"}),
        json!({"side":"z_min","pressure_pa":null}),
        json!({"side":"z_min","pressure_pa":120,"total_force_n":[0,0,240]}),
    ] {
        assert!(assemble(face).is_err());
    }
}

fn check_axial_field(nu: f64) {
    for (n, graded) in [(1, false), (2, false), (4, false), (2, true)] {
        let mut mesh = seed(n, graded);
        for node in mesh["nodes"].as_array_mut().unwrap() {
            for (flag, axis) in [("fix_x", "x"), ("fix_y", "y"), ("fix_z", "z")] {
                node[flag] = json!(node[if nu == 0.0 { "x" } else { axis }].as_f64() == Some(0.0));
            }
        }
        for element in mesh["elements"].as_array_mut().unwrap() {
            element["poisson_ratio"] = json!(nu);
        }
        let mut graph: Value = serde_json::from_str(GRAPH).unwrap();
        graph["nodes"][1]["config"] = json!({"faces":[{"side":"x_max","total_force_n":[350,0,0]}]});
        let run = run_workflow_graph(WorkflowGraphRunRequest {
            graph: serde_json::from_value(graph).unwrap(),
            input_artifacts: BTreeMap::from([("seed".into(), mesh)]),
        })
        .unwrap();
        let r: SolveSolidTetra3dResult =
            serde_json::from_value(run.artifacts["output.result"].clone()).unwrap();
        assert_eq!(r.nodes.len(), (n + 1).pow(3));
        assert_eq!(r.elements.len(), 6 * n.pow(3));
        for node in &r.nodes {
            let dy = node.uy + nu * node.y * 1e-8;
            let dz = node.uz + nu * node.z * 1e-8;
            assert!((node.ux - node.x * 1e-8).hypot(dy).hypot(dz) < 2e-16);
            if nu != 0.0 {
                assert!(dy.abs() <= nu * 1e-16 && dz.abs() <= nu * 0.5e-16);
                assert!(node.reaction_y.abs() < 350e-8 && node.reaction_z.abs() < 350e-8);
            }
        }
        for e in &r.elements {
            for error in [
                e.strain_x - 1e-8,
                e.strain_y + nu * 1e-8,
                e.strain_z + nu * 1e-8,
                e.gamma_xy,
                e.gamma_yz,
                e.gamma_zx,
            ] {
                assert!(
                    error.abs() <= 1e-16,
                    "element {}: strain error {error}",
                    e.id
                );
            }
            for error in [
                e.stress_x - 700.,
                e.stress_y,
                e.stress_z,
                e.shear_xy,
                e.shear_yz,
                e.shear_zx,
            ] {
                assert!(
                    error.abs() < 7e-6,
                    "element {}: stress error {error} Pa",
                    e.id
                );
            }
        }
        near(r.equilibrium.reaction_force, [-350., 0., 0.]);
        assert!((r.total_strain_energy - 3.5e-6).abs() < 3.5e-14);
    }
}

#[test]
fn balanced_shear_faces_reproduce_signed_engineering_shear_and_energy() {
    for (n, graded, sign) in [
        (1, false, 1.),
        (2, false, 1.),
        (4, false, 1.),
        (2, true, -1.),
    ] {
        let mut mesh = seed(n, graded);
        for e in mesh["elements"].as_array_mut().unwrap() {
            e["poisson_ratio"] = json!(0.30);
        }
        let mut graph: Value = serde_json::from_str(GRAPH).unwrap();
        graph["nodes"][1]["config"] = json!({"faces":[
          {"side":"x_min","total_force_n":[0,-350.*sign,0]}, {"side":"x_max","total_force_n":[0,350.*sign,0]},
          {"side":"y_min","total_force_n":[-700.*sign,0,0]}, {"side":"y_max","total_force_n":[700.*sign,0,0]}]});
        let run = run_workflow_graph(WorkflowGraphRunRequest {
            graph: serde_json::from_value(graph).unwrap(),
            input_artifacts: BTreeMap::from([("seed".into(), mesh)]),
        })
        .unwrap();
        let r: SolveSolidTetra3dResult =
            serde_json::from_value(run.artifacts["output.result"].clone()).unwrap();
        assert_eq!(r.nodes.len(), (n + 1).pow(3));
        assert_eq!(r.elements.len(), 6 * n.pow(3));
        for node in &r.nodes {
            assert!(
                (node.ux - sign * 2.6e-8 * node.y)
                    .hypot(node.uy)
                    .hypot(node.uz)
                    < 2.6e-16
            );
            near([node.reaction_x, node.reaction_y, node.reaction_z], [0.; 3]);
        }
        for e in &r.elements {
            for d in [
                e.shear_xy - sign * 700.,
                e.shear_yz,
                e.shear_zx,
                e.stress_x,
                e.stress_y,
                e.stress_z,
            ] {
                assert!(d.abs() < 7e-6, "shear stress field error: {d}");
            }
            for d in [
                e.gamma_xy - sign * 2.6e-8,
                e.gamma_yz,
                e.gamma_zx,
                e.strain_x,
                e.strain_y,
                e.strain_z,
            ] {
                assert!(d.abs() < 2.6e-16, "engineering strain field error: {d}");
            }
        }
        near(r.equilibrium.applied_force, [0.; 3]);
        assert!((r.total_strain_energy - 9.1e-6).abs() < 9.1e-14);
    }
}

#[test]
fn cantilever_reverses_deflection_and_scales_energy_quadratically() {
    let mut mesh = seed(4, false);
    for p in mesh["nodes"].as_array_mut().unwrap() {
        let fixed = p["x"].as_f64() == Some(0.0);
        for key in ["fix_x", "fix_y", "fix_z"] {
            p[key] = json!(fixed);
        }
    }
    for e in mesh["elements"].as_array_mut().unwrap() {
        e["poisson_ratio"] = json!(0.30);
    }
    let solve = |fz: f64| {
        let mut graph: Value = serde_json::from_str(GRAPH).unwrap();
        graph["nodes"][1]["config"] = json!({"faces":[{"side":"x_max","total_force_n":[0,0,fz]}]});
        let run = run_workflow_graph(WorkflowGraphRunRequest {
            graph: serde_json::from_value(graph).unwrap(),
            input_artifacts: BTreeMap::from([("seed".into(), mesh.clone())]),
        })
        .unwrap();
        let r: SolveSolidTetra3dResult =
            serde_json::from_value(run.artifacts["output.result"].clone()).unwrap();
        let mut work = 0.;
        let mut reaction_moment = [0.; 3];
        for (p, u) in r.input.nodes.iter().zip(&r.nodes) {
            assert_eq!(p.id, u.id);
            work += p.load_z * u.uz;
            moment(
                &mut reaction_moment,
                [p.x, p.y, p.z],
                [u.reaction_x, u.reaction_y, u.reaction_z],
            );
        }
        near(r.equilibrium.reaction_force, [0., 0., -fz]);
        near(reaction_moment, [-0.5 * fz, 2. * fz, 0.]);
        let tip = r
            .nodes
            .iter()
            .find(|p| (p.x, p.y, p.z) == (2., 0.5, 0.25))
            .unwrap()
            .uz;
        assert!(
            fz * tip > 0. && work > 0. && (r.total_strain_energy * 2. / work - 1.).abs() < 1e-8
        );
        (tip, r.total_strain_energy)
    };
    let (tip, energy) = solve(-350.);
    let (reverse, scaled) = solve(700.);
    assert!((reverse / tip + 2.).abs() < 1e-8 && (scaled / energy - 4.).abs() < 1e-8);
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
