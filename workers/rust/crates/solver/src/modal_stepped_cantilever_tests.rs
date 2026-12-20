use super::*;
use kyuubiki_protocol::{Frame2dNodeInput, ModalFrame2dElementInput};

fn stepped(n: usize, root: f64, tip: f64, depth: f64) -> SolveModalFrame2dRequest {
    let h = depth / 1e6;
    let nodes = (0..=n)
        .map(|i| Frame2dNodeInput {
            id: format!("n{i}"),
            x: i as f64 / (5 * n) as f64,
            y: 0.,
            fix_x: i == 0,
            fix_y: i == 0,
            fix_rz: i == 0,
            load_x: 0.,
            load_y: 0.,
            moment_z: 0.,
        })
        .collect();
    let elements = (0..n)
        .map(|i| {
            let b = if i < n / 2 { root } else { tip };
            let area = b * 1e-6 * h;
            ModalFrame2dElementInput {
                id: format!("e{i}"),
                node_i: i,
                node_j: i + 1,
                area,
                youngs_modulus: (69. - 0.03 * 69.) * 1e9,
                moment_of_inertia: area * h * h / 12.,
                section_modulus: area * h / 6.,
                density: 2700.,
            }
        })
        .collect();
    SolveModalFrame2dRequest {
        nodes,
        elements,
        mode_count: Some(1),
    }
}

#[test]
fn stepped_cantilever_stalled_inverse_search() {
    // Two-zone continuous Euler-Bernoulli determinant; see scripts/lib/coupled_cantilever.py.
    let continuous = 85.7437741346415;
    let mut previous = f64::INFINITY;
    for n in [32, 64, 128] {
        let input = stepped(n, 12225., 11975., 4225.);
        let output = solve_modal_frame_2d(&input).unwrap();
        let error = (output.min_frequency_hz / continuous - 1.).abs();
        assert!(
            error < previous * 0.3 && error < 1.2 / (n * n) as f64,
            "{n}: {error}"
        );
        previous = error;
    }
}

#[test]
fn width_corner_losses_do_not_recur_on_either_material() {
    for (root, tip, h, e, de, rho, reference) in [
        (12275., 11975., 4225., 69., 0.03, 2700., 85.90078756142925),
        (16725., 16725., 4475., 200., 0.05, 7800., 89.19547208462933),
        (10775., 10775., 4475., 200., 0.05, 7800., 89.19547208462933),
        (14225., 13975., 4225., 69., 0.03, 2700., 85.63116407126607),
        (11975., 11975., 4225., 69., 0.03, 2700., 84.95237274589064),
        (14025., 13975., 4225., 69., 0.03, 2700., 85.08875844059672),
        (10975., 10775., 4475., 200., 0.05, 7800., 89.93479550627353),
    ] {
        let mut input = stepped(128, root, tip, h);
        for element in &mut input.elements {
            element.youngs_modulus = (e - e * de) * 1e9;
            element.density = rho;
        }
        let output =
            solve_modal_frame_2d(&input).unwrap_or_else(|err| panic!("{root}/{tip}/{h}: {err}"));
        assert!((output.min_frequency_hz / reference - 1.).abs() < 7e-5);
    }
}
