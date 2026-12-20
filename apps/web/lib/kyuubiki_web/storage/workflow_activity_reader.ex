defmodule KyuubikiWeb.Storage.WorkflowActivityReader do
  @moduledoc false

  import Ecto.Query, only: [from: 2]

  alias KyuubikiWeb.{AnalysisResultStore, Storage}
  alias KyuubikiWeb.Storage.ResultRecord

  @fields ~w(state generation attempt owner_session_id)

  # Called under the existing lease on every dispatch and heartbeat. Do not
  # read a previous claim from a cache or use this for commits/checkpoints.
  def read(job_id) do
    if Storage.sqlite?(), do: sqlite(job_id), else: full(job_id)
  end

  defp sqlite(job_id) do
    # One multi-path extraction returns JSON, preserving types (in particular
    # true vs 1 and 1.0 vs 1) unlike individual SQLite scalar projections.
    query =
      from(r in ResultRecord,
        where: r.job_id == ^job_id,
        select:
          fragment(
            """
            CASE WHEN json_type(?, '$._workflow_recovery') = 'object'
            THEN json_extract(?, '$._workflow_recovery.state', '$._workflow_recovery.generation',
              '$._workflow_recovery.attempt', '$._workflow_recovery.owner_session_id') END
            """,
            r.payload,
            r.payload
          )
      )

    case apply(Storage.repo_module!(), :one, [query]) do
      nil ->
        # Non-recoverable legacy jobs have a different return contract.
        full(job_id)

      json ->
        case Jason.decode(json) do
          {:ok, [_, _, _, _] = fields} -> {:ok, Map.new(Enum.zip(@fields, fields))}
          _ -> :error
        end
    end
  end

  defp full(job_id) do
    case AnalysisResultStore.get(job_id) do
      {:ok, %{"_workflow_recovery" => recovery}} when is_map(recovery) ->
        {:ok, Map.take(recovery, @fields)}

      {:ok, %{"workflow_id" => id} = runtime} when is_binary(id) ->
        {:legacy_workflow, runtime}

      _ ->
        :error
    end
  end
end
