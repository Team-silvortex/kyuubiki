//! Project the shared FEM client surface, not the full Web or Agent registry.
//! Each published SDK carries static bindings and has no dependency on this tool.
use crate::{RepoPaths, RunnerResult, run_command, run_with_env};
use kyuubiki_protocol::RpcMethod;
use serde::Deserialize;
use std::{collections::HashSet, ffi::OsString, fs, path::Path};

const SOURCE: &str = "sdks/fem-solvers.json";
const NOTICE: &str = "Generated from sdks/fem-solvers.json by ./scripts/kyuubiki sync-sdk-solvers.";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Solver {
    kind: String,
    alias: Option<String>,
    method: Option<String>,
    slug: Option<String>,
}

fn render(source: &str) -> RunnerResult<[(&'static str, String); 3]> {
    let solvers: Vec<Solver> =
        serde_json::from_str(source).map_err(|error| format!("{SOURCE}: {error}"))?;
    if solvers.is_empty() {
        return Err(format!("{SOURCE}: no solvers"));
    }

    let mut names = HashSet::new();
    let mut methods = HashSet::new();
    let mut slugs = HashSet::new();
    let mut rust = format!(
        "// {NOTICE}\n#[rustfmt::skip]\npub(super) const SOLVERS: &[super::Binding] = &[\n"
    );
    let mut python = format!("# {NOTICE}\nSOLVERS = (\n");
    let mut elixir = format!(
        "# {NOTICE}\ndefmodule KyuubikiSdk.SolverBindings do\n  @moduledoc false\n  def all do\n    [\n"
    );

    let mut separator = "";
    for Solver {
        kind,
        alias,
        method,
        slug,
    } in solvers
    {
        let method = method.unwrap_or_else(|| format!("solve_{kind}"));
        let suffix = method
            .strip_prefix("solve_")
            .ok_or_else(|| format!("not a solver: {method}"))?;
        let _: RpcMethod = serde_json::from_value(serde_json::Value::String(method.clone()))
            .map_err(|_| format!("{kind}: unknown solver RPC {method}"))?;
        let slug = slug.unwrap_or_else(|| suffix.replace('_', "-"));
        if !valid(&slug, b'-') || !slugs.insert(slug.clone()) || !methods.insert(method.clone()) {
            return Err(format!(
                "{kind}: duplicate or invalid binding {method} / {slug}"
            ));
        }
        let ids: Vec<_> = std::iter::once(kind).chain(alias).collect();
        for id in &ids {
            if !valid(id, b'_') || !names.insert(id.clone()) {
                return Err(format!("duplicate or invalid solver name: {id}"));
            }
        }
        let path = format!("/api/v1/fem/{slug}/jobs");
        let row = format!("{ids:?}, \"{method}\", \"{path}\"");
        rust.push_str(&format!("    (&{row}),\n"));
        python.push_str(&format!("    ({row}),\n"));
        // Explicit multiline tuples stay stable under mix format, including long names.
        elixir.push_str(&format!(
            "{separator}      {{\n        {ids:?},\n        \"{method}\",\n        \"{path}\"\n      }}"
        ));
        separator = ",\n";
    }
    rust.push_str("];\n");
    python.push_str(")\n");

    elixir.push_str("\n    ]\n  end\nend\n");
    Ok([
        ("sdks/rust/src/solver_catalog/bindings.rs", rust),
        ("sdks/python/kyuubiki_sdk/_solver_bindings.py", python),
        ("sdks/elixir/lib/kyuubiki_sdk/solver_bindings.ex", elixir),
    ])
}

fn valid(value: &str, separator: u8) -> bool {
    value.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == separator)
}

fn project(root: &Path, check: bool) -> RunnerResult<()> {
    let source = fs::read_to_string(root.join(SOURCE)).map_err(|err| format!("{SOURCE}: {err}"))?;
    for (file, expected) in render(&source)? {
        let path = root.join(file);
        if fs::read_to_string(&path).is_ok_and(|actual| actual.replace("\r\n", "\n") == expected) {
            continue;
        }
        if check {
            return Err(format!(
                "{file} out of date: run ./scripts/kyuubiki sync-sdk-solvers"
            ));
        }
        fs::create_dir_all(path.parent().expect("SDK directory")).map_err(|e| e.to_string())?;
        fs::write(path, expected).map_err(|err| format!("{file}: {err}"))?;
        println!("updated {file}");
    }
    Ok(())
}

pub(crate) fn sync(root: &Path, args: Vec<OsString>) -> RunnerResult<u8> {
    match args.as_slice() {
        [] => project(root, false)?,
        [arg] if arg == "--check" => project(root, true)?,
        _ => return Err("usage: sync-sdk-solvers [--check]".into()),
    }
    Ok(0)
}

pub(crate) fn smoke(paths: &RepoPaths) -> RunnerResult<u8> {
    project(&paths.root, true)?;
    let python = run_with_env(
        &paths.root,
        "python3",
        ["-m", "unittest", "discover", "-s", "sdks/python/tests"].map(OsString::from),
        &[("PYTHONPATH", "sdks/python")],
    )?;
    if python != 0 {
        return Ok(python);
    }

    let elixir = run_command(
        &paths.root.join("sdks/elixir"),
        "mix",
        ["test"].map(OsString::from),
    )?;
    if elixir != 0 {
        return Ok(elixir);
    }

    run_command(
        &paths.root,
        "cargo",
        ["test", "--manifest-path", "sdks/rust/Cargo.toml"].map(OsString::from),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_ambiguous_names_and_unregistered_methods_before_writing() {
        for invalid in [
            r#"[]"#,
            r#"[{"kind":"bar_1d","alias":"truss_2d"},{"kind":"truss_2d"}]"#,
            r#"[{"kind":"bar_1d"},{"kind":"truss_2d","slug":"bar-1d"}]"#,
            r#"[{"kind":"beam_1d"},{"kind":"other","method":"solve_beam_1d"}]"#,
            r#"[{"kind":"bar_1d","slug":"a/b"}]"#,
            r#"[{"kind":"bar_1d","method":"ping"}]"#,
            r#"[{"kind":"not_a_known_solver"}]"#,
        ] {
            assert!(render(invalid).is_err(), "accepted: {invalid}");
        }
    }

    #[test]
    fn normal_and_exceptional_bindings_have_identical_wire_values() {
        let entries = r#"[{"kind":"bar_1d","alias":"axial_bar_1d","slug":"axial-bar"},
            {"kind":"modal_frame_2d"}]"#;
        for (file, output) in render(entries).unwrap() {
            let output = output.split_whitespace().collect::<Vec<_>>().join(" ");
            assert!(
                output.contains(
                    r#"["bar_1d", "axial_bar_1d"], "solve_bar_1d", "/api/v1/fem/axial-bar/jobs""#
                ),
                "{file}"
            );
            assert!(output.contains(r#"["modal_frame_2d"], "solve_modal_frame_2d", "/api/v1/fem/modal-frame-2d/jobs""#), "{file}");
        }
    }
}
