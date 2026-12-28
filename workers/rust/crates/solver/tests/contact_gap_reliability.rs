use kyuubiki_protocol::{
    ContactGap1dContactInput, NonlinearSpring1dElementInput, NonlinearSpring1dNodeInput,
    SolveContactGap1dRequest,
};
use kyuubiki_solver::solve_contact_gap_1d;

#[test]
fn solves_active_gap_contact_response() {
    let result = solve_contact_gap_1d(&SolveContactGap1dRequest {
        nodes: vec![
            node("fixed", 0.0, true, 0.0),
            node("tip", 1.0, false, 100.0),
        ],
        elements: vec![NonlinearSpring1dElementInput {
            id: "spring".to_string(),
            node_i: 0,
            node_j: 1,
            stiffness: 1000.0,
            cubic_stiffness: 0.0,
        }],
        contacts: vec![ContactGap1dContactInput {
            id: "stop".to_string(),
            node: 1,
            gap: 0.05,
            normal_stiffness: 10_000.0,
        }],
        load_steps: Some(6),
        max_iterations: Some(32),
        tolerance: Some(1.0e-9),
    })
    .expect("contact solve should converge");

    assert!(result.converged);
    assert_eq!(result.active_contact_count, 1);
    assert!(result.contacts[0].active);
    assert!(result.contacts[0].force > 0.0);
    assert!(result.max_displacement > result.contacts[0].gap);
}

#[test]
fn sub_ulp_penetration_is_not_lost_when_the_global_position_rounds_to_the_gap() {
    let mut input = valid_contact_request();
    input.load_steps = Some(1);
    input.tolerance = Some(1e-18);
    input.elements[0].stiffness = 1.0;
    input.contacts[0].gap = 1.0;
    input.contacts[0].normal_stiffness = 3.0;
    for extra in [f64::EPSILON, 0.0, -f64::EPSILON] {
        input.nodes[1].load_x = 1.0 + extra;
        let result = solve_contact_gap_1d(&input).unwrap();
        assert!(result.converged);
        let contact = &result.contacts[0];
        assert_eq!(contact.active, extra > 0.0);
        assert_eq!(contact.penetration, extra.max(0.0) / 4.0);
        assert_eq!(contact.force, 3.0 * contact.penetration);
        assert_eq!(result.nodes[1].ux, input.nodes[1].load_x.min(1.0));
    }
}

#[test]
fn contact_gap_1d_rejects_non_finite_node_and_contact_inputs() {
    let mut request = valid_contact_request();
    request.nodes[1].load_x = f64::INFINITY;
    let error =
        solve_contact_gap_1d(&request).expect_err("non-finite contact load should be rejected");
    assert!(
        error.contains("coordinates and loads must be finite"),
        "unexpected non-finite node error: {error}"
    );

    let mut request = valid_contact_request();
    request.contacts[0].gap = f64::NAN;
    let error =
        solve_contact_gap_1d(&request).expect_err("non-finite contact gap should be rejected");
    assert!(
        error.contains("gap must be finite"),
        "unexpected non-finite gap error: {error}"
    );

    let mut request = valid_contact_request();
    request.contacts[0].normal_stiffness = 0.0;
    let error =
        solve_contact_gap_1d(&request).expect_err("zero contact stiffness should be rejected");
    assert!(
        error.contains("normal stiffness must be positive"),
        "unexpected zero stiffness error: {error}"
    );
}

fn valid_contact_request() -> SolveContactGap1dRequest {
    SolveContactGap1dRequest {
        nodes: vec![
            node("fixed", 0.0, true, 0.0),
            node("tip", 1.0, false, 100.0),
        ],
        elements: vec![NonlinearSpring1dElementInput {
            id: "spring".to_string(),
            node_i: 0,
            node_j: 1,
            stiffness: 1000.0,
            cubic_stiffness: 0.0,
        }],
        contacts: vec![ContactGap1dContactInput {
            id: "stop".to_string(),
            node: 1,
            gap: 0.05,
            normal_stiffness: 10_000.0,
        }],
        load_steps: Some(6),
        max_iterations: Some(32),
        tolerance: Some(1.0e-9),
    }
}

fn node(id: &str, x: f64, fix_x: bool, load_x: f64) -> NonlinearSpring1dNodeInput {
    NonlinearSpring1dNodeInput {
        id: id.to_string(),
        x,
        fix_x,
        load_x,
    }
}
