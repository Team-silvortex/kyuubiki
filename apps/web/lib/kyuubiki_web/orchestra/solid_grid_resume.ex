defmodule KyuubikiWeb.Orchestra.SolidGridResume do
  @moduledoc "Explicit reuse of a verified prefix of the three-grid Tet10 study; never a partial report."

  alias KyuubikiWeb.AnalysisResultStore
  alias KyuubikiWeb.Jobs.Store
  alias KyuubikiWeb.Orchestra.{WorkflowRecoveryEnvelope, WorkflowSolveCheckpoint}
  alias KyuubikiWeb.Storage.DurableJson

  @workflow "workflow.solid-refinement-p2-v1"
  @ids ~w(solid_1 solid_2 solid_4)
  @key "tet10_completed_grid_prefix"
  @source "tet10_resume_from"
  @build_mismatch "solid_grid_resume_solver_build_mismatch"
  def source_key, do: @source

  def retain(%{"state" => "failed"} = ended, %{"workflow_id" => @workflow} = original, job) do
    with {:ok, execution} <- WorkflowRecoveryEnvelope.execution(original),
         true <- eligible?(execution["graph"]),
         :ok <- WorkflowSolveCheckpoint.verify(original, job.job_id),
         entries when is_map(entries) <- get_in(original, ["solve_checkpoints", "entries"]),
         [_ | _] = prefix <- Enum.take_while(Enum.take(@ids, 2), &Map.has_key?(entries, &1)),
         retained <- Map.take(entries, prefix),
         {:ok, build} <- common_build(retained) do
      capsule = %{
        "source" => job.job_id,
        "project" => job.project_id,
        "model_version" => job.model_version_id,
        "plan" => plan_digest(execution),
        "entries" => retained,
        "solver_build" => build
      }

      Map.put(ended, @key, Map.put(capsule, "sha256", digest(capsule)))
    else
      _ -> ended
    end
  end

  def retain(ended, _, _), do: ended

  def summary(%{"state" => "failed", @key => %{"entries" => entries, "solver_build" => build}})
      when is_map(entries) do
    if valid_build?(build), do: Enum.filter(@ids, &Map.has_key?(entries, &1)), else: []
  end

  def summary(_), do: []

  def prepare(attrs, execution) do
    case Map.fetch(execution["orchestration_context"], @source) do
      :error -> {:ok, nil}
      {:ok, source} -> load(source, attrs, execution)
    end
  end

  def load(source, attrs, execution) when is_binary(source) and byte_size(source) in 1..256 do
    with {:ok, %{status: :failed} = job} <- Store.get(source),
         true <-
           job.project_id == attrs.project_id and
             job.model_version_id == Map.get(attrs, :model_version_id),
         {:ok, %{"_workflow_recovery" => %{"state" => "failed", @key => capsule}}} <-
           AnalysisResultStore.get(source),
         true <-
           is_map(capsule) and capsule["source"] == source and
             capsule["project"] == job.project_id,
         true <- capsule["model_version"] == job.model_version_id,
         true <- capsule["sha256"] == digest(Map.delete(capsule, "sha256")),
         {:ok, build} <- common_build(capsule["entries"]),
         true <- capsule["solver_build"] == build,
         true <- eligible?(execution["graph"]) and capsule["plan"] == plan_digest(execution) do
      {:ok, capsule}
    else
      _ -> {:error, :solid_grid_resume_unavailable_or_mismatched}
    end
  end

  def load(_, _, _), do: {:error, :solid_grid_resume_unavailable_or_mismatched}

  def resolver(nil), do: nil

  def resolver(capsule) do
    fn node, payload, context, execute ->
      case solve(capsule, node, payload, context, execute) do
        {:error, :solid_grid_resume_solver_build_mismatch = cause} ->
          {:error, {:classified_solve_failure, @build_mismatch, cause}}

        {:error, {:rpc_error, @build_mismatch, _} = cause} ->
          {:error, {:classified_solve_failure, @build_mismatch, cause}}

        other ->
          other
      end
    end
  end

  def solve(capsule, node, payload, context, execute) do
    build = capsule["solver_build"]

    case Map.fetch(capsule["entries"], node["id"]) do
      :error ->
        # An older Agent may ignore the dispatch pin. Never commit that result.
        with {:ok, result} <- execute.(Map.put(payload, "_required_solver_build", build)),
             do: matching_result(result, build)

      {:ok, entry} ->
        request =
          WorkflowSolveCheckpoint.request(
            node,
            payload,
            Map.put(context, "job_id", capsule["source"])
          )

        if Map.take(entry, Map.keys(request)) === request and
             sha(entry["result_json"]) == entry["result_sha256"] do
          with {:ok, result} <- Jason.decode(entry["result_json"]),
               do: matching_result(result, build)
        else
          {:error, :solid_grid_resume_invocation_mismatch}
        end
    end
  end

  defp matching_result(result, build) do
    if valid_build?(build) and receipt_build(result) == build,
      do: {:ok, result},
      else: {:error, :solid_grid_resume_solver_build_mismatch}
  end

  defp common_build(entries) when is_map(entries) and map_size(entries) in 1..2 do
    builds =
      Enum.map(entries, fn
        {_id, %{"result_json" => json}} when is_binary(json) ->
          case Jason.decode(json) do
            {:ok, result} -> receipt_build(result)
            _ -> nil
          end

        _ ->
          nil
      end)

    case Enum.uniq(builds) do
      [build] -> if valid_build?(build), do: {:ok, build}, else: :error
      _ -> :error
    end
  end

  defp common_build(_), do: :error

  defp receipt_build(%{
         "_solver_provenance" => %{
           "operator_id" => "solve.solid_tetra_p2",
           "agent_build" => build
         }
       }),
       do: build

  defp receipt_build(_), do: nil

  defp valid_build?(%{"executable_sha256" => sha, "os" => os, "arch" => arch} = build)
       when map_size(build) == 3 and is_binary(sha) and byte_size(sha) == 64 and
              is_binary(os) and byte_size(os) in 1..32 and is_binary(arch) and
              byte_size(arch) in 1..32,
       do: Regex.match?(~r/\A[0-9a-f]{64}\z/, sha)

  defp valid_build?(_), do: false

  defp eligible?(%{"id" => @workflow, "version" => "1.0.0", "nodes" => nodes})
       when is_list(nodes) do
    Enum.all?(
      nodes,
      &(&1["kind"] in ["input", "output"] or
          (&1["kind"] == "solve" and &1["operator_id"] == "solve.solid_tetra_p2"))
    ) and
      Enum.sort(for n <- nodes, n["kind"] == "solve", do: n["id"]) == @ids
  end

  defp eligible?(_), do: false

  defp plan_digest(e) do
    digest(%{
      "contract" => "tet10-grid-prefix/v2",
      "orchestra_release" => to_string(Application.spec(:kyuubiki_web, :vsn)),
      "graph" => e["graph"],
      "input" => e["input_artifacts"],
      "context" => Map.drop(e["orchestration_context"], ["job_id", @source])
    })
  end

  defp digest(value), do: sha(DurableJson.encode!(value))
  defp sha(bytes), do: :crypto.hash(:sha256, bytes) |> Base.encode16(case: :lower)
end
