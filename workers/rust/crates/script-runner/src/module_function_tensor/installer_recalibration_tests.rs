use super::{qualifications, read_json, recalibration_tests::current};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const CLAIM: &str = "installer-sqlite-reviewed-linux-3103";
const SCOPE: &str = "installer-database-compatibility-activation";

fn activation(tensor: &Value) -> Value {
    qualifications::evaluate(tensor, "runtime-installer", "deployment_update")
        .into_iter()
        .find(|row| row["id"] == SCOPE)
        .unwrap()
}

#[test]
fn package_only_rollback_does_not_qualify_a_data_switch() {
    let (_, mut tensor, _, _) = current();
    let row = activation(&tensor);
    assert_eq!(row["claims"], json!([CLAIM]));
    assert_eq!(row["achieved_grade"], "qualified");
    assert_eq!(row["target_grade"], "qualified");
    assert_eq!(row["met"], true);
    tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .retain(|claim| claim["id"] != CLAIM);
    assert_eq!(activation(&tensor)["met"], false);
}

// The review digest covers the serialized Rust struct in declaration order,
// not an alphabetically sorted JSON object or a pretty-printed receipt.
fn review_digest(review: &Value) -> String {
    let fields = [
        "schema_version",
        "platform",
        "version",
        "previous_version",
        "previous_generation",
        "payload_sha256",
        "verification_sha256",
        "database_sha256",
        "database_bytes",
        "data_version",
        "migration_id",
        "migration_sha256",
    ];
    assert_eq!(review.as_object().unwrap().len(), fields.len() + 1);
    let body = fields
        .map(|key| format!(r#""{key}":{}"#, review[key]))
        .join(",");
    format!("{:x}", Sha256::digest(format!("{{{body}}}")))
}

#[test]
fn reviewed_snapshot_and_two_reopen_paths_match_their_own_receipts() {
    let (root, _, _, _) = current();
    let load = |file: &str| {
        read_json(
            &root,
            &format!("releases/usability-evidence/current/{file}"),
        )
        .unwrap()
    };
    let run = load("installer-sqlite-reviewed-3.10.3.json");
    let before = load("installer-sqlite-activation-3.10.3.json");
    let cases = load("installed-sdk-study-3.10.3.json");
    let previous = &cases["hosts"]["linux"]["studies"];
    let plan = &run["review"];
    assert_eq!(run["verdict"], "pass");
    assert_eq!(before["observation"]["verdict"], "failed");
    assert_eq!(run["old_verification"]["status"], "verified");
    assert_eq!(
        run["old_verification"]["database"]["status"],
        "upgrade_required"
    );
    assert_eq!(
        run["old_verification"]["output_sha256"],
        before["lifecycle"]["plan"]["source_sha256"]
    );
    assert_eq!(run["reader"]["status"], "current");
    assert_eq!(run["new_verification"]["database"], run["reader"]);
    assert_eq!(run["new_verification"], before["lifecycle"]["verify"]);
    assert_eq!(
        plan["database_bytes"],
        before["lifecycle"]["copy"]["output_bytes"]
    );
    assert_eq!(
        plan["database_sha256"],
        run["new_verification"]["output_sha256"]
    );
    for field in ["data_version", "migration_id", "migration_sha256"] {
        assert_eq!(plan[field], run["reader"][field]);
    }
    for (doc, hash) in [
        ("new_verification", &plan["verification_sha256"]),
        ("reader", &run["binary_sha256"]["sealed_plan"]),
    ] {
        let bytes = serde_json::to_vec(&run[doc]).unwrap();
        assert_eq!(*hash, format!("{:x}", Sha256::digest(bytes)));
    }
    assert_eq!(plan["candidate_sha256"], review_digest(plan));
    let pre = &run["pre_activation"];
    assert_eq!(pre["old_data_unchanged"], true);
    assert_eq!(pre["after_legacy"], pre["after_swap"]);
    for key in ["after_legacy", "after_wrong_approval"] {
        let status = &pre[key];
        assert_eq!(status["generation"], plan["previous_generation"]);
        assert_eq!(status["active"], plan["previous_version"]);
        assert_eq!(status["manifest_sha256"], plan["payload_sha256"]);
        assert_eq!(status["stage_entries"], json!([]));
        assert!(
            !status["installed"]
                .as_array()
                .unwrap()
                .contains(&plan["version"])
        );
    }
    assert_eq!(
        pre["after_legacy"]["previous_sha256"],
        pre["after_wrong_approval"]["previous_sha256"]
    );
    assert_eq!(
        pre["after_legacy"]["target_sha256"],
        run["old_verification"]["output_sha256"]
    );
    assert_eq!(
        pre["after_wrong_approval"]["target_sha256"],
        plan["database_sha256"]
    );
    let switch = &run["activation"];
    assert_eq!(switch["version"], plan["version"]);
    assert_eq!(
        switch["generation"].as_u64().unwrap(),
        plan["previous_generation"].as_u64().unwrap() + 1
    );
    assert_eq!(
        switch["before_boot_sha256"]["target"],
        plan["database_sha256"]
    );
    assert_eq!(
        switch["before_boot_sha256"]["manifest"],
        plan["payload_sha256"]
    );
    for phase in ["before_boot_sha256", "before_rollback_sha256"] {
        assert_eq!(switch[phase]["previous"], pre["old_after_stop_sha256"]);
    }
    let job = &switch["new_study"];
    assert_eq!(job["status"], "completed");
    assert_ne!(job["job"], previous["python"]["job"]);
    assert_eq!(
        job["solver_result_sha256"],
        previous["python"]["solver_result_sha256"]
    );
    assert_eq!(
        job["restart_read"]["bundle_except_export_time_sha256"],
        job["bundle_except_export_time_sha256"]
    );
    assert_ne!(switch["service_pids"][0][0], switch["service_pids"][1][0]);
    let rollback = &run["manual_rollback"];
    assert_eq!(rollback["record"]["previous_version"], plan["version"]);
    assert_eq!(rollback["record"]["version"], plan["previous_version"]);
    assert_eq!(
        rollback["record"]["generation"].as_u64().unwrap(),
        switch["generation"].as_u64().unwrap() + 1
    );
    assert_eq!(
        rollback["after_reuse"]["generation"],
        rollback["record"]["generation"]
    );
    assert_eq!(
        rollback["after_reuse"]["target_sha256"],
        switch["before_rollback_sha256"]["target"]
    );
    assert_eq!(pre["old_reopened"], rollback["old_reopened"]);
    let rows = rollback["old_reopened"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    for (owner, reader) in [("python", "elixir"), ("elixir", "python")] {
        let row = rows.iter().find(|r| r["owner"] == owner).unwrap();
        assert_eq!(row["reader"], reader);
        for field in ["revision", "job", "max_displacement_m"] {
            assert_eq!(row[field], previous[owner][field]);
        }
    }
}
