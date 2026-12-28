use super::{EXACT_VERSION_FILES, RunnerResult, check_value, json_field, read_json, read_text};
use serde_json::{Value, json};
use std::path::Path;

const BOOK: &str = "docs/book-manifest.json";

// A revision decorates an existing package. It is never a package version or a pre-release.
fn valid(base: &str, revision: Option<&Value>) -> bool {
    match revision {
        None => true,
        Some(Value::String(text)) => {
            matches!(text.rsplit_once('.'), Some((prefix, "a" | "b" | "c" | "d" | "e")) if prefix == base)
        }
        _ => false,
    }
}

pub(super) fn checks(root: &Path, base: &str, codename: &str) -> RunnerResult<Vec<Value>> {
    let book = read_json(root, BOOK)?;
    let revision = book.get("current_source_revision");
    let mut checks = vec![check_value(
        "source_revision",
        BOOK,
        &format!("current_source_revision absent or {base}.[a-e]"),
        json!(true),
        json!(valid(base, revision)),
    )];
    for file in EXACT_VERSION_FILES
        .iter()
        .filter(|f| f.ends_with("brand.json"))
    {
        checks.push(check_value(
            "source_revision",
            file,
            "sourceRevision",
            revision.cloned().unwrap_or(Value::Null),
            json_field(root, file, "sourceRevision")?,
        ));
    }
    if let Some(Value::String(text)) = revision {
        let heading = format!("## {codename} {text}");
        let changelog = read_text(root, "CHANGELOG.md")?;
        checks.push(check_value(
            "source_revision",
            "CHANGELOG.md",
            "latest entry",
            json!(heading),
            json!(changelog.lines().find(|line| line.starts_with("## "))),
        ));
    }
    Ok(checks)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_optional_lowercase_revision_on_the_same_patch_is_valid() {
        assert!(valid("3.10.6", None));
        for letter in 'a'..='e' {
            assert!(valid("3.10.6", Some(&json!(format!("3.10.6.{letter}")))));
        }
        for bad in [
            "3.10.7.a",
            "3.10.6",
            "3.10.6-a",
            "3.10.6.A",
            "3.10.6.f",
            "3.10.6.aa",
            "3.10.6.a.b",
        ] {
            assert!(!valid("3.10.6", Some(&json!(bad))), "{bad}");
        }
        assert!(!valid("3.10.6", Some(&Value::Null)));
    }
}
