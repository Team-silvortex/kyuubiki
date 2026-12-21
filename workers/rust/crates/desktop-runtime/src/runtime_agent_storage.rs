use crate::runtime_options::RuntimeOptions;
use kyuubiki_protocol::{
    AGENT_ALLOWED_PEER_IPS_ENV, AGENT_TRUSTED_LAN_CONTROL_ENV, AgentNetworkAccessPolicy,
};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

/// A static local pool is polled by Orchestra. Its agents don't register
/// themselves. Use the same configured id (or host:port) as AgentPool.
pub(crate) fn configure_agent_route(
    env: &mut HashMap<String, String>,
    port: u16,
    options: RuntimeOptions,
) {
    if env.get("KYUUBIKI_DEPLOYMENT_MODE").map(String::as_str) != Some("local")
        || env.get("KYUUBIKI_AGENT_DISCOVERY").map(String::as_str) != Some("static")
        || ["KYUUBIKI_CLUSTER_API_TOKEN", "KYUUBIKI_ORCHESTRATOR_URL"]
            .iter()
            .any(|name| env.get(*name).is_some_and(|v| !v.trim().is_empty()))
    {
        env.entry("KYUUBIKI_ORCHESTRATOR_URL".into())
            .or_insert_with(|| options.orchestrator_url());
        return;
    }
    if env
        .get("KYUUBIKI_AGENT_ID")
        .is_some_and(|s| !s.trim().is_empty())
    {
        return;
    }
    let Some(endpoints) = env.get("KYUUBIKI_AGENT_ENDPOINTS") else {
        return;
    };
    for endpoint in endpoints.split(',').map(str::trim) {
        let (id, address) = endpoint.split_once('@').unwrap_or((endpoint, endpoint));
        let Some((host, number)) = address.rsplit_once(':') else {
            continue;
        };
        if matches!(host, "127.0.0.1" | "localhost")
            && number.parse::<u16>() == Ok(port)
            && !id.is_empty()
            && id.trim() == id
            && !id.chars().any(char::is_control)
        {
            env.insert("KYUUBIKI_AGENT_ID".into(), id.to_owned());
            return;
        }
    }
}

pub(crate) fn network_policy(
    env: &HashMap<String, String>,
) -> Result<AgentNetworkAccessPolicy, String> {
    AgentNetworkAccessPolicy::parse(env.get(AGENT_ALLOWED_PEER_IPS_ENV).map(String::as_str))?
        .with_trusted_lan_control(env.get(AGENT_TRUSTED_LAN_CONTROL_ENV).map(String::as_str))
}

pub(crate) fn network_config_line(env: &HashMap<String, String>) -> String {
    match network_policy(env) {
        Ok(policy) => format!(
            "agent-network-config: {} (explicit-peers={}; lan-control={}; apply=process_restart; running-policy=not-observed; authentication=false)",
            policy.mode(),
            policy.allowed_peer_ips().len(),
            policy.control_mode()
        ),
        Err(error) => format!(
            "agent-network-config: invalid ({error}; existing services unchanged; local Agent start/restart blocked)"
        ),
    }
}

pub(crate) fn execution_store_root(
    state: &Path,
    env: &HashMap<String, String>,
) -> Result<PathBuf, String> {
    let root = env
        .get("KYUUBIKI_AGENT_EXECUTION_STORE_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| state.join("agent-executions"));
    if !root.is_absolute()
        || root
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(
            "Agent execution store root must be an absolute path without parent traversal".into(),
        );
    }
    Ok(root)
}

pub(crate) fn agent_environment(
    state: &Path,
    port: u16,
    env: &HashMap<String, String>,
) -> Result<HashMap<String, String>, String> {
    network_policy(env)?;
    if env.contains_key("KYUUBIKI_AGENT_EXECUTION_STORE") {
        return Err("Managed Agents require KYUUBIKI_AGENT_EXECUTION_STORE_ROOT, not one shared KYUUBIKI_AGENT_EXECUTION_STORE".into());
    }
    let root = execution_store_root(state, env)?;
    // Reject symlinked ancestors before creating a managed persistence directory.
    for ancestor in root.ancestors() {
        match fs::symlink_metadata(ancestor) {
            Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => (),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            _ => return Err("Unsafe Agent execution store root".into()),
        }
    }
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder
        .create(&root)
        .map_err(|error| format!("Cannot prepare Agent execution store root: {error}"))?;
    let mut configured = env.clone();
    configured.insert(
        "KYUUBIKI_AGENT_EXECUTION_STORE".into(),
        root.join(format!("agent-{port}"))
            .to_string_lossy()
            .into_owned(),
    );
    Ok(configured)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_pool_gives_each_agent_its_own_identity_not_a_registration_url() {
        let base: HashMap<String, String> = [
            ("KYUUBIKI_DEPLOYMENT_MODE".into(), "local".into()),
            ("KYUUBIKI_AGENT_DISCOVERY".into(), "static".into()),
            (
                "KYUUBIKI_AGENT_ENDPOINTS".into(),
                "127.0.0.1:5001, west@127.0.0.1:5002".into(),
            ),
            ("KYUUBIKI_ORCHESTRATOR_PORT".into(), "6400".into()),
        ]
        .into();
        let options = RuntimeOptions::from_env(&base).unwrap();
        for (port, id) in [(5001, "127.0.0.1:5001"), (5002, "west")] {
            let mut env = base.clone();
            configure_agent_route(&mut env, port, options);
            assert_eq!(env["KYUUBIKI_AGENT_ID"], id);
            assert!(!env.contains_key("KYUUBIKI_ORCHESTRATOR_URL"));
        }
        for (key, value, url) in [
            (
                "KYUUBIKI_AGENT_DISCOVERY",
                "registry",
                "http://127.0.0.1:6400",
            ),
            (
                "KYUUBIKI_CLUSTER_API_TOKEN",
                "test",
                "http://127.0.0.1:6400",
            ),
            (
                "KYUUBIKI_ORCHESTRATOR_URL",
                "https://control.test",
                "https://control.test",
            ),
        ] {
            let mut env = base.clone();
            env.insert(key.into(), value.into());
            configure_agent_route(&mut env, 5001, options);
            assert_eq!(env["KYUUBIKI_ORCHESTRATOR_URL"], url);
            assert!(!env.contains_key("KYUUBIKI_AGENT_ID"));
        }
        let mut explicit = base;
        explicit.insert("KYUUBIKI_AGENT_ID".into(), "installed-id".into());
        configure_agent_route(&mut explicit, 5001, options);
        assert_eq!(explicit["KYUUBIKI_AGENT_ID"], "installed-id");
    }
    #[test]
    fn network_preflight_rejects_before_creating_managed_storage() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("kyuubiki-network-storage-{}", std::process::id()));
        assert!(!root.exists());
        let env = HashMap::from([(AGENT_ALLOWED_PEER_IPS_ENV.into(), "*".into())]);
        assert!(
            agent_environment(&root, 5001, &env)
                .unwrap_err()
                .contains(AGENT_ALLOWED_PEER_IPS_ENV)
        );
        assert!(!root.exists());
        assert!(network_config_line(&env).contains("invalid"));
    }

    #[test]
    fn network_config_summary_is_not_an_applied_policy_or_authentication_claim() {
        let env = HashMap::from([(
            AGENT_ALLOWED_PEER_IPS_ENV.into(),
            "192.0.2.1,::ffff:192.0.2.1".into(),
        )]);
        assert_eq!(network_policy(&env).unwrap().allowed_peer_ips().len(), 1);
        let summary = network_config_line(&env);
        assert!(summary.contains("explicit-peers=1"));
        assert!(summary.contains("running-policy=not-observed"));
        assert!(summary.contains("authentication=false"));
        assert!(summary.contains("lan-control=discovery_only"));
        let mut trusted = env.clone();
        trusted.insert(AGENT_TRUSTED_LAN_CONTROL_ENV.into(), "true".into());
        assert!(network_config_line(&trusted).contains("lan-control=trusted_lan_control"));
        assert!(network_config_line(&trusted).contains("authentication=false"));
    }

    #[test]
    fn invalid_lan_control_rejects_before_creating_managed_storage() {
        let root = std::env::temp_dir().canonicalize().unwrap().join(format!(
            "kyuubiki-lan-control-storage-{}",
            std::process::id()
        ));
        assert!(!root.exists());
        let env = HashMap::from([(AGENT_TRUSTED_LAN_CONTROL_ENV.into(), "secret-value".into())]);
        let error = agent_environment(&root, 5001, &env).unwrap_err();
        assert!(error.contains(AGENT_TRUSTED_LAN_CONTROL_ENV));
        assert!(!error.contains("secret-value"));
        assert!(!root.exists());
    }

    #[test]
    fn endpoints_have_separate_stable_stores_and_config_is_not_mutated() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("kyuubiki-agent-paths-{}", std::process::id()));
        let env = HashMap::new();
        let a = agent_environment(&root, 5001, &env).unwrap();
        let b = agent_environment(&root, 5002, &env).unwrap();
        assert_ne!(
            a["KYUUBIKI_AGENT_EXECUTION_STORE"],
            b["KYUUBIKI_AGENT_EXECUTION_STORE"]
        );
        assert_eq!(a, agent_environment(&root, 5001, &env).unwrap());
        assert!(env.is_empty());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn rejects_relative_roots_and_shared_agent_store_override() {
        let root = std::env::temp_dir();
        let env = HashMap::from([(
            "KYUUBIKI_AGENT_EXECUTION_STORE_ROOT".into(),
            "relative".into(),
        )]);
        assert!(agent_environment(&root, 5001, &env).is_err());
        let env = HashMap::from([("KYUUBIKI_AGENT_EXECUTION_STORE".into(), "shared".into())]);
        assert!(agent_environment(&root, 5001, &env).is_err());
    }
}
