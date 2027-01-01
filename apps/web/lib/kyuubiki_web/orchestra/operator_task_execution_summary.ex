defmodule KyuubikiWeb.Orchestra.OperatorTaskExecutionSummary do
  @moduledoc """
  Builds the agent-facing execution summary for operator TaskIR payloads.
  """

  alias KyuubikiWeb.Orchestra.OperatorTaskIR
  alias KyuubikiWeb.Orchestra.OperatorTaskAdmission
  alias KyuubikiWeb.Orchestra.OperatorExecutionProgram

  @task_schema_version OperatorTaskIR.schema_version()
  @program_schema_version OperatorExecutionProgram.schema_version()

  @spec validate_digest(map()) :: :ok | {:error, term()}
  def validate_digest(%{"integrity" => %{"task_digest" => task_digest}} = task)
      when is_binary(task_digest) and task_digest != "" do
    with {:ok, actual} <- OperatorTaskIR.compute_task_digest_checked(task) do
      if actual == task_digest do
        :ok
      else
        {:error, {:operator_task_digest_mismatch, %{expected: task_digest, actual: actual}}}
      end
    end
  end

  def validate_digest(_task), do: {:error, :missing_operator_task_digest}

  @doc "Check the sealed task before summarizing it. Both steps use the same immutable input."
  @spec verify(map()) :: {:ok, map()} | {:error, term()}
  def verify(task) do
    with :ok <- validate_digest(task) do
      summarize(task, task["integrity"]["task_digest"])
    end
  end

  @doc "A project binding can be inspected here but never substituted by a pooled Agent or local function."
  @spec verify_for_dispatch(map()) :: {:ok, map()} | {:error, term()}
  def verify_for_dispatch(task) do
    case verify(task) do
      {:ok, %{"package_ref" => "bundle://" <> _}} -> {:error, :operator_task_requires_bound_agent}
      result -> result
    end
  end

  @doc "Inspect a draft without requiring the author to have sealed it yet."
  @spec build(map()) :: {:ok, map()} | {:error, term()}
  def build(task) do
    with {:ok, task_digest} <- OperatorTaskIR.compute_task_digest_checked(task) do
      summarize(task, task_digest)
    end
  end

  defp summarize(task, task_digest) do
    with :ok <- validate_task_header(task),
         :ok <- execution_program_present?(task),
         :ok <- validate_program_schema(task),
         {:ok, operator_id} <- required_string(task, ["operator", "id"]),
         {:ok, operator_kind} <- required_string(task, ["operator", "kind"]),
         {:ok, program_id} <- required_string(task, ["execution_program", "program_id"]),
         {:ok, program_kind} <- required_string(task, ["execution_program", "program_kind"]),
         {:ok, runtime_protocol} <-
           required_string(task, ["execution_program", "runtime_protocol"]),
         {:ok, abi_kind} <- required_string(task, ["execution_program", "abi", "kind"]),
         {:ok, entrypoint_kind} <-
           required_string(task, ["execution_program", "entrypoint", "kind"]),
         {:ok, entrypoint_name} <-
           required_string(task, ["execution_program", "entrypoint", "name"]),
         :ok <- validate_program_match(operator_id, operator_kind, program_id, program_kind),
         :ok <- validate_mirror_fields(task, operator_kind),
         :ok <- OperatorExecutionProgram.validate_binding(task["execution_program"]),
         :ok <- validate_package_pins(task) do
      summary = %{
        "status" => "verified",
        "task_digest" => task_digest,
        "task_id" => task["task_id"],
        "operator_id" => operator_id,
        "operator_kind" => operator_kind,
        "program_id" => program_id,
        "program_kind" => program_kind,
        "runtime_protocol" => runtime_protocol,
        "abi_kind" => abi_kind,
        "entrypoint_kind" => entrypoint_kind,
        "entrypoint_name" => entrypoint_name,
        "package_ref" => get_in(task, ["execution_program", "package_ref"]),
        "package_version" => get_in(task, ["execution_program", "package_version"]),
        "authority_mode" => get_in(task, ["runtime_hints", "authority_mode"]),
        "execution_mode" => get_in(task, ["runtime_hints", "execution_mode"]),
        "cache_scope" => get_in(task, ["runtime_hints", "cache_scope"]),
        "agent_fetchable" => get_in(task, ["runtime_hints", "agent_fetchable"])
      }

      with {:ok, admission_report} <- OperatorTaskAdmission.check(task, summary) do
        {:ok, Map.put(summary, "admission_report", admission_report)}
      end
    end
  end

  defp validate_task_header(
         %{"schema_version" => @task_schema_version, "task_id" => id, "operator" => op} = task
       )
       when is_binary(id) and id != "" and is_map(op) do
    if valid_binding_fields?(op["execution"]) and valid_binding_fields?(task["runtime_hints"]),
      do: :ok,
      else: {:error, :invalid_operator_task_ir}
  end

  defp validate_task_header(_), do: {:error, :invalid_operator_task_ir}

  defp valid_binding_fields?(nil), do: true

  defp valid_binding_fields?(fields) when is_map(fields) do
    Enum.all?(~w(package_ref package_version), fn key ->
      is_nil(fields[key]) or is_binary(fields[key])
    end)
  end

  defp valid_binding_fields?(_), do: false

  defp execution_program_present?(%{"execution_program" => program}) when is_map(program), do: :ok
  defp execution_program_present?(_task), do: {:error, :missing_operator_execution_program}

  defp validate_program_schema(%{
         "execution_program" =>
           %{
             "schema_version" => @program_schema_version,
             "abi" => abi,
             "entrypoint" => entrypoint
           } = program
       })
       when is_map(abi) and is_map(entrypoint) do
    if valid_binding_fields?(program),
      do: :ok,
      else: {:error, :invalid_operator_execution_program}
  end

  defp validate_program_schema(_task), do: {:error, :invalid_operator_execution_program}

  defp validate_program_match(operator_id, operator_kind, operator_id, operator_kind), do: :ok

  defp validate_program_match(_operator_id, _operator_kind, _program_id, _program_kind),
    do: {:error, :operator_task_program_mismatch}

  defp validate_mirror_fields(task, operator_kind) do
    with :ok <-
           validate_mirror(
             task,
             ["operator", "kind"],
             operator_kind,
             ["execution_program", "entrypoint", "operator_kind"]
           ),
         :ok <-
           validate_mirror(
             task,
             ["operator", "kind"],
             operator_kind,
             ["runtime_hints", "operator_kind"]
           ),
         :ok <-
           validate_optional_mirror(
             task,
             ["execution_program", "package_ref"],
             ["operator", "execution", "package_ref"]
           ),
         :ok <-
           validate_optional_mirror(
             task,
             ["execution_program", "package_ref"],
             ["runtime_hints", "package_ref"]
           ),
         :ok <-
           validate_optional_mirror(
             task,
             ["execution_program", "package_version"],
             ["runtime_hints", "package_version"]
           ) do
      :ok
    end
  end

  # A library-managed descriptor can be resolved to a concrete version later.
  defp validate_package_pins(task) do
    program = task["execution_program"]
    version = get_in(task, ["operator", "execution", "package_version"])
    integrity = get_in(task, ["operator", "execution", "integrity"])
    expected = OperatorExecutionProgram.package_integrity(integrity)

    cond do
      version not in [nil, "", "library-managed"] and version != program["package_version"] ->
        mirror_mismatch(["execution_program", "package_version"], [
          "operator",
          "execution",
          "package_version"
        ])

      not is_nil(integrity) and (is_nil(expected) or expected != program["package_integrity"]) ->
        mirror_mismatch(["execution_program", "package_integrity"], [
          "operator",
          "execution",
          "integrity"
        ])

      true ->
        :ok
    end
  end

  defp validate_mirror(task, source_path, source_value, mirror_path) do
    case get_in(task, mirror_path) do
      nil -> :ok
      ^source_value -> :ok
      _ -> mirror_mismatch(source_path, mirror_path)
    end
  end

  defp validate_optional_mirror(task, source_path, mirror_path) do
    source_value = get_in(task, source_path)
    mirror_value = get_in(task, mirror_path)

    if is_nil(source_value) or is_nil(mirror_value) or source_value == mirror_value do
      :ok
    else
      mirror_mismatch(source_path, mirror_path)
    end
  end

  defp mirror_mismatch(source_path, mirror_path) do
    {:error,
     {:operator_task_mirror_mismatch,
      %{
        source: Enum.join(source_path, "."),
        mirror: Enum.join(mirror_path, ".")
      }}}
  end

  defp required_string(task, path) do
    case get_in(task, path) do
      value when is_binary(value) and value != "" -> {:ok, value}
      _ -> {:error, {:missing_operator_task_field, Enum.join(path, ".")}}
    end
  end
end
