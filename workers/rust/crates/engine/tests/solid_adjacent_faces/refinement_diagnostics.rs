use super::SolveSolidTetra3dResult as Solid;
use kyuubiki_protocol::SolidTetra3dNodeResult as Node;
use serde_json::json;

type Vec3 = [f64; 3];

pub(super) fn pos(n: &Node) -> Vec3 {
    [n.x, n.y, n.z]
}
pub(super) fn u(n: &Node) -> Vec3 {
    [n.ux, n.uy, n.uz]
}
pub(super) fn norm(v: Vec3) -> f64 {
    v[0].hypot(v[1]).hypot(v[2])
}
fn nm(v: Vec3) -> Vec3 {
    v.map(|x| x * 1e9)
}
fn peak(mesh: &Solid) -> &Node {
    let p = mesh
        .nodes
        .iter()
        .max_by(|a, b| norm(u(a)).total_cmp(&norm(u(b))))
        .unwrap();
    assert!((norm(u(p)) / mesh.max_displacement - 1.).abs() < 1e-12);
    p
}
fn probe(mesh: &Solid, target: Vec3) -> (Vec3, &'static str) {
    if let Some(n) = mesh.nodes.iter().find(|n| pos(n) == target) {
        return (u(n), "node");
    }
    // On partially refined grids the probe may still be an actual edge midpoint.
    // Never interpolate between arbitrary nearby vertices.
    let mut found = None;
    for e in &mesh.input.elements {
        let ids = [e.node_a, e.node_b, e.node_c, e.node_d];
        for (i, &a) in ids.iter().enumerate() {
            for &b in &ids[i + 1..] {
                let (a, b) = (&mesh.nodes[a], &mesh.nodes[b]);
                if std::array::from_fn(|k| 0.5 * (pos(a)[k] + pos(b)[k])) == target {
                    let v: Vec3 = std::array::from_fn(|k| 0.5 * (u(a)[k] + u(b)[k]));
                    if let Some(prev) = found {
                        assert_eq!(v, prev);
                    }
                    found = Some(v);
                }
            }
        }
    }
    (
        found.expect("probe not on an actual coarse edge"),
        "edge_midpoint",
    )
}

pub(super) fn report(
    s: &Solid,
    [axial, bottom]: &[Solid; 2],
    previous: Option<&Solid>,
    grid: [usize; 3],
) {
    for (axis, length) in [2., 1., 0.5].into_iter().enumerate() {
        let mut coordinates: Vec<_> = s.nodes.iter().map(|n| pos(n)[axis]).collect();
        coordinates.sort_by(f64::total_cmp);
        coordinates.dedup();
        let expected: Vec<_> = (0..=grid[axis])
            .map(|i| i as f64 * length / grid[axis] as f64)
            .collect();
        assert_eq!(coordinates, expected, "wrong subdivisions on axis {axis}");
    }
    super::near(s.equilibrium.applied_force, [-350., 0., -24.]);
    super::near(s.equilibrium.reaction_force, [350., 0., 24.]);
    let (mut m, mut rm) = ([0.; 3], [0.; 3]);
    let p = peak(s);
    let up = u(p);
    let probe_at = |point| {
        let (v, method) = probe(s, point);
        json!({"u_nm":nm(v),"norm_nm":norm(v)*1e9,"method":method})
    };
    let mut work = 0.;
    for (((n, f), a), b) in s
        .nodes
        .iter()
        .zip(&s.input.nodes)
        .zip(&axial.nodes)
        .zip(&bottom.nodes)
    {
        assert_eq!((&n.id, pos(n)), (&a.id, pos(a)));
        assert_eq!((&n.id, pos(n)), (&b.id, pos(b)));
        assert_eq!(&n.id, &f.id);
        assert_eq!([f.fix_x, f.fix_y, f.fix_z], [f.x == 0.; 3]);
        super::moment(&mut m, pos(n), [f.load_x, f.load_y, f.load_z]);
        super::moment(&mut rm, pos(n), [n.reaction_x, n.reaction_y, n.reaction_z]);
        work += f.load_x * n.ux + f.load_y * n.uy + f.load_z * n.uz;
        let residual = std::array::from_fn(|k| u(n)[k] - u(a)[k] - u(b)[k]);
        assert!(
            norm(residual) < 1e-9 * s.max_displacement,
            "load superposition failed"
        );
    }
    super::near(m, [-12., -63.5, 175.]);
    super::near(rm, [12., 63.5, -175.]);
    assert!(
        s.input
            .elements
            .iter()
            .all(|e| e.youngs_modulus == 7e10 && e.poisson_ratio == 0.27)
    );
    let integrated: f64 = s
        .elements
        .iter()
        .map(|e| e.volume * e.strain_energy_density)
        .sum();
    assert!((work / (2. * s.total_strain_energy) - 1.).abs() < 1e-9);
    assert!((integrated / s.total_strain_energy - 1.).abs() < 1e-9);
    let inherited=previous.map(|old| {
        let old_winner=peak(old);
        let now=probe(s,pos(old_winner)).0;
        let best_old_site=old.nodes.iter().map(|node|norm(probe(s,pos(node)).0)).fold(0.,f64::max);
        json!({"old_winner_now_nm":norm(now)*1e9,"old_site_gain_nm":(best_old_site-old.max_displacement)*1e9,
               "new_site_gain_nm":(s.max_displacement-best_old_site)*1e9})
    });
    let at_peak = |mesh: &Solid| nm(probe(mesh, pos(p)).0);
    println!(
        "{}={}",
        if grid[0] == grid[1] && grid[1] == grid[2] {
            "solid-refinement"
        } else {
            "solid-direction"
        },
        json!({
            "grid":grid,"nodes":s.nodes.len(),"center":probe_at([1.,0.5,0.25]),"end_center":probe_at([2.,0.5,0.25]),
            "B":probe_at([2.,0.,0.]),"B_uz_nm":probe(s,[2.,0.,0.]).0[2]*1e9,"B_bottom_uz_nm":probe(bottom,[2.,0.,0.]).0[2]*1e9,
            "peak_xyz_m":pos(p),"peak_node":p.id,"peak_nm":norm(up)*1e9,"peak_u_nm":nm(up),
            "peak_ties":s.nodes.iter().filter(|n|(norm(u(n))-s.max_displacement).abs()<1e-10*s.max_displacement).count(),
            "energy_uJ":s.total_strain_energy*1e6,"axial_only_energy_uJ":axial.total_strain_energy*1e6,
            "bottom_only_energy_uJ":bottom.total_strain_energy*1e6,
            "axial_only_at_peak_nm":at_peak(axial),"bottom_only_at_peak_nm":at_peak(bottom),"inherited":inherited
        })
    );
}
