defmodule KyuubikiWeb.Orchestra.OperatorExecutionProgram do
  @moduledoc """
  Builds the language-neutral operator execution program consumed by agents.
  """

  @schema_version "kyuubiki.operator-execution-program/v1"
  @kinds ~w(solver transform extract export workflow_bridge)

  alias KyuubikiWeb.WorkflowSolverRegistry

  @spec schema_version() :: String.t()
  def schema_version, do: @schema_version

  @spec build(map(), map(), map()) :: map()
  def build(operator, execution, node \\ %{})

  def build(operator, execution, node)
      when is_map(operator) and is_map(execution) and is_map(node) do
    operator_id = Map.get(operator, "id")
    kind = Map.get(operator, "kind")
    # Preserve the legacy display name for descriptor previews only.
    {protocol, abi, entrypoint} =
      program_binding(operator_id, kind, execution) ||
        solver_binding(
          operator_id
          |> String.replace_prefix("solve.", "solve_")
          |> String.replace(".", "_")
        )

    %{
      "schema_version" => @schema_version,
      "program_id" => operator_id,
      "program_family" => Map.get(operator, "family"),
      "program_kind" => kind,
      "operator_category_id" => Map.get(operator, "operator_category_id"),
      "package_ref" => Map.get(execution, "package_ref"),
      "package_version" => Map.get(execution, "package_version", "library-managed"),
      "package_integrity" => package_integrity(Map.get(execution, "integrity")),
      "runtime_protocol" => protocol,
      "abi" => %{"kind" => abi, "input_encoding" => "json", "output_encoding" => "json"},
      "entrypoint" => entrypoint,
      "bindings" => bindings(),
      "node_binding" => node_binding(node)
    }
  end

  def build(_operator, _execution, _node), do: %{"schema_version" => @schema_version}

  def validate_descriptor(%{"kind" => kind}) when kind not in @kinds,
    do: {:error, {:unsupported_operator_task_kind, kind}}

  def validate_descriptor(%{"execution" => %{"package_version" => value}})
      when not is_nil(value) and not is_binary(value),
      do: {:error, :missing_operator_task_package_version}

  # Only registered solvers have an RPC. An external solver cannot use the
  # catalog's placeholder version: there is no in-process fallback for it.
  def validate_descriptor(%{"kind" => kind, "id" => id, "execution" => execution}) do
    case program_binding(id, kind, execution) do
      nil ->
        {:error, :missing_operator_task_package_version}

      {_, abi, _} ->
        raw = execution["integrity"]
        validate_artifact(abi, execution, package_integrity(raw) || raw)
    end
  end

  def validate_descriptor(_), do: {:error, :missing_operator_task_execution}

  # Re-resolve the binding from the verified identity, never from the supplied ABI.
  def validate_binding(
        %{
          "program_kind" => kind,
          "program_id" => id,
          "runtime_protocol" => protocol,
          "abi" => %{"kind" => abi},
          "entrypoint" => %{"kind" => entry, "name" => name}
        } = program
      )
      when kind in @kinds and is_binary(id) do
    case program_binding(id, kind, program) do
      {^protocol, ^abi, %{"kind" => ^entry, "name" => ^name}} ->
        validate_artifact(abi, program, program["package_integrity"])

      {^protocol, ^abi, %{"kind" => ^entry}} ->
        {:error, :operator_task_entrypoint_mismatch}

      _ ->
        {:error, :operator_task_execution_abi_mismatch}
    end
  end

  def validate_binding(_program), do: {:error, :operator_task_execution_abi_mismatch}

  defp program_binding(id, "solver", execution) when is_binary(id) do
    cond do
      method = WorkflowSolverRegistry.rpc_method(id) ->
        solver_binding(method)

      packaged?(execution) ->
        operator_binding(id, "solver")

      true ->
        nil
    end
  end

  defp program_binding(id, kind, _execution), do: operator_binding(id, kind)

  defp solver_binding(method) do
    {"kyuubiki.solver-rpc/v1", "solver_rpc", %{"kind" => "solver_method", "name" => method}}
  end

  defp operator_binding(id, kind) do
    {"kyuubiki.operator-execution/v1", "operator_task",
     %{"kind" => "operator_id", "name" => id, "operator_kind" => kind}}
  end

  defp validate_artifact(_, _, nil), do: :ok

  defp validate_artifact(abi, execution, integrity) do
    cond do
      abi != "operator_task" -> {:error, :operator_task_execution_abi_mismatch}
      not packaged?(execution) -> {:error, :missing_operator_task_package_version}
      not valid_integrity?(integrity) -> {:error, :invalid_operator_task_package_integrity}
      true -> :ok
    end
  end

  defp packaged?(%{"package_ref" => ref, "package_version" => version}) when is_binary(version) do
    String.trim(version) not in ["", "library-managed"] and
      case ref do
        "bundle://" <> path -> String.trim(path) != ""
        "orchestra://" <> path -> String.trim(path) != ""
        _ -> false
      end
  end

  defp packaged?(_), do: false

  defp bindings do
    %{
      "input_artifact" => "task.input_artifact",
      "config" => "task.config",
      "output_artifact" => "task.output_artifact"
    }
  end

  defp valid_integrity?(%{"algorithm" => "sha256", "digest" => digest} = pin)
       when map_size(pin) == 2 and is_binary(digest),
       do: Regex.match?(~r/\A[0-9a-f]{64}\z/, digest)

  defp valid_integrity?(_), do: false

  @doc false
  def package_integrity(%{"algorithm" => "sha256", "digest" => digest}) when is_binary(digest),
    do: %{"algorithm" => "sha256", "digest" => digest}

  def package_integrity(%{"sha256" => digest} = pin) when not is_map_key(pin, "algorithm"),
    do: package_integrity(%{"algorithm" => "sha256", "digest" => digest})

  def package_integrity(_integrity), do: nil

  defp node_binding(%{"id" => node_id} = node) do
    %{
      "node_id" => node_id,
      "input_ports" => Map.get(node, "inputs", []),
      "output_ports" => Map.get(node, "outputs", [])
    }
  end

  defp node_binding(_node), do: %{"node_id" => nil, "input_ports" => [], "output_ports" => []}
end
