use super::*;
#[path = "native_quadratic.rs"]
mod native_quadratic;
#[path = "refinement_diagnostics.rs"]
mod refinement_diagnostics;
#[path = "split_symmetry.rs"]
mod split_symmetry;

#[derive(serde::Deserialize)]
struct DirectionalExports {
    directions: [WorkflowGraphRunRequest; 7],
    mirror_y: WorkflowGraphRunRequest,
    symmetric_y: [WorkflowGraphRunRequest; 7],
    quadratic: [WorkflowGraphRunRequest; 2],
}

fn exported_jobs(variable: &str) -> [WorkflowGraphRunRequest; 3] {
    #[derive(serde::Deserialize)]
    struct Export {
        format: String,
        jobs: [WorkflowGraphRunRequest; 3],
    }
    let path = std::env::var_os(variable).expect("browser download path is required");
    let plan: Export = serde_json::from_reader(std::fs::File::open(path).unwrap()).unwrap();
    assert_eq!(plan.format, "kyuubiki.solid-refinement-jobs/v1");
    plan.jobs
}

#[test]
#[ignore = "receives a submitted Workbench job from the presentation regression"]
fn browser_tet10_receipt() {
    let path = std::env::var_os("KYUUBIKI_TEST_SOLID_JOB").unwrap();
    let request = serde_json::from_reader(std::fs::File::open(path).unwrap()).unwrap();
    println!("tet10-receipt={}", native_quadratic::run(request));
}

fn solve_export(
    request: WorkflowGraphRunRequest,
    [nx, ny, nz]: [usize; 3],
) -> SolveSolidTetra3dResult {
    assert_eq!(request.graph.id, "workflow.solid-tetra-adjacent-faces");
    let run = run_workflow_graph(request).unwrap();
    assert!(run.failed_nodes.is_empty() && run.skipped_nodes.is_empty());
    let result: SolveSolidTetra3dResult =
        serde_json::from_value(run.artifacts["output.result"].clone()).unwrap();
    assert_eq!(result.input.nodes.len(), (nx + 1) * (ny + 1) * (nz + 1));
    assert_eq!(result.nodes.len(), result.input.nodes.len());
    assert_eq!(result.elements.len(), 6 * nx * ny * nz);
    assert_eq!(
        result
            .input
            .nodes
            .iter()
            .filter(|p| p.fix_x && p.fix_y && p.fix_z)
            .count(),
        (ny + 1) * (nz + 1)
    );
    result
}

fn separate_loads(job: &WorkflowGraphRunRequest, grid: [usize; 3]) -> [SolveSolidTetra3dResult; 2] {
    ["x_max", "z_min"].map(|side| {
        let mut single = job.clone();
        let bridge = single
            .graph
            .nodes
            .iter_mut()
            .find(|node| node.operator_id.as_deref() == Some(OP))
            .unwrap();
        let faces = bridge.config.as_mut().unwrap()["faces"]
            .as_array_mut()
            .unwrap();
        assert_eq!(faces.len(), 2);
        faces.retain(|face| face["side"] == side);
        assert_eq!(faces.len(), 1);
        solve_export(single, grid)
    })
}

fn rotate([x, y, z]: [f64; 3]) -> [f64; 3] {
    let c = 3.0_f64.sqrt() / 2.;
    [c * x - 0.5 * y, 0.5 * x + c * y, z]
}

#[test]
#[ignore = "invoked by the Workbench browser test with two actual downloads"]
fn browser_downloads_solve_in_both_orientations() {
    let baseline = exported_jobs("KYUUBIKI_TEST_SOLID_ORIGINAL");
    for (job, n) in exported_jobs("KYUUBIKI_TEST_SOLID_P2")
        .into_iter()
        .zip([1, 2, 4])
    {
        let r = native_quadratic::run(job);
        assert_eq!(
            r["nodes"].as_array().unwrap().len(),
            (2 * n + 1usize).pow(3)
        );
        assert!(
            r["elements"]
                .as_array()
                .unwrap()
                .iter()
                .all(|c| c.as_array().unwrap().len() == 10)
        );
    }
    let rotated = exported_jobs("KYUUBIKI_TEST_SOLID_ROTATED");
    let path = std::env::var_os("KYUUBIKI_TEST_SOLID_DIRECTIONS")
        .expect("directional job handoff required");
    let DirectionalExports {
        directions,
        mirror_y,
        symmetric_y,
        quadratic,
    } = serde_json::from_reader(std::fs::File::open(path).unwrap()).unwrap();
    for (job, dims) in quadratic.into_iter().zip([[8, 2, 4], [8, 4, 4]]) {
        native_quadratic::check(job, dims);
    }
    let mut directions = directions.into_iter();
    let mut split_jobs = Some((mirror_y, symmetric_y));
    // 700 Pa over x_max (0.5 m²); -12 Pa over z_min (2 m²). Moments about the model origin.
    let expected_force = [-350., 0., -24.];
    let expected_moment = [-12., -63.5, 175.];
    let mut previous = None;
    for ((a, b), n) in baseline.into_iter().zip(rotated).zip([1, 2, 4]) {
        let graph = a.graph.clone();
        let controls = separate_loads(&a, [n; 3]);
        let a = solve_export(a, [n; 3]);
        let b = solve_export(b, [n; 3]);
        for (result, f, m) in [
            (&a, expected_force, expected_moment),
            (&b, rotate(expected_force), rotate(expected_moment)),
        ] {
            near(result.equilibrium.applied_force, f);
            near(result.equilibrium.reaction_force, f.map(|v| -v));
            let (mut applied, mut reacted) = ([0.; 3], [0.; 3]);
            for (p, node) in result.input.nodes.iter().zip(&result.nodes) {
                assert_eq!(p.id, node.id);
                moment(
                    &mut applied,
                    [p.x, p.y, p.z],
                    [p.load_x, p.load_y, p.load_z],
                );
                moment(
                    &mut reacted,
                    [p.x, p.y, p.z],
                    [node.reaction_x, node.reaction_y, node.reaction_z],
                );
            }
            near(applied, m);
            near(reacted, m.map(|v| -v));
        }
        assert!(a.max_displacement > 0. && a.total_strain_energy > 0.);
        let mut max_du = 0.0_f64;
        for (original, turned) in a.nodes.iter().zip(&b.nodes) {
            assert_eq!(original.id, turned.id);
            near(
                [turned.reaction_x, turned.reaction_y, turned.reaction_z],
                rotate([
                    original.reaction_x,
                    original.reaction_y,
                    original.reaction_z,
                ]),
            );
            for (x, y) in [turned.ux, turned.uy, turned.uz].into_iter().zip(rotate([
                original.ux,
                original.uy,
                original.uz,
            ])) {
                let delta = (x - y).abs();
                assert!(delta < 1e-8 * a.max_displacement);
                max_du = max_du.max(delta);
            }
        }
        let energy_delta = (b.total_strain_energy / a.total_strain_energy - 1.).abs();
        assert!(energy_delta < 1e-8);
        refinement_diagnostics::report(&a, &controls, previous.as_ref(), [n; 3]);
        let branches: &[[usize; 3]] = match n {
            1 => &[[2, 1, 1], [1, 2, 1], [1, 1, 2]],
            2 => &[[4, 2, 2], [2, 4, 2], [2, 2, 4], [8, 2, 2]],
            _ => &[],
        };
        let mut length_parent = None;
        for &grid in branches {
            let job = directions.next().unwrap();
            assert_eq!(job.graph, graph, "only the unloaded mesh should differ");
            let single = separate_loads(&job, grid);
            let full = solve_export(job, grid);
            let parent = if grid == [8, 2, 2] {
                length_parent.as_ref().unwrap()
            } else {
                &a
            };
            refinement_diagnostics::report(&full, &single, Some(parent), grid);
            if grid == [8, 2, 2] {
                let (mirror_job, symmetric_jobs) = split_jobs.take().unwrap();
                assert_eq!(mirror_job.graph, graph);
                let mirror = solve_export(mirror_job, grid);
                let grids = [
                    [2, 2, 2],
                    [4, 2, 2],
                    [8, 2, 2],
                    [4, 4, 2],
                    [4, 2, 4],
                    [8, 2, 4],
                    [8, 4, 4],
                ];
                for (dimensions, job) in grids.into_iter().zip(symmetric_jobs) {
                    assert_eq!(job.graph, graph);
                    let symmetric = solve_export(job, dimensions);
                    split_symmetry::report_grid(&symmetric, dimensions);
                    if matches!(dimensions, [4 | 8, 2, 2 | 4] | [8, 4, 4]) {
                        if let Some(dir) = std::env::var_os("KYUUBIKI_TEST_SOLID_REFERENCE_DIR")
                            .filter(|path| !path.is_empty())
                        {
                            let [nx, ny, nz] = dimensions;
                            let path = std::path::PathBuf::from(dir)
                                .join(format!("native-{nx}x{ny}x{nz}.json"));
                            serde_json::to_writer(std::fs::File::create(path).unwrap(), &symmetric)
                                .unwrap();
                        }
                    }
                    if dimensions == grid {
                        split_symmetry::check(&full, &mirror, &symmetric);
                    }
                }
            }
            if grid == [4, 2, 2] {
                length_parent = Some(full);
            }
        }
        println!(
            "grid={} peak_m={:.6e} max_rotated_component_error_m={:.2e} relative_energy_error={:.2e}",
            b.nodes.len(),
            b.max_displacement,
            max_du,
            energy_delta
        );
        previous = Some(a);
    }
    assert!(directions.next().is_none());
    assert!(split_jobs.is_none());
}
