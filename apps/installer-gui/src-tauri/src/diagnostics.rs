use kyuubiki_installer::{
    doctor_report as build_doctor_report,
    installation_integrity_report as build_installation_integrity_report,
    latest_applied_update_record as build_latest_applied_update_record,
    latest_downloaded_update_record as build_latest_downloaded_update_record,
    latest_staged_update_record as build_latest_staged_update_record,
    read_update_source_config as build_read_update_source_config,
    unified_update_plan as build_unified_update_plan,
    unified_update_preview as build_unified_update_preview,
};
use serde::Serialize;
use std::fs;
use std::path::PathBuf;

#[derive(serde::Deserialize, Serialize)]
pub struct RegressionGateLanePayload {
    id: String,
    title: String,
    category: String,
    status: String,
    gate_status: String,
    gate_reasons: Vec<String>,
    generated_at_unix_s: u64,
    links: Vec<String>,
}

#[derive(serde::Deserialize, Serialize)]
pub struct RegressionGateReportPayload {
    schema_version: String,
    generated_at_unix_s: u64,
    catalog_path: String,
    overall_gate_status: String,
    failing_lane_count: usize,
    warning_lane_count: usize,
    lanes: Vec<RegressionGateLanePayload>,
    #[serde(default)]
    rendered: String,
}

#[derive(Serialize)]
pub struct DoctorReportPayload {
    platform: String,
    workspace: String,
    checks: Vec<DoctorCheckPayload>,
    rendered: String,
}

#[derive(Serialize)]
struct DoctorCheckPayload {
    label: String,
    ok: bool,
}

#[derive(Serialize)]
pub struct InstallationIntegrityPayload {
    schema_version: String,
    platform: String,
    workspace: String,
    current_version: String,
    contract_rules: Vec<IntegrityContractRulePayload>,
    layout: Vec<InstallationIntegrityEntryPayload>,
    version_checks: Vec<VersionAlignmentPayload>,
    residues: Vec<ResidueCandidatePayload>,
    issues: Vec<String>,
    rendered: String,
}

#[derive(Serialize)]
pub struct UnifiedUpdatePlanPayload {
    schema_version: String,
    workspace: String,
    current_version: String,
    target_channel: String,
    target_tag: String,
    target_version: String,
    update_state: String,
    summary: String,
    contract_rules: Vec<IntegrityContractRulePayload>,
    artifacts: Vec<UnifiedUpdateArtifactPayload>,
    rendered: String,
}

#[derive(Serialize)]
pub struct UnifiedUpdatePreviewPayload {
    schema_version: String,
    channel: String,
    target_version: String,
    overall_status: String,
    blocking_issues: usize,
    removable_residue: usize,
    steps: Vec<UnifiedUpdatePreviewStepPayload>,
    rendered: String,
}

#[derive(Serialize)]
pub struct StagedUpdateRecordPayload {
    channel: String,
    target_version: String,
    release_dir: String,
    manifest_path: String,
    audit_path: String,
    rendered: String,
}

#[derive(Serialize)]
pub struct UpdateSourceConfigPayload {
    schema_version: String,
    catalog_path: String,
    artifact_root: String,
    download_dir: String,
    rendered: String,
}

#[derive(Serialize)]
pub struct DownloadedUpdateRecordPayload {
    channel: String,
    target_version: String,
    download_dir: String,
    manifest_path: String,
    downloaded_paths: Vec<String>,
    rendered: String,
}

#[derive(Serialize)]
pub struct AppliedUpdateRecordPayload {
    channel: String,
    target_version: String,
    apply_dir: String,
    manifest_path: String,
    source_download_manifest_path: String,
    rendered: String,
}

#[derive(Serialize)]
struct IntegrityContractRulePayload {
    category: String,
    label: String,
    value: String,
    editable: bool,
    description: String,
}

#[derive(Serialize)]
struct InstallationIntegrityEntryPayload {
    label: String,
    relative_path: String,
    required: bool,
    present: bool,
    size_bytes: u64,
}

#[derive(Serialize)]
struct VersionAlignmentPayload {
    label: String,
    expected: String,
    actual: String,
    ok: bool,
}

#[derive(Serialize)]
struct ResidueCandidatePayload {
    relative_path: String,
    reason: String,
    removable: bool,
}

#[derive(Serialize)]
struct UnifiedUpdateArtifactPayload {
    product: String,
    platform: String,
    kind: String,
    path: String,
    exists: bool,
}

#[derive(Serialize)]
struct UnifiedUpdatePreviewStepPayload {
    label: String,
    status: String,
    detail: String,
}

fn workspace_root() -> PathBuf {
    kyuubiki_installer::workspace_root()
}

#[tauri::command]
pub async fn doctor_report() -> Result<DoctorReportPayload, String> {
    let report = crate::background_read(|| Ok(build_doctor_report())).await?;
    Ok(DoctorReportPayload {
        rendered: report.render(),
        platform: report.platform,
        workspace: report.workspace,
        checks: report
            .checks
            .into_iter()
            .map(|check| DoctorCheckPayload {
                label: check.label,
                ok: check.ok,
            })
            .collect(),
    })
}

#[tauri::command]
pub async fn installation_integrity_report() -> Result<InstallationIntegrityPayload, String> {
    let report = crate::background_read(|| Ok(build_installation_integrity_report())).await?;
    let rendered = report.render();
    Ok(InstallationIntegrityPayload {
        schema_version: report.schema_version,
        platform: report.platform,
        workspace: report.workspace,
        current_version: report.current_version,
        rendered,
        contract_rules: report
            .contract_rules
            .into_iter()
            .map(|rule| IntegrityContractRulePayload {
                category: rule.category,
                label: rule.label,
                value: rule.value,
                editable: rule.editable,
                description: rule.description,
            })
            .collect(),
        layout: report
            .layout
            .into_iter()
            .map(|entry| InstallationIntegrityEntryPayload {
                label: entry.label,
                relative_path: entry.relative_path,
                required: entry.required,
                present: entry.present,
                size_bytes: entry.size_bytes,
            })
            .collect(),
        version_checks: report
            .version_checks
            .into_iter()
            .map(|check| VersionAlignmentPayload {
                label: check.label,
                expected: check.expected,
                actual: check.actual,
                ok: check.ok,
            })
            .collect(),
        residues: report
            .residues
            .into_iter()
            .map(|residue| ResidueCandidatePayload {
                relative_path: residue.relative_path,
                reason: residue.reason,
                removable: residue.removable,
            })
            .collect(),
        issues: report.issues,
    })
}

#[tauri::command]
pub async fn regression_gate_report() -> Result<RegressionGateReportPayload, String> {
    crate::background_read(read_regression_gate).await
}

fn read_regression_gate() -> Result<RegressionGateReportPayload, String> {
    let report_path = workspace_root()
        .join("tmp")
        .join("regression-gate-report.json");
    let content = fs::read_to_string(&report_path)
        .map_err(|error| format!("failed to read regression gate report: {error}"))?;
    let mut payload: RegressionGateReportPayload = serde_json::from_str(&content)
        .map_err(|error| format!("invalid regression gate report: {error}"))?;
    payload.rendered = format!(
        "overall gate: {} | failing lanes: {} | warning lanes: {}",
        payload.overall_gate_status, payload.failing_lane_count, payload.warning_lane_count
    );
    Ok(payload)
}

#[tauri::command]
pub async fn unified_update_plan(
    channel: Option<String>,
) -> Result<UnifiedUpdatePlanPayload, String> {
    let report = crate::background_read(move || build_unified_update_plan(channel)).await?;
    let rendered = report.render();
    Ok(UnifiedUpdatePlanPayload {
        schema_version: report.schema_version,
        workspace: report.workspace,
        current_version: report.current_version,
        target_channel: report.target_channel,
        target_tag: report.target_tag,
        target_version: report.target_version,
        update_state: report.update_state,
        summary: report.summary,
        rendered,
        contract_rules: report
            .contract_rules
            .into_iter()
            .map(|rule| IntegrityContractRulePayload {
                category: rule.category,
                label: rule.label,
                value: rule.value,
                editable: rule.editable,
                description: rule.description,
            })
            .collect(),
        artifacts: report
            .artifacts
            .into_iter()
            .map(|artifact| UnifiedUpdateArtifactPayload {
                product: artifact.product,
                platform: artifact.platform,
                kind: artifact.kind,
                path: artifact.path,
                exists: artifact.exists,
            })
            .collect(),
    })
}

#[tauri::command]
pub async fn unified_update_preview(
    channel: Option<String>,
) -> Result<UnifiedUpdatePreviewPayload, String> {
    let report = crate::background_read(move || build_unified_update_preview(channel)).await?;
    let rendered = report.render();
    Ok(UnifiedUpdatePreviewPayload {
        schema_version: report.schema_version,
        channel: report.channel,
        target_version: report.target_version,
        overall_status: report.overall_status,
        blocking_issues: report.blocking_issues,
        removable_residue: report.removable_residue,
        rendered,
        steps: report
            .steps
            .into_iter()
            .map(|step| UnifiedUpdatePreviewStepPayload {
                label: step.label,
                status: step.status,
                detail: step.detail,
            })
            .collect(),
    })
}

#[tauri::command]
pub async fn latest_staged_update_record() -> Result<Option<StagedUpdateRecordPayload>, String> {
    Ok(crate::background_read(build_latest_staged_update_record)
        .await?
        .map(|record| StagedUpdateRecordPayload {
            rendered: record.render(),
            channel: record.channel,
            target_version: record.target_version,
            release_dir: record.release_dir,
            manifest_path: record.manifest_path,
            audit_path: record.audit_path,
        }))
}

#[tauri::command]
pub async fn update_source_config() -> Result<UpdateSourceConfigPayload, String> {
    let config = crate::background_read(build_read_update_source_config).await?;
    let rendered = config.render();
    Ok(UpdateSourceConfigPayload {
        schema_version: config.schema_version,
        catalog_path: config.catalog_path,
        artifact_root: config.artifact_root,
        download_dir: config.download_dir,
        rendered,
    })
}

#[tauri::command]
pub async fn latest_downloaded_update_record()
-> Result<Option<DownloadedUpdateRecordPayload>, String> {
    Ok(
        crate::background_read(build_latest_downloaded_update_record)
            .await?
            .map(|record| DownloadedUpdateRecordPayload {
                rendered: record.render(),
                channel: record.channel,
                target_version: record.target_version,
                download_dir: record.download_dir,
                manifest_path: record.manifest_path,
                downloaded_paths: record.downloaded_paths,
            }),
    )
}

#[tauri::command]
pub async fn latest_applied_update_record() -> Result<Option<AppliedUpdateRecordPayload>, String> {
    Ok(crate::background_read(build_latest_applied_update_record)
        .await?
        .map(|record| AppliedUpdateRecordPayload {
            rendered: record.render(),
            channel: record.channel,
            target_version: record.target_version,
            apply_dir: record.apply_dir,
            manifest_path: record.manifest_path,
            source_download_manifest_path: record.source_download_manifest_path,
        }))
}
