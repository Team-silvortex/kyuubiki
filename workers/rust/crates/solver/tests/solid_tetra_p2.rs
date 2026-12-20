use kyuubiki_protocol::SolveSolidTetra3dRequest;
use kyuubiki_solver::solid_tetra_p2::{Boundary, solve};

fn patch() -> (SolveSolidTetra3dRequest, Vec<Boundary>) {
    let mut mesh: SolveSolidTetra3dRequest = serde_json::from_str(include_str!(
        "../../../../../sdks/rust/fixtures/solid-tetra-unloaded-box.json"
    ))
    .unwrap();
    for n in &mut mesh.nodes {
        n.fix_x = false;
        n.fix_y = false;
        n.fix_z = false;
    }
    let mut faces = Vec::new();
    for (axis, tris) in [
        (0, [[0, 2, 3], [0, 3, 1]]),
        (1, [[0, 1, 5], [0, 5, 4]]),
        (2, [[0, 4, 6], [0, 6, 2]]),
    ] {
        for vertices in tris {
            faces.push(Boundary {
                traction_pa: [0.; 3],
                vertices,
                fix: std::array::from_fn(|i| i == axis),
                pressure_pa: 0.,
            });
        }
    }
    for vertices in [[4, 6, 7], [4, 7, 5]] {
        faces.push(Boundary {
            traction_pa: [0.; 3],
            vertices,
            fix: [false; 3],
            pressure_pa: -700.,
        });
    }
    (mesh, faces)
}

#[test]
fn analytic_uniaxial_patch_recovers_poisson_contraction_and_energy() {
    let (mesh, mut faces) = patch();
    for reversed in [false, true] {
        if reversed {
            for f in &mut faces {
                f.vertices.swap(0, 2);
            }
        }
        let r = solve(mesh.clone(), &faces).unwrap();
        assert_eq!(r.nodes.len(), 27);
        assert_eq!(r.cells.len(), 6);
        let mut total = [0.; 3];
        for (i, n) in r.nodes.iter().enumerate() {
            for (a, factor) in [1., -0.27, -0.27].into_iter().enumerate() {
                assert!((n.displacement[a] - factor * n.position[a] * 1e-8).abs() < 1e-19);
                total[a] += n.reaction[a];
            }
            if i < 8 {
                assert_eq!(n.load, [0.; 3]);
            }
            if n.position == [2., 0.5, 0.25] {
                assert!((n.load[0] - 350. / 3.).abs() < 1e-12);
            }
        }
        assert!((total[0] + 350.).abs() < 1e-8 && total[1].abs() < 1e-8 && total[2].abs() < 1e-8);
        assert!((r.total_strain_energy / 3.5e-6 - 1.).abs() < 1e-10);
    }
}

#[test]
fn rejects_ambiguous_and_absent_faces() {
    let (mesh, faces) = patch();
    for (vertices, reason) in [
        ([7, 6, 4], "repeated face"),
        ([0, 4, 7], "interior face"),
        ([0, 1, 6], "not a mesh face"),
        ([0, 1, 80], "missing vertex"),
    ] {
        let mut invalid = faces.clone();
        invalid.push(Boundary {
            traction_pa: [0.; 3],
            vertices,
            fix: [false; 3],
            pressure_pa: 2.,
        });
        assert!(solve(mesh.clone(), &invalid).unwrap_err().contains(reason));
    }
    assert!(solve(mesh, &[]).unwrap_err().contains("rigid-body rank"));
}

#[test]
fn slender_tip_face_load_survives_midpoint_expansion_and_reordering() {
    // Regression: the expanded system stalled near free equation 4307 in PCG.
    // Use the box fixture only for its brick-to-tetrahedra connectivity.
    let (cell, _) = patch();
    let mut mesh = cell.clone();
    mesh.nodes.clear();
    mesh.elements.clear();
    let index = |i: usize, j: usize, k: usize| (i * 5 + j) * 3 + k;
    let (l, b, h, f) = (0.2, 0.014475, 0.004975, 3.3);
    let mut faces = vec![];
    for i in 0..=16 {
        for j in 0..=4 {
            for k in 0..=2 {
                let mut p = cell.nodes[1].clone();
                p.id = format!("n{}", index(i, j, k));
                p.x = i as f64 * l / 16.;
                p.y = (j as f64 / 4. - 0.5) * b;
                p.z = (k as f64 / 2. - 0.5) * h;
                mesh.nodes.push(p);
                if i == 16 || j == 4 || k == 2 {
                    continue;
                }
                let id = |v: usize| index(i + v / 4, j + (v / 2) % 2, k + v % 2);
                for mut e in cell.elements.iter().cloned() {
                    e.id = format!("e{}", mesh.elements.len());
                    e.youngs_modulus = 66.93e9;
                    e.poisson_ratio = 0.30;
                    e.node_a = id(e.node_a);
                    e.node_b = id(e.node_b);
                    e.node_c = id(e.node_c);
                    e.node_d = id(e.node_d);
                    mesh.elements.push(e);
                }
                if i == 0 || i == 15 {
                    let a = if i == 0 { 0 } else { 4 };
                    for vertices in [[a, a + 2, a + 3], [a, a + 3, a + 1]] {
                        faces.push(Boundary {
                            vertices: vertices.map(id),
                            fix: [i == 0; 3],
                            pressure_pa: 0.,
                            traction_pa: if i == 0 {
                                [0.; 3]
                            } else {
                                [0., 0., -f / (b * h)]
                            },
                        });
                    }
                }
            }
        }
    }
    let r = solve(mesh, &faces).unwrap();
    assert_eq!((r.nodes.len(), r.cells.len()), (33 * 9 * 5, 16 * 4 * 2 * 6));
    let (mut work, mut force, mut reaction, mut moment) = (0., 0., 0., 0.);
    for n in &r.nodes {
        force += n.load[2];
        work += n.load[2] * n.displacement[2];
        reaction += n.reaction[2];
        moment += n.position[2] * n.reaction[0];
        if n.position[0] == 0. {
            assert_eq!(n.displacement, [0.; 3]);
        }
    }
    assert!((force + f).abs() < 1e-12);
    assert!((reaction / f - 1.).abs() < 1e-6);
    assert!((moment / (f * l) + 1.).abs() < 1e-6);
    assert!((2. * r.total_strain_energy / work - 1.).abs() < 1e-6);
    // Specific to this mesh, not a convergence tolerance or a beam identity.
    assert!(
        (work / f * 1e6 - 873.75261).abs() < 0.002,
        "{} um",
        work / f * 1e6
    );
}
