use std::env;
use std::path::PathBuf;

use kyuubiki_installer::{
    active_agent_binary, active_desktop_bundle_root, agent_update_status,
    credential_storage_contract, cross_platform_audit_report,
    default_remote_artifact_delivery_manifest, default_remote_deployment_dry_run,
    default_remote_deployment_journal, default_remote_deployment_plan,
    default_remote_host_trust_plan, default_remote_ssh_fixture_plan,
    default_remote_ssh_fixture_report, desktop_bundle_set_status, embedded_runtime_report,
    exit_on_err, export_launch_config, fetch_operator_package, fetch_operator_package_into,
    init_env, install_agent_update_package, install_desktop_bundle_set, install_operator_package,
    install_operator_package_into, install_runtime_payload, installation_integrity_report,
    launch_managed_agent, linux_desktop_dependency_plan, managed_operator_package_status,
    managed_operator_package_status_in, operator_package_preflight, parse_platform,
    prepare_agent_update_package, prepare_desktop_bundle_set, prepare_layout,
    prepare_staged_update, print_help, remote_deployment_roadmap, repair_installation,
    rollback_agent_update, rollback_desktop_bundle_set, rollback_runtime_payload,
    run_agent_rolling_qualification, run_agent_solver_operational_qualification,
    run_agent_update_qualification, run_desktop_bundle_qualification, run_doctor,
    run_fleet_update_qualification, run_runtime_payload_qualification, runtime_payload_status,
    seal_agent_update_package, seal_desktop_bundle_set, seal_runtime_payload, stage_release,
    unified_update_plan, unified_update_preview, uninstall_operator_package,
    uninstall_operator_package_from, validate_env_file, verify_desktop_bundle_set,
    write_agent_rolling_qualification_report, write_agent_solver_operational_qualification_report,
    write_agent_update_qualification_report, write_desktop_bundle_qualification_report,
    write_fleet_update_qualification_report, write_operator_package_preflight_outcome,
    write_runtime_payload_qualification_report,
};

fn main() {
    let mut args = env::args().skip(1);
    let command = args.next().unwrap_or_else(|| "help".to_string());

    match command.as_str() {
        "help" | "--help" | "-h" => print_help(),
        "project-operator" => {
            exit_on_err(kyuubiki_installer::project_operator_command(args.collect()))
        }
        "prepare-operator-distribution" => {
            let values: Vec<_> = args.collect();
            let result = (|| {
                if values.len() < 3 {
                    return Err("usage: prepare-operator-distribution <manifest> <output> <rust-target>=<library> ...".to_string());
                }
                let artifacts = values[2..]
                    .iter()
                    .map(|value| {
                        let (rust_target, library_path) = value
                            .split_once('=')
                            .ok_or("artifact requires rust-target=library")?;
                        Ok(kyuubiki_installer::OperatorReleaseArtifact {
                            rust_target: rust_target.into(),
                            library_path: PathBuf::from(library_path),
                        })
                    })
                    .collect::<Result<Vec<_>, String>>()?;
                let distribution = kyuubiki_installer::prepare_operator_distribution(
                    &PathBuf::from(&values[0]),
                    &artifacts,
                    &PathBuf::from(&values[1]),
                )?;
                serde_json::to_string_pretty(&distribution).map_err(|e| e.to_string())
            })();
            exit_on_err(result);
        }
        "doctor" => run_doctor(),
        "installation-integrity" => println!("{}", installation_integrity_report().render()),
        "credential-storage" => println!("{}", credential_storage_contract().render()),
        "cross-platform-audit" => println!("{}", cross_platform_audit_report().render()),
        "linux-desktop-deps" => println!("{}", linux_desktop_dependency_plan().render()),
        "embedded-runtimes" => exit_on_err(embedded_runtime_report().map(|report| report.render())),
        "runtime-payload-status" => {
            exit_on_err(runtime_payload_status().map(|report| report.render()))
        }
        "agent-update-status" => exit_on_err(agent_update_status().map(|report| report.render())),
        "desktop-bundle-status" => {
            exit_on_err(desktop_bundle_set_status().map(|report| report.render()))
        }
        "active-desktop-bundle-root" => {
            exit_on_err(active_desktop_bundle_root().map(|path| path.display().to_string()))
        }
        "active-agent-binary" => {
            exit_on_err(active_agent_binary().map(|path| path.display().to_string()))
        }
        "launch-managed-agent" => match launch_managed_agent(&args.collect::<Vec<_>>()) {
            Ok(code) => std::process::exit(code),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        },
        "install-agent-update" => {
            let Some(path) = args.next() else {
                eprintln!("missing package path for install-agent-update");
                std::process::exit(1);
            };
            exit_on_err(
                install_agent_update_package(&PathBuf::from(path)).map(|record| record.render()),
            )
        }
        "rollback-agent-update" => {
            exit_on_err(rollback_agent_update().map(|record| record.render()))
        }
        "install-desktop-bundle-set" => {
            let Some(path) = args.next() else {
                eprintln!("missing package path for install-desktop-bundle-set");
                std::process::exit(1);
            };
            exit_on_err(
                install_desktop_bundle_set(&PathBuf::from(path)).map(|record| record.render()),
            )
        }
        "rollback-desktop-bundle-set" => {
            exit_on_err(rollback_desktop_bundle_set().map(|record| record.render()))
        }
        "prepare-desktop-bundle-set" => {
            let Some(source) = args.next() else {
                eprintln!("missing source root for prepare-desktop-bundle-set");
                std::process::exit(1);
            };
            let Some(package) = args.next() else {
                eprintln!("missing package root for prepare-desktop-bundle-set");
                std::process::exit(1);
            };
            let Some(version) = args.next() else {
                eprintln!("missing version for prepare-desktop-bundle-set");
                std::process::exit(1);
            };
            let platform = parse_platform(args.next());
            exit_on_err(
                prepare_desktop_bundle_set(
                    &PathBuf::from(source),
                    &PathBuf::from(package),
                    &version,
                    platform,
                )
                .map(|manifest| format!("prepared desktop bundle set: {}", manifest.version)),
            )
        }
        "seal-desktop-bundle-set" => {
            let Some(package) = args.next() else {
                eprintln!("missing package root for seal-desktop-bundle-set");
                std::process::exit(1);
            };
            let Some(version) = args.next() else {
                eprintln!("missing version for seal-desktop-bundle-set");
                std::process::exit(1);
            };
            let platform = parse_platform(args.next());
            exit_on_err(
                seal_desktop_bundle_set(&PathBuf::from(package), &version, platform)
                    .map(|manifest| format!("sealed desktop bundle set: {}", manifest.version)),
            )
        }
        "verify-desktop-bundle-set" => {
            let Some(package) = args.next() else {
                eprintln!("missing package root for verify-desktop-bundle-set");
                std::process::exit(1);
            };
            let platform = parse_platform(args.next());
            exit_on_err(
                verify_desktop_bundle_set(&PathBuf::from(package), platform)
                    .map(|manifest| format!("verified desktop bundle set: {}", manifest.version)),
            )
        }
        "seal-agent-update" => {
            let Some(path) = args.next() else {
                eprintln!("missing package path for seal-agent-update");
                std::process::exit(1);
            };
            let Some(version) = args.next() else {
                eprintln!("missing version for seal-agent-update");
                std::process::exit(1);
            };
            let platform = parse_platform(args.next());
            exit_on_err(
                seal_agent_update_package(&PathBuf::from(path), &version, platform)
                    .map(|manifest| format!("sealed agent update: {}", manifest.version)),
            )
        }
        "prepare-agent-update" => {
            let Some(binary) = args.next() else {
                eprintln!("missing binary path for prepare-agent-update");
                std::process::exit(1);
            };
            let Some(package) = args.next() else {
                eprintln!("missing package path for prepare-agent-update");
                std::process::exit(1);
            };
            let Some(version) = args.next() else {
                eprintln!("missing version for prepare-agent-update");
                std::process::exit(1);
            };
            let platform = parse_platform(args.next());
            exit_on_err(
                prepare_agent_update_package(
                    &PathBuf::from(binary),
                    &PathBuf::from(package),
                    &version,
                    platform,
                )
                .map(|manifest| format!("prepared agent update: {}", manifest.version)),
            )
        }
        "qualify-agent-update" => {
            let Some(first_binary) = args.next() else {
                eprintln!("missing first binary path for qualify-agent-update");
                std::process::exit(1);
            };
            let Some(second_binary) = args.next() else {
                eprintln!("missing second binary path for qualify-agent-update");
                std::process::exit(1);
            };
            let Some(work_root) = args.next() else {
                eprintln!("missing work root for qualify-agent-update");
                std::process::exit(1);
            };
            let Some(first_version) = args.next() else {
                eprintln!("missing first version for qualify-agent-update");
                std::process::exit(1);
            };
            let Some(second_version) = args.next() else {
                eprintln!("missing second version for qualify-agent-update");
                std::process::exit(1);
            };
            let output = args.next().map(PathBuf::from);
            exit_on_err(
                run_agent_update_qualification(
                    &PathBuf::from(first_binary),
                    &PathBuf::from(second_binary),
                    &PathBuf::from(work_root),
                    &first_version,
                    &second_version,
                )
                .and_then(|report| match output {
                    Some(path) => {
                        write_agent_update_qualification_report(&report, &path)?;
                        Ok(format!(
                            "agent update qualification passed: {}",
                            path.display()
                        ))
                    }
                    None => {
                        serde_json::to_string_pretty(&report).map_err(|error| error.to_string())
                    }
                }),
            )
        }
        "qualify-desktop-bundle-set" => {
            let Some(first_source) = args.next() else {
                eprintln!("missing first source root for qualify-desktop-bundle-set");
                std::process::exit(1);
            };
            let Some(second_source) = args.next() else {
                eprintln!("missing second source root for qualify-desktop-bundle-set");
                std::process::exit(1);
            };
            let Some(work_root) = args.next() else {
                eprintln!("missing work root for qualify-desktop-bundle-set");
                std::process::exit(1);
            };
            let Some(first_version) = args.next() else {
                eprintln!("missing first version for qualify-desktop-bundle-set");
                std::process::exit(1);
            };
            let Some(second_version) = args.next() else {
                eprintln!("missing second version for qualify-desktop-bundle-set");
                std::process::exit(1);
            };
            let output = args.next().map(PathBuf::from);
            exit_on_err(
                run_desktop_bundle_qualification(
                    &PathBuf::from(first_source),
                    &PathBuf::from(second_source),
                    &PathBuf::from(work_root),
                    &first_version,
                    &second_version,
                )
                .and_then(|report| match output {
                    Some(path) => {
                        write_desktop_bundle_qualification_report(&report, &path)?;
                        Ok(format!(
                            "desktop bundle qualification passed: {}",
                            path.display()
                        ))
                    }
                    None => {
                        serde_json::to_string_pretty(&report).map_err(|error| error.to_string())
                    }
                }),
            )
        }
        "qualify-agent-solver-operational" => {
            let Some(agent_binary) = args.next() else {
                eprintln!("missing agent binary path for qualify-agent-solver-operational");
                std::process::exit(1);
            };
            let Some(work_root) = args.next() else {
                eprintln!("missing work root for qualify-agent-solver-operational");
                std::process::exit(1);
            };
            let Some(package_version) = args.next() else {
                eprintln!("missing package version for qualify-agent-solver-operational");
                std::process::exit(1);
            };
            let output = args.next().map(PathBuf::from);
            exit_on_err(
                run_agent_solver_operational_qualification(
                    &PathBuf::from(agent_binary),
                    &PathBuf::from(work_root),
                    &package_version,
                )
                .and_then(|report| match output {
                    Some(path) => {
                        write_agent_solver_operational_qualification_report(&report, &path)?;
                        Ok(format!(
                            "agent solver operational qualification passed: {}",
                            path.display()
                        ))
                    }
                    None => {
                        serde_json::to_string_pretty(&report).map_err(|error| error.to_string())
                    }
                }),
            )
        }
        "qualify-runtime-payload" => {
            let Some(first_binary) = args.next() else {
                eprintln!("missing first binary path for qualify-runtime-payload");
                std::process::exit(1);
            };
            let Some(second_binary) = args.next() else {
                eprintln!("missing second binary path for qualify-runtime-payload");
                std::process::exit(1);
            };
            let Some(work_root) = args.next() else {
                eprintln!("missing work root for qualify-runtime-payload");
                std::process::exit(1);
            };
            let Some(first_version) = args.next() else {
                eprintln!("missing first version for qualify-runtime-payload");
                std::process::exit(1);
            };
            let Some(second_version) = args.next() else {
                eprintln!("missing second version for qualify-runtime-payload");
                std::process::exit(1);
            };
            let output = args.next().map(PathBuf::from);
            exit_on_err(
                run_runtime_payload_qualification(
                    &PathBuf::from(first_binary),
                    &PathBuf::from(second_binary),
                    &PathBuf::from(work_root),
                    &first_version,
                    &second_version,
                )
                .and_then(|report| match output {
                    Some(path) => {
                        write_runtime_payload_qualification_report(&report, &path)?;
                        Ok(format!(
                            "runtime payload qualification passed: {}",
                            path.display()
                        ))
                    }
                    None => {
                        serde_json::to_string_pretty(&report).map_err(|error| error.to_string())
                    }
                }),
            )
        }
        "qualify-fleet-update" => {
            exit_on_err(run_fleet_update_qualification_command(args.collect()))
        }
        "qualify-agent-rolling-replacement" => {
            exit_on_err(run_agent_rolling_qualification_command(args.collect()))
        }
        "plan-runtime-data" => {
            let values = args.collect::<Vec<_>>();
            exit_on_err(match values.as_slice() {
                [source, verification] => kyuubiki_installer::plan_runtime_data(
                    &PathBuf::from(source),
                    &PathBuf::from(verification),
                )
                .and_then(|review| {
                    serde_json::to_string_pretty(&review).map_err(|e| e.to_string())
                }),
                _ => Err("expected plan-runtime-data <payload> <verified-json>".into()),
            })
        }
        "install-runtime-payload" => {
            let values = args.collect::<Vec<_>>();
            let result = match values.as_slice() {
                [source] => install_runtime_payload(&PathBuf::from(source)),
                [source, flag, proof, approval, digest] if flag == "--data-verification" && approval == "--expect-candidate-sha256" => {
                    kyuubiki_installer::install_runtime_payload_with_data(
                        &PathBuf::from(source), &PathBuf::from(proof), digest
                    )
                }
                _ => Err("expected install-runtime-payload <payload> [--data-verification <verified-json> --expect-candidate-sha256 <digest>]".into()),
            };
            exit_on_err(result.map(|record| record.render()))
        }
        "rollback-runtime-payload" => {
            exit_on_err(rollback_runtime_payload().map(|record| record.render()))
        }
        "seal-runtime-payload" => {
            let Some(path) = args.next() else {
                eprintln!("missing payload path for seal-runtime-payload");
                std::process::exit(1);
            };
            let Some(version) = args.next() else {
                eprintln!("missing version for seal-runtime-payload");
                std::process::exit(1);
            };
            let platform = parse_platform(args.next());
            exit_on_err(
                seal_runtime_payload(&PathBuf::from(path), &version, platform)
                    .map(|manifest| format!("sealed runtime payload: {manifest}")),
            )
        }
        "operator-package-preflight" => {
            let Some(packages_root) = args.next() else {
                eprintln!("missing packages root for operator-package-preflight");
                print_help();
                std::process::exit(1);
            };
            let packages_root = PathBuf::from(packages_root);
            match parse_operator_package_preflight_flags(args.collect()) {
                Ok(flags) => exit_on_err(run_operator_package_preflight_command(
                    &packages_root,
                    flags,
                )),
                Err(error) => {
                    eprintln!("{error}");
                    print_help();
                    std::process::exit(1);
                }
            }
        }
        "operator-package-status" => match parse_operator_package_store_flag(args.collect()) {
            Ok(store_root) => exit_on_err(
                store_root
                    .as_deref()
                    .map(managed_operator_package_status_in)
                    .unwrap_or_else(managed_operator_package_status)
                    .and_then(pretty_json),
            ),
            Err(error) => exit_on_err(Err(error)),
        },
        "install-store-operator" | "stage-store-operator-variant" => {
            exit_on_err(kyuubiki_installer::store_operator_command(
                args.collect(),
                command == "stage-store-operator-variant",
            ))
        }
        "install-operator-package" => {
            let Some(package_root) = args.next() else {
                exit_on_err(Err(
                    "missing package root for install-operator-package".to_string()
                ));
                return;
            };
            match parse_operator_package_store_flag(args.collect()) {
                Ok(Some(store_root)) => exit_on_err(
                    install_operator_package_into(&PathBuf::from(package_root), &store_root)
                        .and_then(pretty_json),
                ),
                Ok(None) => exit_on_err(
                    install_operator_package(&PathBuf::from(package_root)).and_then(pretty_json),
                ),
                Err(error) => exit_on_err(Err(error)),
            }
        }
        "fetch-operator-package" => {
            let Some(central_url) = args.next() else {
                exit_on_err(Err(
                    "missing central URL for fetch-operator-package".to_string()
                ));
                return;
            };
            let Some(package_id) = args.next() else {
                exit_on_err(Err(
                    "missing package id for fetch-operator-package".to_string()
                ));
                return;
            };
            let Some(package_version) = args.next() else {
                exit_on_err(Err(
                    "missing package version for fetch-operator-package".to_string()
                ));
                return;
            };
            let token = env::var("KYUUBIKI_ORCHESTRA_TOKEN").ok();
            match parse_operator_package_store_flag(args.collect()) {
                Ok(Some(store_root)) => exit_on_err(
                    fetch_operator_package_into(
                        &central_url,
                        &package_id,
                        &package_version,
                        &store_root,
                        token.as_deref(),
                    )
                    .and_then(pretty_json),
                ),
                Ok(None) => exit_on_err(
                    fetch_operator_package(
                        &central_url,
                        &package_id,
                        &package_version,
                        token.as_deref(),
                    )
                    .and_then(pretty_json),
                ),
                Err(error) => exit_on_err(Err(error)),
            }
        }
        "uninstall-operator-package" => {
            let Some(package_id) = args.next() else {
                exit_on_err(Err(
                    "missing package id for uninstall-operator-package".to_string()
                ));
                return;
            };
            match parse_operator_package_store_flag(args.collect()) {
                Ok(Some(store_root)) => exit_on_err(
                    uninstall_operator_package_from(&store_root, &package_id).and_then(pretty_json),
                ),
                Ok(None) => {
                    exit_on_err(uninstall_operator_package(&package_id).and_then(pretty_json))
                }
                Err(error) => exit_on_err(Err(error)),
            }
        }
        "update-plan" => {
            let channel = args.next();
            exit_on_err(unified_update_plan(channel).map(|report| report.render()))
        }
        "update-preview" => {
            let channel = args.next();
            exit_on_err(unified_update_preview(channel).map(|report| report.render()))
        }
        "prepare-staged-update" => {
            let channel = args.next();
            let platform = parse_platform(args.next());
            let target_dir = args.next().map(PathBuf::from);
            exit_on_err(
                prepare_staged_update(channel, platform, target_dir).map(|report| report.render()),
            )
        }
        "remote-deployment-roadmap" => println!("{}", remote_deployment_roadmap().render()),
        "remote-deployment-plan" => println!("{}", default_remote_deployment_plan().render()),
        "remote-deployment-journal" => println!("{}", default_remote_deployment_journal().render()),
        "remote-artifacts" => exit_on_err(
            default_remote_artifact_delivery_manifest().map(|manifest| manifest.render()),
        ),
        "remote-deployment-dry-run" => {
            println!("{}", default_remote_deployment_dry_run().render())
        }
        "remote-host-trust" => println!("{}", default_remote_host_trust_plan().render()),
        "remote-ssh-fixture" => println!("{}", default_remote_ssh_fixture_report().render()),
        "remote-ssh-fixture-plan" => println!("{}", default_remote_ssh_fixture_plan().render()),
        "repair-installation" => exit_on_err(repair_installation()),
        "validate-env" => exit_on_err(validate_env_file()),
        "init-env" => {
            let force = args.any(|arg| arg == "--force");
            exit_on_err(init_env(force));
        }
        "prepare-layout" => exit_on_err(prepare_layout()),
        "export-launch" => {
            let platform = parse_platform(args.next());
            print!("{}", export_launch_config(platform));
        }
        "stage-release" => {
            let platform = parse_platform(args.next());
            let target_dir = args.next().map(PathBuf::from);
            exit_on_err(stage_release(platform, target_dir));
        }
        "bootstrap" => {
            run_doctor();
            exit_on_err(prepare_layout());
            exit_on_err(init_env(false));
            exit_on_err(validate_env_file());
        }
        other => {
            eprintln!("unknown command: {other}");
            print_help();
            std::process::exit(1);
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
struct OperatorPackagePreflightFlags {
    output_path: Option<PathBuf>,
    fail_on_rejected: bool,
    fail_on_readiness_warnings: bool,
}

fn parse_operator_package_store_flag(args: Vec<String>) -> Result<Option<PathBuf>, String> {
    match args.as_slice() {
        [] => Ok(None),
        [flag, path] if flag == "--store-root" => Ok(Some(PathBuf::from(path))),
        [flag] if flag == "--store-root" => Err("missing value for --store-root".to_string()),
        _ => Err("expected only --store-root <path>".to_string()),
    }
}

fn pretty_json(value: impl serde::Serialize) -> Result<String, String> {
    serde_json::to_string_pretty(&value).map_err(|error| error.to_string())
}

fn run_fleet_update_qualification_command(args: Vec<String>) -> Result<String, String> {
    if !(5..=7).contains(&args.len()) {
        return Err(
            "qualify-fleet-update requires first-binary second-binary work-root first-version second-version [out] [agent-count]"
                .to_string(),
        );
    }
    let output = args.get(5).map(PathBuf::from);
    let agent_count = args
        .get(6)
        .map(|value| {
            value
                .parse::<usize>()
                .map_err(|_| "agent-count must be an integer".to_string())
        })
        .transpose()?
        .unwrap_or(2);
    run_fleet_update_qualification(
        &PathBuf::from(&args[0]),
        &PathBuf::from(&args[1]),
        &PathBuf::from(&args[2]),
        &args[3],
        &args[4],
        agent_count,
    )
    .and_then(|report| match output {
        Some(path) => {
            write_fleet_update_qualification_report(&report, &path)?;
            Ok(format!(
                "fleet update qualification passed: {}",
                path.display()
            ))
        }
        None => serde_json::to_string_pretty(&report).map_err(|error| error.to_string()),
    })
}

fn run_agent_rolling_qualification_command(args: Vec<String>) -> Result<String, String> {
    if !(5..=6).contains(&args.len()) {
        return Err(
            "qualify-agent-rolling-replacement requires first-binary second-binary work-root first-version second-version [out]"
                .to_string(),
        );
    }
    let output = args.get(5).map(PathBuf::from);
    run_agent_rolling_qualification(
        &PathBuf::from(&args[0]),
        &PathBuf::from(&args[1]),
        &PathBuf::from(&args[2]),
        &args[3],
        &args[4],
    )
    .and_then(|report| match output {
        Some(path) => {
            write_agent_rolling_qualification_report(&report, &path)?;
            Ok(format!(
                "Agent rolling replacement qualification passed: {}",
                path.display()
            ))
        }
        None => serde_json::to_string_pretty(&report).map_err(|error| error.to_string()),
    })
}

fn parse_operator_package_preflight_flags(
    args: Vec<String>,
) -> Result<OperatorPackagePreflightFlags, String> {
    let mut flags = OperatorPackagePreflightFlags::default();
    let mut output_path = None;
    let mut index = 0;
    while index < args.len() {
        match args[index].as_str() {
            "--out" => {
                let Some(path) = args.get(index + 1) else {
                    return Err("missing value for --out".to_string());
                };
                output_path = Some(PathBuf::from(path));
                index += 2;
            }
            "--fail-on-rejected" => {
                flags.fail_on_rejected = true;
                index += 1;
            }
            "--fail-on-readiness-warnings" => {
                flags.fail_on_readiness_warnings = true;
                index += 1;
            }
            other => return Err(format!("unknown operator-package-preflight flag: {other}")),
        }
    }
    flags.output_path = output_path;
    Ok(flags)
}

fn run_operator_package_preflight_command(
    packages_root: &std::path::Path,
    flags: OperatorPackagePreflightFlags,
) -> Result<String, String> {
    if let Some(output_path) = flags.output_path {
        let outcome = operator_package_preflight(packages_root)?;
        write_operator_package_preflight_outcome(&outcome, &output_path)?;
        outcome.ensure_no_rejections().or_else(|error| {
            if flags.fail_on_rejected {
                Err(error)
            } else {
                Ok(())
            }
        })?;
        outcome.ensure_no_readiness_warnings().or_else(|error| {
            if flags.fail_on_readiness_warnings {
                Err(error)
            } else {
                Ok(())
            }
        })?;
        return Ok(format!("wrote {}", output_path.display()));
    }

    let outcome = operator_package_preflight(packages_root)?;
    let json = outcome.json.clone();
    outcome.ensure_no_rejections().or_else(|error| {
        if flags.fail_on_rejected {
            Err(error)
        } else {
            Ok(())
        }
    })?;
    outcome.ensure_no_readiness_warnings().or_else(|error| {
        if flags.fail_on_readiness_warnings {
            Err(error)
        } else {
            Ok(())
        }
    })?;
    Ok(json)
}

#[cfg(test)]
mod tests {
    use super::parse_operator_package_store_flag;
    use std::path::PathBuf;

    #[test]
    fn operator_package_store_flag_defaults_to_platform_store() {
        assert_eq!(
            parse_operator_package_store_flag(Vec::new()).expect("parse defaults"),
            None
        );
    }

    #[test]
    fn operator_package_store_flag_accepts_one_explicit_path() {
        assert_eq!(
            parse_operator_package_store_flag(vec![
                "--store-root".to_string(),
                "tmp/operator-store".to_string(),
            ])
            .expect("parse store root"),
            Some(PathBuf::from("tmp/operator-store"))
        );
    }

    #[test]
    fn operator_package_store_flag_rejects_ambiguous_arguments() {
        assert!(parse_operator_package_store_flag(vec!["--store-root".to_string()]).is_err());
        assert!(parse_operator_package_store_flag(vec!["unexpected".to_string()]).is_err());
    }
}
