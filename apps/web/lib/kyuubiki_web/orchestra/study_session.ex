defmodule KyuubikiWeb.Orchestra.StudySession do
  @moduledoc """
  A session is a single durable workflow job, not an authorization token.
  A host can request the next drained boundary, never supply execution state.
  Revisions count accepted segments; runner generations also count crash recovery.
  """

  alias KyuubikiWeb.Orchestra.{WorkflowExecutionEnvelope, WorkflowReplayPolicy}
  alias KyuubikiWeb.Storage.DurableJson

  @schema "kyuubiki.study-session/v1"
  @controllers ~w(workbench headless)
  @invalid {:error, :invalid_study_session}
  @corrupt {:error, :invalid_study_checkpoint}
  @conflict {:error, :study_session_conflict}

  def schema, do: @schema
  def valid_id?(id), do: is_binary(id) and Regex.match?(~r/\A[0-9a-f]{32}\z/, id)

  def new(
        %{
          "schema_version" => @schema,
          "session_id" => id,
          "controller" => source,
          "stop_after" => stop
        } = params,
        attrs,
        graph
      )
      when source in @controllers and is_integer(stop) do
    keys = ~w(schema_version session_id controller stop_after graph input_artifacts project_id
              model_version_id control_mode orch_id orch_session_id cluster_id)

    if valid_id?(id) and Map.keys(params) -- keys == [] and valid_bindings?(params) and
         matches_identity?(params["project_id"], attrs.project_id) and
         matches_identity?(params["model_version_id"], attrs.model_version_id) and
         is_binary(graph["id"]) and graph["id"] != "" and stop in 1..length(graph["nodes"]) do
      {:ok,
       %{
         "schema_version" => @schema,
         "session_id" => id,
         "project_id" => attrs.project_id,
         "model_version_id" => attrs.model_version_id,
         "workflow_id" => graph["id"],
         "node_ids" => Enum.map(graph["nodes"], & &1["id"]),
         "total_nodes" => length(graph["nodes"]),
         "segments" => [segment(source, 0, stop)]
       }}
    else
      @invalid
    end
  end

  def new(_, _, _), do: @invalid

  # Never let an explicitly supplied binding fall through to a host default.
  defp valid_bindings?(params) do
    params
    |> Map.take(~w(project_id control_mode orch_id orch_session_id cluster_id))
    |> Enum.all?(fn {_, value} -> is_binary(value) and String.trim(value) != "" end)
  end

  defp matches_identity?(nil, _), do: true
  defp matches_identity?(id, id) when is_binary(id), do: String.trim(id) != ""
  defp matches_identity?(_, _), do: false

  def initialize(recovery, %{"study_session" => seed}) do
    if WorkflowReplayPolicy.replayable?(recovery) do
      {:ok, seal(recovery, Map.put(seed, "receipts", []))}
    else
      {:error, :study_requires_replayable_workflow}
    end
  end

  def initialize(recovery, _), do: {:ok, recovery}

  def verify(recovery, execution) do
    seed = get_in(execution, ["orchestration_context", "study_session"])

    case {seed, recovery["study_session"]} do
      {nil, nil} ->
        :ok

      {%{} = initial, %{} = session} ->
        with true <- sealed?(recovery, session),
             true <- initial_seed(session) === initial,
             true <-
               session["session_id"] == get_in(execution, ["orchestration_context", "job_id"]),
             true <- session["workflow_id"] == recovery["workflow_id"],
             true <- valid_receipts?(session["receipts"], execution["graph"]),
             true <- valid_boundary?(session, recovery["state"]) do
          :ok
        else
          _ -> @corrupt
        end

      _ ->
        @corrupt
    end
  end

  defp initial_seed(session) do
    session
    |> Map.drop(~w(receipts checkpoint_json sha256))
    |> Map.update!("segments", &Enum.take(&1, 1))
  end

  defp valid_boundary?(session, phase) do
    count = length(session["receipts"])
    segment = List.last(session["segments"])
    checkpoint? = is_binary(session["checkpoint_json"])

    checkpoint? == count > 0 and count < session["total_nodes"] and
      if phase == "paused" do
        count >= segment["stop_after"]
      else
        count == segment["from"] and count < segment["stop_after"]
      end
  end

  defp valid_receipts?(rows, graph) do
    ids = MapSet.new(graph["nodes"], & &1["id"])

    is_list(rows) and length(rows) == MapSet.size(MapSet.new(rows, & &1["node_id"])) and
      Enum.all?(
        rows,
        &(MapSet.member?(ids, &1["node_id"]) and &1["status"] in ~w(completed skipped failed))
      )
  end

  def advance(
        %{"state" => "paused", "study_session" => s} = recovery,
        %{
          "schema_version" => @schema,
          "controller" => source,
          "expected_revision" => revision,
          "envelope_sha256" => digest,
          "stop_after" => stop
        } = request
      )
      when map_size(request) == 5 and source in @controllers and is_integer(stop) and
             is_integer(revision) do
    count = length(s["receipts"])

    cond do
      revision != length(s["segments"]) or digest != recovery["envelope_sha256"] ->
        @conflict

      stop <= count or stop > s["total_nodes"] ->
        @invalid

      true ->
        next = Map.update!(s, "segments", &(&1 ++ [segment(source, count, stop)]))
        {:ok, seal(recovery, next)}
    end
  end

  def advance(%{"state" => "paused"}, _), do: @invalid
  def advance(_, _), do: @conflict

  def execution(%{"study_session" => s}) do
    %{
      checkpoint: s["checkpoint_json"],
      receipts: s["receipts"],
      stop_after: List.last(s["segments"])["stop_after"]
    }
  end

  def execution(_), do: nil

  def pause(%{"study_session" => s} = recovery, json, receipts) do
    n = length(receipts)

    if is_binary(json) and n >= List.last(s["segments"])["stop_after"] and n < s["total_nodes"] and
         List.starts_with?(receipts, s["receipts"]) do
      {:ok,
       seal(recovery, s |> Map.put("checkpoint_json", json) |> Map.put("receipts", receipts))}
    else
      @corrupt
    end
  end

  def pause(_, _, _), do: @invalid

  def complete(%{"study_session" => s} = recovery, result) do
    with true <- sealed?(recovery, s),
         {:ok, execution} <- WorkflowExecutionEnvelope.unpack(Map.get(recovery, "envelope")),
         runs when is_list(runs) <- result["node_runs"],
         receipts <- Enum.map(runs, &Map.take(&1, ~w(node_id status))),
         true <-
           length(receipts) == s["total_nodes"] and List.starts_with?(receipts, s["receipts"]),
         true <- valid_receipts?(receipts, execution["graph"]) do
      {:ok, seal(recovery, s |> Map.delete("checkpoint_json") |> Map.put("receipts", receipts))}
    else
      _ -> @corrupt
    end
  end

  def complete(recovery, _), do: {:ok, recovery}

  def prune(%{"study_session" => s} = recovery) do
    if sealed?(recovery, s),
      do: seal(recovery, Map.delete(s, "checkpoint_json")),
      else: Map.delete(recovery, "study_session")
  end

  def prune(recovery), do: recovery

  def snapshot(%{"study_session" => s} = recovery, id) when is_map(s) do
    if sealed?(recovery, s) and s["session_id"] == id do
      phase =
        case recovery["state"] do
          state when state in ["pending", "running", "finalizing"] -> "running"
          state -> state
        end

      {:ok,
       s
       |> Map.drop(["checkpoint_json", "sha256"])
       |> Map.put("envelope_sha256", recovery["envelope_sha256"])
       |> Map.put("revision", length(s["segments"]))
       |> Map.put("phase", phase)}
    else
      @corrupt
    end
  end

  def snapshot(_, _), do: {:error, :study_session_not_found}

  defp segment(source, from, stop),
    do: %{"controller" => source, "from" => from, "stop_after" => stop}

  defp seal(recovery, session),
    do: Map.put(recovery, "study_session", Map.put(session, "sha256", digest(recovery, session)))

  defp sealed?(recovery, session),
    do: session["sha256"] == digest(recovery, session)

  defp digest(recovery, session) do
    payload = [recovery["envelope_sha256"], Map.delete(session, "sha256")]
    :crypto.hash(:sha256, DurableJson.encode!(payload)) |> Base.encode16(case: :lower)
  end
end
