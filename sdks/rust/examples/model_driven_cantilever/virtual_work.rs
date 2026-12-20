//! Two evaluations of the *same* reciprocal TET10 solution. This is not
//! a second mechanical solve or a three-dimensional conduction model.
use super::{FORCE, Geometry, Grade, L, ResultOf, modulus};
use serde_json::{Value, json};

type Vec3 = [f64; 3];
const EDGES: [(usize, usize); 6] = [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)];

pub(super) struct Sample {
    pub p: Vec3,
    pub d: Vec3,
    pub external: Vec3, // applied loads plus support reactions
}

fn sub(a: Vec3, b: Vec3) -> Vec3 {
    std::array::from_fn(|i| a[i] - b[i])
}

fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: Vec3, b: Vec3) -> Vec3 {
    std::array::from_fn(|i| {
        let (j, k) = ((i + 1) % 3, (i + 2) % 3);
        a[j] * b[k] - b[j] * a[k]
    })
}

// Exact integral of div(d) * (z + offset), where both fields are affine.
// <lambda_i lambda_j>_cell is (1 + delta_ij) / 20.
fn integrate(samples: [&Sample; 10], offset: f64) -> ResultOf<(f64, f64)> {
    let [a, b, c] = [1, 2, 3].map(|i| sub(samples[i].p, samples[0].p));
    let det = dot(a, cross(b, c));
    if !det.is_finite() || det == 0. {
        return Err("degenerate tetrahedron".into());
    }
    let [g1, g2, g3] = [cross(b, c), cross(c, a), cross(a, b)].map(|v| v.map(|x| x / det));
    let g0: Vec3 = std::array::from_fn(|i| -g1[i] - g2[i] - g3[i]);
    let g = [g0, g1, g2, g3];
    let d = samples.map(|s| sub(s.d, samples[0].d));
    let diag: [f64; 4] = std::array::from_fn(|i| dot(d[i], g[i]));
    let sum = diag.iter().sum::<f64>();
    let mut div = diag.map(|v| 4. * v - sum);
    for (i, (l, r)) in EDGES.into_iter().enumerate() {
        if (0..3).any(|axis| {
            (samples[i + 4].p[axis] - samples[l].p[axis].midpoint(samples[r].p[axis])).abs() > 1e-14
        }) {
            return Err("non-affine or reordered TET10 mid-edge node".into());
        }
        div[l] += 4. * dot(d[i + 4], g[r]);
        div[r] += 4. * dot(d[i + 4], g[l]);
    }
    let z: [f64; 4] = std::array::from_fn(|i| samples[i].p[2] + offset);
    let volume = det.abs() / 6.;
    let integral = volume / 20.
        * (div.iter().sum::<f64>() * z.iter().sum::<f64>()
            + (0..4).map(|i| div[i] * z[i]).sum::<f64>());
    Ok((volume, integral))
}

pub(super) fn project(
    geometry: Geometry,
    nu: f64,
    quarter: bool,
    seed: &Value,
    cells: &[Value],
    samples: &[Sample],
) -> ResultOf<Value> {
    let section = geometry.nominal;
    let [a, b, h] = geometry.dimensions();
    let (alpha, k) = match section.grade {
        Grade::A => (23e-6, 160.),
        Grade::B => (12e-6, 45.),
    };
    let kappa = alpha * 33_000. / (0.9 * k);
    let portion = if quarter { 0.25 } else { 1. };
    // Uniform heating contributes zero to the mean transverse deflection
    // by reflection. Do not apply the even thermal component to the odd subproblem.
    let offset = if quarter { 0. } else { h / 2. };
    let mut boundary = 0.;
    let mut uniform = 0.;
    for n in samples {
        let [x, y, z] = n.p;
        // Unconstrained compatible displacement with sym(grad u)=z I.
        boundary += dot(n.external, [x * z, y * z, (z * z - x * x - y * y) / 2.]);
        uniform += dot(n.external, n.p) * offset;
    }
    let mut vol = 0.;
    let mut integral = 0.;
    let corners = seed["nodes"].as_array().ok_or("missing corners")?;
    for (i, c) in corners.iter().enumerate() {
        let point = samples.get(i).ok_or("missing original corner")?.p;
        for (key, value) in ["x", "y", "z"].into_iter().zip(point) {
            let original = c[key].as_f64().ok_or("bad corner")?;
            if (value - original).abs() > 1e-14 {
                return Err("TET10 corner changed".into());
            }
        }
    }
    for (i, cell) in cells.iter().enumerate() {
        let idx = serde_json::from_value::<[usize; 10]>(cell.clone())?;
        if idx.iter().any(|&v| v >= samples.len())
            || ["node_a", "node_b", "node_c", "node_d"]
                .into_iter()
                .enumerate()
                .any(|(j, key)| seed["elements"][i][key] != idx[j])
        {
            return Err("unexpected TET10 connectivity".into());
        }
        let (dv, di) = integrate(idx.map(|id| &samples[id]), offset)?;
        vol += dv;
        integral += di;
    }
    let scale = kappa * 1e6 / (portion * FORCE);
    let mean = (boundary + uniform) * scale;
    let check = integral * modulus(section) / (1. - 2. * nu) * scale;
    let volume = (a + b) * L * h * portion / 2.;
    let gap = (mean - check).abs();
    if ![mean, check, vol].into_iter().all(f64::is_finite)
        || mean <= 0.
        || gap > 0.001
        || (vol / volume - 1.).abs() > 1e-10
    {
        return Err(format!(
            "thermal virtual work check: {mean} vs {check} um, {vol} vs {volume} m3"
        )
        .into());
    }
    Ok(json!({
        "thermal_mean_um":mean,"thermal_volume_um":check,
        "thermal_free_um":kappa*L*L*0.5e6,
        "thermal_uniform_um":uniform*scale,"thermal_work_gap_um":gap,
        "volume_m3":vol,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tetrahedron() -> [Sample; 10] {
        let vertices = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
        std::array::from_fn(|i| {
            let p = if i < 4 {
                vertices[i]
            } else {
                let (a, b) = EDGES[i - 4];
                std::array::from_fn(|j| (vertices[a][j] + vertices[b][j]) / 2.)
            };
            let [x, y, z] = p;
            Sample {
                p,
                d: [1. + x * z, 2. + y * z, 3. + (z * z - x * x - y * y) / 2.],
                external: [0.; 3],
            }
        })
    }

    #[test]
    fn integrates_quadratic_expansion_and_rejects_wrong_edge_order() {
        let mut nodes = tetrahedron();
        let (v, s) = integrate(nodes.each_ref(), 0.5).unwrap();
        assert!((v - 1. / 6.).abs() < 1e-14);
        // div d=3z; int(z^2)=1/60; int(z)=1/24.
        assert!((s - 3. * (1. / 60. + 0.5 / 24.)).abs() < 1e-14);
        nodes.swap(6, 7);
        assert!(integrate(nodes.each_ref(), 0.).is_err());
    }

    #[test]
    fn translations_and_infinitesimal_rotations_do_no_thermal_work() {
        let mut nodes = tetrahedron();
        for n in &mut nodes {
            let [x, y, z] = n.p;
            n.d = [y - z + 1., z - x - 2., x - y + 3.];
        }
        assert_eq!(integrate(nodes.each_ref(), 0.5).unwrap().1, 0.);
    }
}
