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
