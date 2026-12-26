use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::process::Stdio;

use kyuubiki_desktop_runtime::{
    HotServiceMode, ServiceMode, ServiceStatusSummary, append_desktop_provenance_record,
    hot_service_start as desktop_hot_service_start,
    hot_service_status as desktop_hot_service_status, hot_service_stop as desktop_hot_service_stop,
    prepare_desktop_provenance_ledger,
    read_global_language_preference as desktop_read_global_language_preference,
    read_runtime_log as read_shared_runtime_log,
    report_packaged_boot_ready as desktop_report_packaged_boot_ready,
    service_restart as desktop_service_restart, service_start as desktop_service_start,
    service_status as desktop_service_status, service_stop as desktop_service_stop,
    summarize_service_status as desktop_summarize_service_status,
    write_global_language_preference as desktop_write_global_language_preference,
};
use kyuubiki_installer::{
    Platform, doctor_report as build_doctor_report, parse_platform, validate_env_file,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};

include!("hub_desktop_status.rs");
include!("hub_desktop_launch.rs");
include!("hub_reports_projects.rs");
include!("hub_project_bundles.rs");
include!("hub_path_picker.rs");
mod beam_lese_report;
mod field_lese_report;
mod harness_report;
#[path = "../../../desktop-shared/native/lese.rs"]
mod lese;
mod lese_evidence;
mod model_credential;
mod stand_lese_report;
mod study_page;
#[path = "../../../desktop-shared/native/study_pipe.rs"]
mod study_pipe;
mod study_window;
mod truss_report;
include!("hub_study_export.rs");
include!("hub_commands.rs");
