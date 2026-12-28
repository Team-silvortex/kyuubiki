// Compare deployment inputs, not display labels, probe history or array positions.
const targetFields = ["agent_id", "target_host", "ssh_user", "ssh_port", "remote_workspace",
  "control_mode", "orchestrator_url", "agent_port", "advertise_host", "model_artifact_max_bytes",
  "cluster_id", "certificate_id", "peer_endpoints"];
export const remoteNodeTargetKey = node => JSON.stringify(targetFields.map(field => node[field] ?? null));

export function resolveRemoteNode(nodes, expected) {
  if (!expected?.target_host || !expected.agent_id) throw new Error("Select a registered remote node first.");
  const key = remoteNodeTargetKey(expected);
  const matches = nodes.filter(node => remoteNodeTargetKey(node) === key);
  if (matches.length !== 1) throw new Error("Remote target changed, was removed or is ambiguous. Refresh nodes and select it again.");
  return matches[0];
}

export function createRemoteNodeExecutor({
  applyRemoteNodeToForm,
  currentRemoteAgentPayload,
  currentRemoteBootstrapPayload,
  invoke,
  invokeGuardedMutation,
  persistNodeState,
  runAction,
  stamp,
  workflowSnapshotFor,
}) {
  const validateMeshNode = (node) => {
    if ((node.control_mode || "orchestrated") !== "offline_mesh") {
      throw new Error("mesh preflight requires offline_mesh nodes");
    }
    if (!node.cluster_id?.trim()) {
      throw new Error("mesh preflight requires cluster_id");
    }
    if (!Array.isArray(node.peer_endpoints) || node.peer_endpoints.length === 0) {
      throw new Error("mesh preflight requires at least one peer endpoint");
    }
    return `cluster ${node.cluster_id} · peers ${node.peer_endpoints.length}`;
  };

  const runNodeAction = async (name, node, actionKind, runner, onSuccess) => {
    let result;
    try {
      result = await runAction(name, runner);
    } catch (error) {
      await persistNodeState(node, {
        last_probe_status: "failed",
        last_probe_summary: error.message || String(error),
        last_probe_unix_ms: stamp(),
        last_action: `${actionKind}_failed`,
        last_action_unix_ms: stamp(),
        workflowSnapshot: workflowSnapshotFor(node, actionKind, "failed", error.message || String(error)),
      });
      throw error;
    }
    const successPatch = onSuccess(result);
    try {
      await persistNodeState(node, {
        ...successPatch, last_action: actionKind, last_action_unix_ms: stamp(),
        workflowSnapshot: workflowSnapshotFor(node, actionKind, "succeeded",
          successPatch.last_probe_summary || (typeof result === "string" ? result : `${actionKind} succeeded`)),
      });
    } catch (cause) {
      const error = new Error(`${actionKind} succeeded on ${node.target_host}, but its receipt could not be saved. Verify the node before continuing: ${cause.message || cause}`);
      error.requiresReview = true;
      throw error;
    }
    return result;
  };

  const executeNodeAction = async (expected, actionKind) => {
    const registry = await invoke("remote_node_registry");
    const node = resolveRemoteNode(registry.nodes || [], expected);
    applyRemoteNodeToForm(node);
    if (actionKind === "probe") {
      return runNodeAction("probe-remote-node-card", node, "probe", () =>
        invokeGuardedMutation("probe_remote_node", {
          remoteBootstrap: currentRemoteBootstrapPayload(),
        }),
        (result) => ({
          last_probe_status: "ok",
          last_probe_summary: result,
          last_probe_unix_ms: stamp(),
        }),
      );
    }
    if (actionKind === "bootstrap") {
      return runNodeAction("remote-bootstrap-card", node, "bootstrap", () =>
        invokeGuardedMutation("remote_bootstrap", {
          remoteBootstrap: currentRemoteBootstrapPayload(),
        }),
        () => ({}),
      );
    }
    if (actionKind === "start") {
      return runNodeAction("remote-start-agent-card", node, "start_agent", () =>
        invokeGuardedMutation("remote_start_agent", {
          remoteAgent: currentRemoteAgentPayload(),
        }),
        (result) => ({
          last_probe_summary: typeof result === "string" ? result : "remote solver agent started",
        }),
      );
    }
    if (actionKind === "mesh-preflight") {
      const meshSummary = validateMeshNode(node);
      return runNodeAction("remote-mesh-preflight-card", node, "mesh_preflight", async () => {
        const result = await invokeGuardedMutation("probe_remote_node", {
          remoteBootstrap: currentRemoteBootstrapPayload(),
        });
        return `${meshSummary} · ${result}`;
      }, (result) => ({
        last_probe_status: "ok",
        last_probe_summary: `mesh preflight ok · ${result}`,
        last_probe_unix_ms: stamp(),
      }));
    }
    throw new Error("Unknown remote node action");
  };

  return {
    executeNodeAction,
    runNodeAction,
    validateMeshNode,
  };
}
