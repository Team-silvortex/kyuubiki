defmodule KyuubikiWeb.Orchestra.WorkflowReplayPolicy do
  @moduledoc "Pure replay eligibility rules used both when sealing and rechecking a graph."

  @pure_export_operators [
    "export.summary_json",
    "export.summary_csv",
    "export.alert_markdown",
    "export.diagnostics_bundle_markdown"
  ]

  @checkpoint_contract "kyuubiki.operator_task_batch_checkpoint_verification/v1"

  def replayable?(%{"state" => "finalizing"}), do: false
  def replayable?(%{"retry_safety" => "idempotent"}), do: true

  def replayable?(%{"retry_safety" => "checkpointed", "checkpoint" => checkpoint}),
    do: is_binary(checkpoint_digest(checkpoint))

  def replayable?(_recovery), do: false

  def checkpoint_digest(%{
        "operator_task_batch_checkpoint_verification_contract" => @checkpoint_contract,
        "status" => "verified",
        "checkpoint_digest" => digest
      })
      when is_binary(digest),
      do: if(valid_digest?(digest), do: digest)

  def checkpoint_digest(_checkpoint), do: nil

  def valid_digest?(digest), do: Regex.match?(~r/\A[0-9a-f]{64}\z/, digest)

  def for_graph(graph) do
    policy = Map.get(graph, "recovery_policy", %{})
    checkpoint = Map.get(policy, "checkpoint")

    retry_safety =
      case Map.get(policy, "retry_safety") do
        value when value in ["idempotent", "checkpointed", "checkpoint_required"] -> value
        _ -> infer_retry_safety(Map.get(graph, "nodes", []))
      end

    {retry_safety, checkpoint}
  end

  defp infer_retry_safety(nodes) when is_list(nodes) do
    nodes
    |> Enum.reduce("idempotent", fn node, current ->
      stricter_retry_safety(node_retry_safety(node), current)
    end)
  end

  defp infer_retry_safety(_nodes), do: "checkpoint_required"

  defp node_retry_safety(node) when is_map(node) do
    explicit = Map.get(node, "retry_safety") || Map.get(node, "replay_safety")

    cond do
      explicit in ["idempotent", "checkpointed", "checkpoint_required"] ->
        explicit

      Map.get(node, "kind") == "export" ->
        export_retry_safety(Map.get(node, "operator_id"))

      Map.get(node, "kind") in ["input", "solve", "transform", "extract", "condition", "output"] ->
        "idempotent"

      true ->
        "checkpoint_required"
    end
  end

  defp node_retry_safety(_node), do: "checkpoint_required"

  defp export_retry_safety(operator_id) when operator_id in @pure_export_operators,
    do: "idempotent"

  defp export_retry_safety(_operator_id), do: "checkpoint_required"

  defp stricter_retry_safety("checkpoint_required", _current), do: "checkpoint_required"
  defp stricter_retry_safety(_next, "checkpoint_required"), do: "checkpoint_required"
  defp stricter_retry_safety("checkpointed", _current), do: "checkpointed"
  defp stricter_retry_safety(_next, "checkpointed"), do: "checkpointed"
  defp stricter_retry_safety(_next, _current), do: "idempotent"
end
