use super::{RunnerResult, array, read_text, required, string_array};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::Path;

// A pinned observation is specific to one journey, not a grade for every
// consumer of a shared contract. It never replaces the proven-status check.
pub(super) fn validate(root: &Path, tensor: &Value) -> RunnerResult<()> {
    for claim in array(tensor, "evidence_claims") {
        let Some(pin) = claim.get("retained_receipt") else {
            continue;
        };
        let id = required(claim, "id")?;
        let path = required(pin, "path")?;
        if !string_array(claim, "files").iter().any(|file| file == path) {
            return Err(format!("{id}: receipt must be in claim files"));
        }
        let text = read_text(root, path)?;
        // read_text normalizes CRLF on Windows. Pin the remaining bytes, not
        // reserialized floating-point values or a subset of the document.
        if format!("{:x}", Sha256::digest(text.as_bytes())) != required(pin, "sha256")? {
            return Err(format!("{id}: retained receipt digest mismatch: {path}"));
        }
        let record: Value = serde_json::from_str(&text)
            .map_err(|e| format!("{id}: invalid retained receipt: {e}"))?;
        let mut scopes = array(tensor, "qualification_requirements")
            .iter()
            .filter(|q| array(q, "claims").iter().any(|bound| bound == id));
        let scope = scopes
            .next()
            .ok_or_else(|| format!("{id}: unbound retained receipt"))?;
        if scopes.next().is_some()
            || record["schema_version"] != "kyuubiki.scoped-evidence/v1"
            || record["claim_id"] != id
            || record["qualification_id"] != scope["id"]
            || record["scope"] != scope["scope"]
            || record["grade"] != claim["grade"]
            || !array(scope, "basis").iter().any(|v| v == path)
        {
            return Err(format!(
                "{id}: receipt must match exactly one named scope and grade"
            ));
        }
        for (axis, field) in [
            ("modules", "module_id"),
            ("paradigms", "paradigm"),
            ("dimensions", "dimension"),
        ] {
            if record[field] != scope[field] || claim[axis] != json!([scope[field]]) {
                return Err(format!("{id}: retained receipt does not cover {axis}"));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
