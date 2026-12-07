use std::{fs::File, io, sync::OnceLock};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

static BUILD: OnceLock<Option<Value>> = OnceLock::new();

// Snapshot before accepting requests, not when an installer might already have
// replaced the executable on disk. No paths or machine identifiers leave the Agent.
pub(crate) fn identity() -> Option<&'static Value> {
    BUILD.get_or_init(|| executable_build().ok()).as_ref()
}

fn executable_build() -> io::Result<Value> {
    #[cfg(target_os = "linux")]
    let mut file = File::open("/proc/self/exe")?;
    #[cfg(not(target_os = "linux"))]
    let mut file = File::open(std::env::current_exe()?)?;
    let mut hash = Sha256::new();
    io::copy(&mut file, &mut hash)?;
    Ok(json!({
        "executable_sha256": format!("{:x}", hash.finalize()),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
    }))
}

pub(crate) fn check_required(params: &Value) -> Result<(), String> {
    if params
        .get("_required_solver_build")
        .is_some_and(|required| identity() != Some(required))
    {
        return Err("solid_grid_resume_solver_build_mismatch".into());
    }
    Ok(())
}

pub(crate) fn solve_tet10(params: &Value) -> Result<Value, String> {
    // Also check an externalized model after verified artifact decoding.
    check_required(params)?;
    let mut result = kyuubiki_engine::solve_tetra_p2_payload(params)?;
    if let Some(build) = identity() {
        result["_solver_provenance"]["agent_build"] = build.clone();
    }
    Ok(result)
}
