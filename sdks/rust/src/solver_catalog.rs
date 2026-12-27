//! Shared SDK routes are distinct from Rust-only direct solver capabilities.
use crate::error::{SdkError, SdkResult};

mod bindings;

type Binding = (&'static [&'static str], &'static str, &'static str);

fn lookup(kind: &str) -> SdkResult<&'static Binding> {
    bindings::SOLVERS
        .iter()
        .find(|(names, _, _)| names.contains(&kind))
        .ok_or_else(|| SdkError::Rpc {
            message: format!("unsupported solve kind: {kind}"),
            code: None,
            request_id: None,
            details: None,
        })
}

pub(crate) fn job_path(kind: &str) -> SdkResult<&'static str> {
    let (_, _, path) = lookup(kind)?;
    Ok(path)
}

pub(crate) fn rpc_method(kind: &str) -> SdkResult<&'static str> {
    if kind == "solid_tetra_p2" {
        return Ok("solve_solid_tetra_p2");
    }
    let (_, method, _) = lookup(kind)?;
    Ok(method)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_and_direct_share_aliases_but_not_direct_only_kinds() {
        for (name, alias) in [
            ("bar_1d", "axial_bar_1d"),
            ("stokes_flow_triangle_2d", "stokes_flow_plane_triangle_2d"),
            ("stokes_flow_quad_2d", "stokes_flow_plane_quad_2d"),
        ] {
            assert_eq!(rpc_method(alias).unwrap(), rpc_method(name).unwrap());
            assert_eq!(job_path(alias).unwrap(), job_path(name).unwrap());
        }
        assert_eq!(job_path("bar_1d").unwrap(), "/api/v1/fem/axial-bar/jobs");
        assert_eq!(
            rpc_method("solid_tetra_p2").unwrap(),
            "solve_solid_tetra_p2"
        );
        assert!(job_path("solid_tetra_p2").is_err());
        assert!(job_path("unknown").is_err());
        assert!(rpc_method("unknown").is_err());
    }
}
