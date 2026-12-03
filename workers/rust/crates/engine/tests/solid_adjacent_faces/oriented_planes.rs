use super::*;

// An orthogonal rotation with no coordinate-aligned column. Translation must affect only positions.
fn rotate([x, y, z]: [f64; 3]) -> [f64; 3] {
    [
        (x + 8. * y + 4. * z) / 9.,
        (8. * x + y - 4. * z) / 9.,
        (-4. * x + 4. * y - 7. * z) / 9.,
    ]
}
fn selector(n: [f64; 3]) -> Value {
    json!({"outward_normal":n,"tolerance_m":1e-10})
}
fn solve(mesh: Value, faces: Value) -> SolveSolidTetra3dResult {
    let mut graph: Value = serde_json::from_str(GRAPH).unwrap();
    graph["nodes"][1]["config"] = json!({"faces":faces});
    let run = run_workflow_graph(WorkflowGraphRunRequest {
        graph: serde_json::from_value(graph).unwrap(),
        input_artifacts: BTreeMap::from([("seed".into(), mesh)]),
    })
    .unwrap();
    serde_json::from_value(run.artifacts["output.result"].clone()).unwrap()
}

#[test]
fn rotating_a_clamped_loaded_mesh_rotates_forces_moments_reactions_and_displacements() {
    for (n, graded, p) in [(1, false, 700.), (2, true, -700.), (4, false, 700.)] {
        let mut mesh = seed(n, graded);
        for v in mesh["nodes"].as_array_mut().unwrap() {
            let fixed = v["x"] == 0.;
            for key in ["fix_x", "fix_y", "fix_z"] {
                v[key] = json!(fixed);
            }
        }
        let fz = 12.;
        let reference = solve(
            mesh.clone(),
            json!([{"side":"x_max","pressure_pa":p},
            {"side":"y_max","total_force_n":[0,0,fz]}]),
        );
        let translate = [3., -5., 7.];
        for v in mesh["nodes"].as_array_mut().unwrap() {
            let r = rotate(["x", "y", "z"].map(|k| v[k].as_f64().unwrap()));
            for (i, key) in ["x", "y", "z"].iter().enumerate() {
                v[key] = json!(r[i] + translate[i]);
            }
        }
        let result = solve(
            mesh,
            json!([{"side":selector(rotate([0.,2.,0.])),"total_force_n":rotate([0.,0.,fz])},
            {"side":selector(rotate([7.,0.,0.])),"pressure_pa":p}]),
        );
        let mut load_m = [0.; 3];
        let mut reaction_m = [0.; 3];
        for (((input, output), i0), o0) in result
            .input
            .nodes
            .iter()
            .zip(&result.nodes)
            .zip(&reference.input.nodes)
            .zip(&reference.nodes)
        {
            assert_eq!((&input.id, &output.id), (&i0.id, &o0.id));
            let position = [
                input.x - translate[0],
                input.y - translate[1],
                input.z - translate[2],
            ];
            let load = [input.load_x, input.load_y, input.load_z];
            let reaction = [output.reaction_x, output.reaction_y, output.reaction_z];
            near(load, rotate([i0.load_x, i0.load_y, i0.load_z]));
            near(
                reaction,
                rotate([o0.reaction_x, o0.reaction_y, o0.reaction_z]),
            );
            let u = rotate([o0.ux, o0.uy, o0.uz]);
            for (a, b) in [output.ux, output.uy, output.uz].into_iter().zip(u) {
                assert!((a - b).abs() < 1e-8 * reference.max_displacement);
            }
            moment(&mut load_m, position, load);
            moment(&mut reaction_m, position, reaction);
        }
        let force = rotate([-p / 2., 0., fz]);
        let torque = rotate([fz, -p / 8. - fz, p / 4.]);
        near(result.equilibrium.applied_force, force);
        near(result.equilibrium.reaction_force, force.map(|v| -v));
        near(load_m, torque);
        near(reaction_m, torque.map(|v| -v));
        assert!((result.total_strain_energy / reference.total_strain_energy - 1.).abs() < 1e-8);
    }
}

#[test]
fn ambiguous_empty_and_overlapping_selections_do_not_return_partial_loads() {
    let mesh = seed(2, false);
    let pressure = |s: Value| json!({"side":s,"pressure_pa":1});
    for (side, reason) in [
        (selector([0.; 3]), "zero outward normal"),
        (selector([1., 1., 0.]), "no exterior triangles"),
        (
            json!({"outward_normal":[1,0,0],"tolerance_m":1.1}),
            "tolerance",
        ),
        (
            json!({"outward_normal":[1,1,1],"tolerance_m":0}),
            "positive tolerance_m",
        ),
        (
            json!({"outward_normal":[1,1,1],"tolerance_m":1e-30}),
            "precision",
        ),
    ] {
        let err = run_transform_operator(OP, mesh.clone(), json!({"faces":[pressure(side)]}))
            .unwrap_err();
        assert!(err.contains(reason), "{err}");
    }
    let both = json!({"faces":[pressure(json!("x_max")),pressure(selector([1.,0.,0.]))]});
    assert!(
        run_transform_operator(OP, mesh, both)
            .unwrap_err()
            .contains("overlapping")
    );
}
