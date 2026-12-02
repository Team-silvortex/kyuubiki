use kyuubiki_protocol::{
    PlaneNodeInput, PlaneNodeResult, PlaneQuadElementInput, PlaneQuadElementResult,
    PlaneTriangleElementInput, PlaneTriangleElementResult, SolvePlaneQuad2dRequest,
    SolvePlaneQuad2dResult, SolvePlaneTriangle2dRequest, SolvePlaneTriangle2dResult,
};
use kyuubiki_solver::{solve_plane_quad_2d, solve_plane_triangle_2d};

#[test]
fn pin_and_roller_reactions_balance_eccentric_loads_including_load_on_support() {
    let mut tri = triangle_patch();
    tri.nodes[0].load_x = 2.0;
    tri.nodes[0].load_y = -7.0;
    tri.nodes[2].load_x = 3.0;
    tri.nodes[2].load_y = -4.0;
    tri.nodes[3].fix_x = false;
    tri.nodes[3].load_y = -6.0;
    let mut quad = quad_patch();
    quad.nodes = tri.nodes.clone();
    for nodes in [
        solve_plane_quad_2d(&quad).unwrap().nodes,
        solve_plane_triangle_2d(&tri).unwrap().nodes,
    ] {
        // Moments about the pin give Ry(roller) = 4 + 3; total applied Fy = -17.
        assert_close(nodes[0].reaction_x.unwrap(), -5.0, 1e-11);
        assert_close(nodes[0].reaction_y.unwrap(), 10.0, 1e-11);
        assert_close(nodes[1].reaction_y.unwrap(), 7.0, 1e-11);
        assert!(nodes[1].reaction_x.is_none());
        assert!(
            nodes[2..]
                .iter()
                .all(|n| n.reaction_x.is_none() && n.reaction_y.is_none())
        );
    }
}

#[test]
fn plane_triangle_2d_matches_retained_patch_stiffness_reference() {
    let result = solve_plane_triangle_2d(&triangle_patch()).expect("triangle patch should solve");

    assert_close(result.nodes[0].ux, 0.0, 1.0e-12);
    assert_close(result.nodes[0].uy, 0.0, 1.0e-12);
    assert_close(result.nodes[1].uy, 0.0, 1.0e-12);
    assert_close(result.nodes[3].ux, 0.0, 1.0e-12);
    assert_close(result.nodes[2].ux, 4.714_285_714_285_715e-7, 1.0e-12);
    assert_close(result.nodes[2].uy, -1.428_571_428_571_429e-6, 1.0e-12);
    assert_close(result.max_displacement, 1.504_347_441_414_315e-6, 1.0e-12);
    assert_close(result.max_stress, 100_000.0, 1.0e-10);

    let mut expected_total_energy = 0.0;
    for (element, input) in result.elements.iter().zip(result.input.elements.iter()) {
        assert_close(element.area, 0.5, 1.0e-12);
        assert_planar_metrics(
            element.stress_x,
            element.stress_y,
            element.tau_xy,
            element.principal_stress_1,
            element.principal_stress_2,
            element.max_in_plane_shear,
            element.von_mises,
        );
        let expected_density = 0.5
            * ((element.stress_x * element.strain_x)
                + (element.stress_y * element.strain_y)
                + (element.tau_xy * element.gamma_xy));
        assert_close(element.strain_energy_density, expected_density, 1.0e-12);
        expected_total_energy += expected_density * element.area * input.thickness;
    }
    assert_close(result.elements[0].von_mises, 100_000.0, 1.0e-10);
    assert_close(result.total_strain_energy, expected_total_energy, 1.0e-12);
    assert_external_work_energy(
        &result.input.nodes,
        &result.nodes,
        result.total_strain_energy,
    );
    assert_close(
        result.max_strain_energy_density,
        result
            .elements
            .iter()
            .map(|element| element.strain_energy_density.abs())
            .fold(0.0_f64, f64::max),
        1.0e-12,
    );
    assert_triangle_summary(&result);
}

#[test]
fn plane_quad_2d_matches_retained_isoparametric_patch_reference() {
    let result = solve_plane_quad_2d(&quad_patch()).expect("quad patch should solve");

    assert_close(result.nodes[0].ux, 0.0, 1.0e-12);
    assert_close(result.nodes[0].uy, 0.0, 1.0e-12);
    assert_close(result.nodes[1].uy, 0.0, 1.0e-12);
    assert_close(result.nodes[3].ux, 0.0, 1.0e-12);
    assert_close(result.nodes[2].ux, 2.933_081_793_737_531_6e-7, 1.0e-12);
    assert_close(result.nodes[2].uy, -4.990_545_580_709_515e-7, 1.0e-12);
    assert_close(result.max_displacement, 5.788_653_902_410_632e-7, 1.0e-12);
    assert_close(result.max_stress, 126_908.641_752_536_4, 1.0e-10);

    let element = &result.elements[0];
    assert_close(element.area, 0.8, 1.0e-12);
    assert_close(element.stress_x, 12_500.0, 1.0e-10);
    assert_close(element.stress_y, -120_000.0, 1.0e-10);
    assert_close(element.tau_xy, 4_064.207_650_273_220_7, 1.0e-10);
    assert!(element.principal_stress_1 >= element.principal_stress_2);
    assert!(element.max_in_plane_shear >= 0.0);
    assert_close(element.von_mises, result.max_stress, 1.0e-12);
    assert_close(
        result.total_strain_energy,
        element.strain_energy_density * element.area * result.input.elements[0].thickness,
        1.0e-12,
    );
    assert_external_work_energy(
        &result.input.nodes,
        &result.nodes,
        result.total_strain_energy,
    );
    assert_close(
        result.max_strain_energy_density,
        element.strain_energy_density.abs(),
        1.0e-12,
    );
    assert_quad_summary(&result);
}

#[test]
fn plane_triangle_2d_tracks_load_and_thickness_scaling() {
    let baseline = solve_plane_triangle_2d(&triangle_patch()).expect("triangle baseline");
    assert_external_work_energy(
        &baseline.input.nodes,
        &baseline.nodes,
        baseline.total_strain_energy,
    );
    assert_triangle_summary(&baseline);

    let load_scale = 1.5;
    let mut load_request = triangle_patch();
    for node in &mut load_request.nodes {
        node.load_x *= load_scale;
        node.load_y *= load_scale;
    }
    let load_scaled = solve_plane_triangle_2d(&load_request).expect("load-scaled triangle patch");
    assert_close(
        load_scaled.nodes[2].uy / baseline.nodes[2].uy,
        load_scale,
        1.0e-10,
    );
    assert_close(
        load_scaled.max_stress / baseline.max_stress,
        load_scale,
        1.0e-10,
    );
    assert_close(
        load_scaled.total_strain_energy / baseline.total_strain_energy,
        load_scale * load_scale,
        1.0e-10,
    );
    assert_external_work_energy(
        &load_scaled.input.nodes,
        &load_scaled.nodes,
        load_scaled.total_strain_energy,
    );
    assert_triangle_summary(&load_scaled);

    let thickness_scale = 1.6;
    let mut thick_request = triangle_patch();
    for element in &mut thick_request.elements {
        element.thickness *= thickness_scale;
    }
    let thickened =
        solve_plane_triangle_2d(&thick_request).expect("thickness-scaled triangle patch");
    assert_close(
        thickened.nodes[2].uy / baseline.nodes[2].uy,
        1.0 / thickness_scale,
        1.0e-10,
    );
    assert_close(
        thickened.max_stress / baseline.max_stress,
        1.0 / thickness_scale,
        1.0e-10,
    );
    assert_close(
        thickened.total_strain_energy / baseline.total_strain_energy,
        1.0 / thickness_scale,
        1.0e-10,
    );
    assert_external_work_energy(
        &thickened.input.nodes,
        &thickened.nodes,
        thickened.total_strain_energy,
    );
    assert_triangle_summary(&thickened);

    let modulus_scale = 1.4;
    let mut stiff_request = triangle_patch();
    for element in &mut stiff_request.elements {
        element.youngs_modulus *= modulus_scale;
    }
    let stiffened = solve_plane_triangle_2d(&stiff_request).expect("modulus-scaled triangle patch");
    assert_close(
        stiffened.nodes[2].uy / baseline.nodes[2].uy,
        1.0 / modulus_scale,
        1.0e-10,
    );
    assert_close(stiffened.max_stress, baseline.max_stress, 1.0e-10);
    assert_close(
        stiffened.total_strain_energy / baseline.total_strain_energy,
        1.0 / modulus_scale,
        1.0e-10,
    );
    assert_external_work_energy(
        &stiffened.input.nodes,
        &stiffened.nodes,
        stiffened.total_strain_energy,
    );
    assert_triangle_summary(&stiffened);

    let geometry_scale = 1.5;
    let scaled_geometry = solve_plane_triangle_2d(&triangle_patch_scaled(geometry_scale))
        .expect("geometry-scaled triangle patch");
    assert_close(
        scaled_geometry.elements[0].area / baseline.elements[0].area,
        geometry_scale * geometry_scale,
        1.0e-10,
    );
    assert_close(scaled_geometry.nodes[2].uy, baseline.nodes[2].uy, 1.0e-10);
    assert_close(
        scaled_geometry.max_stress / baseline.max_stress,
        1.0 / geometry_scale,
        1.0e-10,
    );
    assert_close(
        scaled_geometry.total_strain_energy,
        baseline.total_strain_energy,
        1.0e-10,
    );
    assert_external_work_energy(
        &scaled_geometry.input.nodes,
        &scaled_geometry.nodes,
        scaled_geometry.total_strain_energy,
    );
    assert_triangle_summary(&scaled_geometry);
}

#[test]
fn plane_quad_2d_tracks_load_and_modulus_scaling() {
    let baseline = solve_plane_quad_2d(&quad_patch()).expect("quad baseline");
    assert_external_work_energy(
        &baseline.input.nodes,
        &baseline.nodes,
        baseline.total_strain_energy,
    );
    assert_quad_summary(&baseline);

    let load_scale = 1.35;
    let mut load_request = quad_patch();
    for node in &mut load_request.nodes {
        node.load_x *= load_scale;
        node.load_y *= load_scale;
    }
    let load_scaled = solve_plane_quad_2d(&load_request).expect("load-scaled quad patch");
    assert_close(
        load_scaled.nodes[2].uy / baseline.nodes[2].uy,
        load_scale,
        1.0e-10,
    );
    assert_close(
        load_scaled.max_stress / baseline.max_stress,
        load_scale,
        1.0e-10,
    );
    assert_close(
        load_scaled.total_strain_energy / baseline.total_strain_energy,
        load_scale * load_scale,
        1.0e-10,
    );
    assert_external_work_energy(
        &load_scaled.input.nodes,
        &load_scaled.nodes,
        load_scaled.total_strain_energy,
    );
    assert_quad_summary(&load_scaled);

    let modulus_scale = 1.7;
    let mut stiff_request = quad_patch();
    stiff_request.elements[0].youngs_modulus *= modulus_scale;
    let stiffened = solve_plane_quad_2d(&stiff_request).expect("modulus-scaled quad patch");
    assert_close(
        stiffened.nodes[2].uy / baseline.nodes[2].uy,
        1.0 / modulus_scale,
        1.0e-10,
    );
    assert_close(stiffened.max_stress, baseline.max_stress, 1.0e-10);
    assert_close(
        stiffened.total_strain_energy / baseline.total_strain_energy,
        1.0 / modulus_scale,
        1.0e-10,
    );
    assert_external_work_energy(
        &stiffened.input.nodes,
        &stiffened.nodes,
        stiffened.total_strain_energy,
    );
    assert_quad_summary(&stiffened);

    let thickness_scale = 1.8;
    let mut thick_request = quad_patch();
    thick_request.elements[0].thickness *= thickness_scale;
    let thickened = solve_plane_quad_2d(&thick_request).expect("thickness-scaled quad patch");
    assert_close(
        thickened.nodes[2].uy / baseline.nodes[2].uy,
        1.0 / thickness_scale,
        1.0e-10,
    );
    assert_close(
        thickened.max_stress / baseline.max_stress,
        1.0 / thickness_scale,
        1.0e-10,
    );
    assert_close(
        thickened.total_strain_energy / baseline.total_strain_energy,
        1.0 / thickness_scale,
        1.0e-10,
    );
    assert_external_work_energy(
        &thickened.input.nodes,
        &thickened.nodes,
        thickened.total_strain_energy,
    );
    assert_quad_summary(&thickened);

    let geometry_scale = 1.4;
    let scaled_geometry =
        solve_plane_quad_2d(&quad_patch_scaled(geometry_scale)).expect("geometry-scaled quad");
    assert_close(
        scaled_geometry.elements[0].area / baseline.elements[0].area,
        geometry_scale * geometry_scale,
        1.0e-10,
    );
    assert_close(scaled_geometry.nodes[2].uy, baseline.nodes[2].uy, 1.0e-10);
    assert_close(
        scaled_geometry.max_stress / baseline.max_stress,
        1.0 / geometry_scale,
        1.0e-10,
    );
    assert_close(
        scaled_geometry.total_strain_energy,
        baseline.total_strain_energy,
        1.0e-10,
    );
    assert_external_work_energy(
        &scaled_geometry.input.nodes,
        &scaled_geometry.nodes,
        scaled_geometry.total_strain_energy,
    );
    assert_quad_summary(&scaled_geometry);
}

fn assert_triangle_summary(result: &SolvePlaneTriangle2dResult) {
    let mut max_stress = 0.0_f64;
    let mut max_energy_density = 0.0_f64;
    let mut total_strain_energy = 0.0_f64;
    assert_eq!(result.nodes.len(), result.input.nodes.len());
    assert_eq!(result.elements.len(), result.input.elements.len());

    for (index, element) in result.elements.iter().enumerate() {
        let input = &result.input.elements[index];
        assert_eq!(element.index, index);
        assert_close(
            element.area,
            triangle_area(
                &result.nodes[element.node_i],
                &result.nodes[element.node_j],
                &result.nodes[element.node_k],
            ),
            1.0e-12,
        );
        assert_plane_element_metrics(element, true, true);
        max_stress = max_stress.max(element.von_mises);
        max_energy_density = max_energy_density.max(element.strain_energy_density.abs());
        total_strain_energy += element.strain_energy_density * element.area * input.thickness;
    }

    assert_node_displacement_summary(result.max_displacement, &result.input.nodes, &result.nodes);
    assert_close(result.max_stress, max_stress, 1.0e-10);
    assert_close(
        result.max_strain_energy_density,
        max_energy_density,
        1.0e-12,
    );
    assert_close(result.total_strain_energy, total_strain_energy, 1.0e-12);
    assert_external_work_energy(
        &result.input.nodes,
        &result.nodes,
        result.total_strain_energy,
    );
}

fn assert_quad_summary(result: &SolvePlaneQuad2dResult) {
    let mut max_stress = 0.0_f64;
    let mut max_energy_density = 0.0_f64;
    let mut total_strain_energy = 0.0_f64;
    assert_eq!(result.nodes.len(), result.input.nodes.len());
    assert_eq!(result.elements.len(), result.input.elements.len());

    for (index, element) in result.elements.iter().enumerate() {
        let input = &result.input.elements[index];
        assert_eq!(element.index, index);
        assert_close(
            element.area,
            quad_area(
                &result.nodes[element.node_i],
                &result.nodes[element.node_j],
                &result.nodes[element.node_k],
                &result.nodes[element.node_l],
            ),
            1.0e-12,
        );
        assert_plane_element_metrics(element, false, false);
        max_stress = max_stress.max(element.von_mises);
        max_energy_density = max_energy_density.max(element.strain_energy_density.abs());
        total_strain_energy += element.strain_energy_density * element.area * input.thickness;
    }

    assert_node_displacement_summary(result.max_displacement, &result.input.nodes, &result.nodes);
    assert_close(result.max_stress, max_stress, 1.0e-10);
    assert_close(
        result.max_strain_energy_density,
        max_energy_density,
        1.0e-12,
    );
    assert_close(result.total_strain_energy, total_strain_energy, 1.0e-12);
    assert_external_work_energy(
        &result.input.nodes,
        &result.nodes,
        result.total_strain_energy,
    );
}

fn triangle_patch() -> SolvePlaneTriangle2dRequest {
    triangle_patch_scaled(1.0)
}

fn triangle_patch_scaled(geometry_scale: f64) -> SolvePlaneTriangle2dRequest {
    SolvePlaneTriangle2dRequest {
        nodes: vec![
            node("bottom_left", 0.0, 0.0, true, true, 0.0, 0.0),
            node("bottom_right", geometry_scale, 0.0, false, true, 0.0, 0.0),
            node(
                "top_right",
                geometry_scale,
                geometry_scale,
                false,
                false,
                0.0,
                -1000.0,
            ),
            node("top_left", 0.0, geometry_scale, true, false, 0.0, -1000.0),
        ],
        elements: vec![
            triangle("tri_lower", 0, 1, 2),
            triangle("tri_upper", 0, 2, 3),
        ],
    }
}

fn quad_patch() -> SolvePlaneQuad2dRequest {
    quad_patch_scaled(1.0)
}

fn quad_patch_scaled(geometry_scale: f64) -> SolvePlaneQuad2dRequest {
    SolvePlaneQuad2dRequest {
        nodes: vec![
            node("bottom_left", 0.0, 0.0, true, true, 0.0, 0.0),
            node("bottom_right", geometry_scale, 0.0, false, true, 0.0, 0.0),
            node(
                "top_right",
                geometry_scale,
                0.8 * geometry_scale,
                false,
                false,
                200.0,
                -1200.0,
            ),
            node(
                "top_left",
                0.0,
                0.8 * geometry_scale,
                true,
                false,
                200.0,
                -1200.0,
            ),
        ],
        elements: vec![PlaneQuadElementInput {
            id: "quad_panel".to_string(),
            node_i: 0,
            node_j: 1,
            node_k: 2,
            node_l: 3,
            thickness: 0.02,
            youngs_modulus: 210.0e9,
            poisson_ratio: 0.3,
        }],
    }
}

fn node(
    id: &str,
    x: f64,
    y: f64,
    fix_x: bool,
    fix_y: bool,
    load_x: f64,
    load_y: f64,
) -> PlaneNodeInput {
    PlaneNodeInput {
        id: id.to_string(),
        x,
        y,
        fix_x,
        fix_y,
        load_x,
        load_y,
    }
}

fn triangle(id: &str, node_i: usize, node_j: usize, node_k: usize) -> PlaneTriangleElementInput {
    PlaneTriangleElementInput {
        id: id.to_string(),
        node_i,
        node_j,
        node_k,
        thickness: 0.02,
        youngs_modulus: 70.0e9,
        poisson_ratio: 0.33,
    }
}

fn assert_planar_metrics(
    sigma_x: f64,
    sigma_y: f64,
    tau_xy: f64,
    principal_1: f64,
    principal_2: f64,
    max_shear: f64,
    von_mises: f64,
) {
    let center = 0.5 * (sigma_x + sigma_y);
    let radius = (((0.5 * (sigma_x - sigma_y)).powi(2)) + tau_xy.powi(2)).sqrt();
    // Eigenvalue roundoff scales with the tensor, not a nearly zero eigenvalue.
    let scale = sigma_x.abs().max(sigma_y.abs()).max(tau_xy.abs()).max(1.0);
    let tolerance = 32.0 * f64::EPSILON;
    assert_close(principal_1 / scale, (center + radius) / scale, tolerance);
    assert_close(principal_2 / scale, (center - radius) / scale, tolerance);
    assert_close(
        (principal_1 + principal_2) / scale,
        (sigma_x + sigma_y) / scale,
        tolerance,
    );
    assert_close(
        (principal_1 / scale) * (principal_2 / scale),
        (sigma_x / scale) * (sigma_y / scale) - (tau_xy / scale).powi(2),
        tolerance,
    );
    assert_close(max_shear, radius, 1.0e-12);
    assert_close(
        von_mises,
        ((sigma_x * sigma_x) - (sigma_x * sigma_y) + (sigma_y * sigma_y) + 3.0 * tau_xy * tau_xy)
            .sqrt(),
        1.0e-12,
    );
}

fn assert_plane_element_metrics(
    element: &impl PlaneElementMetrics,
    check_stress_formula: bool,
    check_energy_formula: bool,
) {
    if check_stress_formula {
        assert_planar_metrics(
            element.stress_x(),
            element.stress_y(),
            element.tau_xy(),
            element.principal_stress_1(),
            element.principal_stress_2(),
            element.max_in_plane_shear(),
            element.von_mises(),
        );
    } else {
        assert!(element.principal_stress_1() >= element.principal_stress_2());
        assert!(element.max_in_plane_shear() >= 0.0);
        assert!(element.von_mises() >= 0.0);
    }
    if check_energy_formula {
        assert_close(
            element.strain_energy_density(),
            0.5 * element.stress_strain_work_density(),
            1.0e-12,
        );
    }
}

trait PlaneElementMetrics {
    fn strain_x(&self) -> f64;
    fn strain_y(&self) -> f64;
    fn gamma_xy(&self) -> f64;
    fn stress_x(&self) -> f64;
    fn stress_y(&self) -> f64;
    fn tau_xy(&self) -> f64;
    fn principal_stress_1(&self) -> f64;
    fn principal_stress_2(&self) -> f64;
    fn max_in_plane_shear(&self) -> f64;
    fn von_mises(&self) -> f64;
    fn strain_energy_density(&self) -> f64;

    fn stress_strain_work_density(&self) -> f64 {
        self.stress_x() * self.strain_x()
            + self.stress_y() * self.strain_y()
            + self.tau_xy() * self.gamma_xy()
    }
}

impl PlaneElementMetrics for PlaneTriangleElementResult {
    fn strain_x(&self) -> f64 {
        self.strain_x
    }
    fn strain_y(&self) -> f64 {
        self.strain_y
    }
    fn gamma_xy(&self) -> f64 {
        self.gamma_xy
    }
    fn stress_x(&self) -> f64 {
        self.stress_x
    }
    fn stress_y(&self) -> f64 {
        self.stress_y
    }
    fn tau_xy(&self) -> f64 {
        self.tau_xy
    }
    fn principal_stress_1(&self) -> f64 {
        self.principal_stress_1
    }
    fn principal_stress_2(&self) -> f64 {
        self.principal_stress_2
    }
    fn max_in_plane_shear(&self) -> f64 {
        self.max_in_plane_shear
    }
    fn von_mises(&self) -> f64 {
        self.von_mises
    }
    fn strain_energy_density(&self) -> f64 {
        self.strain_energy_density
    }
}

impl PlaneElementMetrics for PlaneQuadElementResult {
    fn strain_x(&self) -> f64 {
        self.strain_x
    }
    fn strain_y(&self) -> f64 {
        self.strain_y
    }
    fn gamma_xy(&self) -> f64 {
        self.gamma_xy
    }
    fn stress_x(&self) -> f64 {
        self.stress_x
    }
    fn stress_y(&self) -> f64 {
        self.stress_y
    }
    fn tau_xy(&self) -> f64 {
        self.tau_xy
    }
    fn principal_stress_1(&self) -> f64 {
        self.principal_stress_1
    }
    fn principal_stress_2(&self) -> f64 {
        self.principal_stress_2
    }
    fn max_in_plane_shear(&self) -> f64 {
        self.max_in_plane_shear
    }
    fn von_mises(&self) -> f64 {
        self.von_mises
    }
    fn strain_energy_density(&self) -> f64 {
        self.strain_energy_density
    }
}

fn triangle_area(a: &PlaneNodeResult, b: &PlaneNodeResult, c: &PlaneNodeResult) -> f64 {
    0.5 * ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)).abs()
}

fn quad_area(
    a: &PlaneNodeResult,
    b: &PlaneNodeResult,
    c: &PlaneNodeResult,
    d: &PlaneNodeResult,
) -> f64 {
    triangle_area(a, b, c) + triangle_area(a, c, d)
}

fn assert_node_displacement_summary(
    max_displacement: f64,
    inputs: &[kyuubiki_protocol::PlaneNodeInput],
    nodes: &[kyuubiki_protocol::PlaneNodeResult],
) {
    let mut derived_max = 0.0_f64;
    assert_eq!(nodes.len(), inputs.len());
    for (index, node) in nodes.iter().enumerate() {
        let input = &inputs[index];
        assert_eq!(node.index, index);
        assert_eq!(node.id, input.id);
        assert_close(node.x, input.x, 1.0e-12);
        assert_close(node.y, input.y, 1.0e-12);
        assert_close(
            node.displacement_magnitude,
            (node.ux * node.ux + node.uy * node.uy).sqrt(),
            1.0e-12,
        );
        derived_max = derived_max.max(node.displacement_magnitude);
    }
    assert_close(max_displacement, derived_max, 1.0e-12);
}

fn assert_external_work_energy(
    input_nodes: &[PlaneNodeInput],
    result_nodes: &[kyuubiki_protocol::PlaneNodeResult],
    total_strain_energy: f64,
) {
    let external_work = input_nodes
        .iter()
        .zip(result_nodes.iter())
        .map(|(input, result)| input.load_x * result.ux + input.load_y * result.uy)
        .sum::<f64>();
    assert_close(total_strain_energy, 0.5 * external_work, 1.0e-10);
}

fn assert_close(actual: f64, expected: f64, tolerance: f64) {
    let scale = expected.abs().max(1.0);
    assert!(
        (actual - expected).abs() <= tolerance * scale,
        "expected {actual} to be close to {expected}",
    );
}
