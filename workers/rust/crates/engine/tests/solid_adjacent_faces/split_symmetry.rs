use super::refinement_diagnostics::{norm, pos, u};
use super::{SolveSolidTetra3dResult as Solid, moment, near};
use serde_json::json;

fn index(mesh: &Solid, point: [f64; 3]) -> usize {
    mesh.nodes
        .iter()
        .position(|n| pos(n) == point)
        .expect("probe or reflected node is absent")
}

fn reflected_fields(a: &Solid, b: &Solid) {
    let reflect = |[x, y, z]: [f64; 3]| [x, -y, z];
    for (i, n) in a.nodes.iter().enumerate() {
        let j = index(b, [n.x, 1. - n.y, n.z]);
        let m = &b.nodes[j];
        let (p, q) = (&a.input.nodes[i], &b.input.nodes[j]);
        assert_eq!(n.id, p.id);
        assert_eq!(m.id, q.id);
        assert_eq!([p.fix_x, p.fix_y, p.fix_z], [q.fix_x, q.fix_y, q.fix_z]);
        near(
            [q.load_x, q.load_y, q.load_z],
            reflect([p.load_x, p.load_y, p.load_z]),
        );
        near(
            [m.reaction_x, m.reaction_y, m.reaction_z],
            reflect([n.reaction_x, n.reaction_y, n.reaction_z]),
        );
        let expected = reflect(u(n));
        assert!(
            norm(std::array::from_fn(|k| u(m)[k] - expected[k])) < 1e-9 * a.max_displacement,
            "displacement at {:?} is not the reflected field",
            pos(m)
        );
    }
    assert!((b.total_strain_energy / a.total_strain_energy - 1.).abs() < 1e-9);
}

fn measure(mesh: &Solid) -> serde_json::Value {
    near(mesh.equilibrium.applied_force, [-350., 0., -24.]);
    near(mesh.equilibrium.reaction_force, [350., 0., 24.]);
    let (mut applied, mut reacted) = ([0.; 3], [0.; 3]);
    let mut work = 0.;
    for (p, n) in mesh.input.nodes.iter().zip(&mesh.nodes) {
        let f = [p.load_x, p.load_y, p.load_z];
        moment(&mut applied, pos(n), f);
        moment(
            &mut reacted,
            pos(n),
            [n.reaction_x, n.reaction_y, n.reaction_z],
        );
        work += p.load_x * n.ux + p.load_y * n.uy + p.load_z * n.uz;
    }
    near(applied, [-12., -63.5, 175.]);
    near(reacted, [12., 63.5, -175.]);
    assert!((0.5 * work / mesh.total_strain_energy - 1.).abs() < 1e-9);
    let at = |p| u(&mesh.nodes[index(mesh, p)]);
    let end = at([2., 0.5, 0.25]);
    let peaks: Vec<_> = mesh
        .nodes
        .iter()
        .filter(|n| (norm(u(n)) / mesh.max_displacement - 1.).abs() < 1e-9)
        .map(pos)
        .collect();
    json!({
            "B_nm":norm(at([2.,0.,0.]))*1e9,"opposite_nm":norm(at([2.,1.,0.]))*1e9,
            "bottom_mid_nm":norm(at([2.,0.5,0.]))*1e9,
            "center_uy_nm":end[1]*1e9,"center_uz_nm":end[2]*1e9,"center_norm_nm":norm(end)*1e9,
            "peak_nm":mesh.max_displacement*1e9,"peak_sites_m":peaks,
            "energy_uJ":mesh.total_strain_energy*1e6})
}

pub(super) fn report_grid(mesh: &Solid, grid: [usize; 3]) {
    // The width-only and thickness-only branches have identical node/element counts.
    for (axis, (&cells, extent)) in grid.iter().zip([2., 1., 0.5]).enumerate() {
        let mut levels: Vec<_> = mesh.nodes.iter().map(|n| pos(n)[axis]).collect();
        levels.sort_by(f64::total_cmp);
        levels.dedup();
        assert_eq!(
            levels,
            (0..=cells)
                .map(|i| extent * i as f64 / cells as f64)
                .collect::<Vec<_>>()
        );
    }
    reflected_fields(mesh, mesh);
    let mut row = measure(mesh);
    row["grid"] = json!(grid);
    let series = match grid {
        [_, 2, 2] => "length",
        [4, 4, 2] | [4, 2, 4] => "transverse",
        [8, 2, 4] => "combined",
        [8, 4, 4] => "width",
        _ => panic!("unexpected grid in fixed refinement study: {grid:?}"),
    };
    println!("solid-symmetric-{series}={row}");
}

pub(super) fn check(reference: &Solid, mirror: &Solid, symmetric: &Solid) {
    reflected_fields(reference, mirror);
    for (variant, mesh) in [
        ("reference", reference),
        ("mirror_y", mirror),
        ("symmetric_y", symmetric),
    ] {
        let mut row = measure(mesh);
        row["variant"] = json!(variant);
        println!("solid-width-split={row}");
    }
}
