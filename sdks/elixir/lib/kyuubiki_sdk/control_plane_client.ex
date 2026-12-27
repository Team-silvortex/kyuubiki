defmodule KyuubikiSdk.ControlPlaneClient do
  @moduledoc "HTTP client for kyuubiki.control-plane/http-v1."

  alias KyuubikiSdk.Auth
  alias KyuubikiSdk.Error
  alias KyuubikiSdk.SolverCatalog

  defstruct [:base_url, :auth]

  def new(base_url, opts \\ []) do
    auth =
      case {Keyword.get(opts, :auth), Keyword.get(opts, :token)} do
        {auth, _token} when not is_nil(auth) -> auth
        {nil, token} when is_binary(token) -> Auth.access_token(token)
        _ -> nil
      end

    %__MODULE__{
      base_url: String.trim_trailing(base_url, "/"),
      auth: auth
    }
  end

  def health(client), do: request(client, :get, "/api/health")
  def protocol(client), do: request(client, :get, "/api/v1/protocol")
  def agents(client), do: request(client, :get, "/api/v1/protocol/agents")
  def list_projects(client), do: request(client, :get, "/api/v1/projects")

  @doc "Create a project using a request_id supplied before the initial write."
  def create_project(client, payload) do
    with :ok <- check_write(payload), do: request(client, :post, "/api/v1/projects", payload)
  end

  def create_model(client, project_id, payload) do
    with :ok <- check_id(project_id),
         :ok <- check_write(payload) do
      request(client, :post, "/api/v1/projects/#{project_id}/models", payload)
    end
  end

  @doc "Only append to the given revision. No unguarded fallback or automatic retry."
  def create_model_version(client, model_id, base, payload) do
    with :ok <- check_id(model_id),
         :ok <- check_id(base),
         :ok <- check_write(payload),
         :ok <- check_base(payload, base) do
      request(client, :post, "/api/v1/models/#{model_id}/versions/after/#{base}", payload)
    end
  end

  @doc "Read the original write receipt. Unknown does not authorize resubmission."
  def fetch_checkpoint(client, operation, parent_id, request_id)
      when operation in ["model", "version", :model, :version] do
    with :ok <- check_id(parent_id),
         :ok <- check_request_id(request_id) do
      request(client, :get, "/api/v1/checkpoints/#{operation}/#{parent_id}/#{request_id}")
    end
  end

  def fetch_checkpoint(_, _, _, _), do: invalid_library("expected model or version checkpoint")

  def fetch_model_version(client, version_id) do
    with :ok <- check_id(version_id) do
      request(client, :get, "/api/v1/model-versions/#{version_id}")
    end
  end

  def fetch_project_bundle(client, project_id) do
    with :ok <- check_id(project_id) do
      request(client, :get, "/api/v1/projects/#{project_id}/bundle")
    end
  end

  def list_workflow_catalog(client), do: request(client, :get, "/api/v1/workflows/catalog")

  def fetch_workflow_catalog_workflow(client, workflow_id),
    do: request(client, :get, "/api/v1/workflows/catalog/#{URI.encode(workflow_id)}")

  def list_workflow_operators(client, opts \\ []),
    do: request(client, :get, append_query("/api/v1/operators", opts))

  def fetch_workflow_operator(client, operator_id),
    do: request(client, :get, "/api/v1/operators/#{URI.encode(operator_id)}")

  def prepare_operator_task(client, task_ir),
    do: request(client, :post, "/api/v1/operator-tasks/prepare", %{"task" => task_ir})

  def execute_operator_task(client, task_ir),
    do: request(client, :post, "/api/v1/operator-tasks/execute", %{"task" => task_ir})

  def prepare_operator_task_batch(client, batch),
    do: request(client, :post, "/api/v1/operator-tasks/prepare-batch", %{"batch" => batch})

  def execute_operator_task_batch(client, batch),
    do: request(client, :post, "/api/v1/operator-tasks/execute-batch", %{"batch" => batch})

  def checkpoint_operator_task_batch(client, batch, opts \\ []) do
    payload =
      %{"batch" => batch}
      |> maybe_put_payload("preparation", Keyword.get(opts, :preparation))
      |> maybe_put_payload("execution", Keyword.get(opts, :execution))

    request(client, :post, "/api/v1/operator-tasks/checkpoint-batch", payload)
  end

  def verify_operator_task_batch_checkpoint(client, batch, checkpoint) do
    request(client, :post, "/api/v1/operator-tasks/verify-checkpoint-batch", %{
      "batch" => batch,
      "checkpoint" => checkpoint
    })
  end

  def plan_operator_task_batch_resume(client, batch, checkpoint) do
    request(client, :post, "/api/v1/operator-tasks/resume-plan-batch", %{
      "batch" => batch,
      "checkpoint" => checkpoint
    })
  end

  def list_jobs(client), do: request(client, :get, "/api/v1/jobs")
  def fetch_job(client, job_id) do
    with :ok <- valid_job_id(job_id) do
      client |> request(:get, "/api/v1/jobs/#{job_id}") |> job_reply(job_id)
    end
  end

  def update_job(client, job_id, payload),
    do: request(client, :patch, "/api/v1/jobs/#{job_id}", payload)

  def cancel_job(client, job_id), do: request(client, :post, "/api/v1/jobs/#{job_id}/cancel")
  def delete_job(client, job_id), do: request(client, :delete, "/api/v1/jobs/#{job_id}")
  def create_axial_bar_job(client, payload), do: submit_fem_job(client, "bar_1d", payload)
  def create_truss_2d_job(client, payload), do: submit_fem_job(client, "truss_2d", payload)
  def create_truss_3d_job(client, payload), do: submit_fem_job(client, "truss_3d", payload)

  def create_plane_triangle_2d_job(client, payload),
    do: submit_fem_job(client, "plane_triangle_2d", payload)

  def submit_fem_job(client, solve_kind, payload) do
    case SolverCatalog.lookup(solve_kind) do
      {:ok, %{path: path}} -> client |> request(:post, path, payload) |> job_reply()
      :error -> {:error, Error.rpc("unsupported solve kind: #{solve_kind}")}
    end
  end

  def submit_workflow_catalog_job(client, workflow_id, input_artifacts \\ %{}) do
    client
    |> request(:post, "/api/v1/workflows/catalog/#{workflow_id}/jobs", %{"input_artifacts" => input_artifacts})
    |> job_reply()
  end

  def submit_workflow_graph_job(client, graph, input_artifacts \\ %{}) do
    client
    |> request(:post, "/api/v1/workflows/graph/jobs", %{"graph" => graph, "input_artifacts" => input_artifacts})
    |> job_reply()
  end

  def list_results(client), do: request(client, :get, "/api/v1/results")
  def fetch_result(client, job_id) do
    with :ok <- valid_job_id(job_id),
         {:ok, reply} <- read_result(client, "/api/v1/results/#{job_id}", job_id) do
      if is_map(reply["result"]),
        do: {:ok, reply},
        else: {:error, Error.rpc("missing or invalid result object", code: "result_shape")}
    end
  end

  def fetch_result_chunk(client, job_id, kind, opts \\ []) do
    with :ok <- valid_job_id(job_id) do
      path = "/api/v1/results/#{job_id}/chunks/#{kind}"
      with {:ok, page} <- read_result(client, append_query(path, opts), job_id) do
        check_page(page, to_string(kind), Keyword.get(opts, :offset) || 0, max(Keyword.get(opts, :limit) || 200, 1))
      end
    end
  end

  def update_result(client, job_id, result),
    do: request(client, :patch, "/api/v1/results/#{job_id}", %{"result" => result})

  def delete_result(client, job_id), do: request(client, :delete, "/api/v1/results/#{job_id}")
  def export_database(client), do: request(client, :get, "/api/v1/export/database")

  def export_security_events(client, opts \\ []) do
    request(client, :get, append_query("/api/v1/export/security-events", opts))
  end

  def export_security_events_csv(client, opts \\ []) do
    request_text(client, :get, append_query("/api/v1/export/security-events.csv", opts))
  end

  defp request(client, method, path, payload \\ nil) do
    with :ok <- validate_auth(client.auth) do
      :inets.start()
      url = String.to_charlist(client.base_url <> path)

      headers =
        [{~c"content-type", ~c"application/json"}] ++
          if client.auth,
            do: [
              {String.to_charlist(client.auth.header_name),
               String.to_charlist(client.auth.header_value)}
            ],
            else: []

      body = if payload, do: Jason.encode!(payload), else: ""

      request =
        case method do
          :get -> {url, headers}
          _ -> {url, headers, ~c"application/json", body}
        end

      options = [body_format: :binary]

      case :httpc.request(method, request, [], options) do
        {:ok, {{_, status, _}, _headers, response_body}} when status in 200..299 ->
          {:ok, Jason.decode!(response_body)}

        {:ok, {{_, status, _}, _headers, response_body}} ->
          {:error, Error.http(status, response_body)}

        {:error, reason} ->
          {:error, Error.transport(inspect(reason))}
      end
    end
  end

  defp request_text(client, method, path) do
    with :ok <- validate_auth(client.auth) do
      :inets.start()
      url = String.to_charlist(client.base_url <> path)

      headers =
        [{~c"content-type", ~c"application/json"}] ++
          if client.auth,
            do: [
              {String.to_charlist(client.auth.header_name),
               String.to_charlist(client.auth.header_value)}
            ],
            else: []

      options = [body_format: :binary]

      case :httpc.request(method, {url, headers}, [], options) do
        {:ok, {{_, status, _}, _headers, response_body}} when status in 200..299 ->
          {:ok, response_body}

        {:ok, {{_, status, _}, _headers, response_body}} ->
          {:error, Error.http(status, response_body)}

        {:error, reason} ->
          {:error, Error.transport(inspect(reason))}
      end
    end
  end

  defp check_id(value) do
    if is_binary(value) and Regex.match?(~r/\A[A-Za-z0-9_-]{1,160}\z/, value),
      do: :ok,
      else: invalid_library("invalid library id")
  end

  defp check_request_id(value) do
    if is_binary(value) and Regex.match?(~r/\A[A-Za-z0-9_-]{16,128}\z/, value),
      do: :ok,
      else: invalid_library("invalid request_id")
  end

  defp check_write(payload) when is_map(payload) do
    case Map.values(Map.take(payload, ["request_id", :request_id])) do
      [id] -> check_request_id(id)
      _ -> invalid_library("one request_id required")
    end
  end

  defp check_write(_), do: invalid_library("expected a library record")

  defp check_base(payload, base) do
    case Map.values(Map.take(payload, ["expected_version_id", :expected_version_id])) do
      [] -> :ok
      [^base] -> :ok
      _ -> invalid_library("conflicting expected_version_id")
    end
  end

  defp invalid_library(message), do: {:error, %Error{type: :validation, message: message}}

  defp valid_job_id(id) do
    if is_binary(id) and Regex.match?(~r/\A[A-Za-z0-9_-]{1,256}\z/, id), do: :ok, else: identity_error()
  end

  defp job_reply(reply, expected \\ nil)

  defp job_reply({:ok, %{"job" => %{"job_id" => id}}} = reply, expected)
       when is_nil(expected) or id == expected do
    with :ok <- valid_job_id(id), do: reply
  end

  defp job_reply({:ok, _}, _), do: identity_error()
  defp job_reply({:error, _} = error, _), do: error

  defp read_result(client, path, id) do
    case request(client, :get, path) do
      {:ok, %{"job_id" => ^id}} = reply -> reply
      {:ok, _} -> identity_error()
      {:error, _} = error -> error
    end
  end

  defp check_page(page, kind, offset, limit) do
    total = page["total"]
    items = page["items"]

    if page["kind"] == kind and is_integer(total) and total >= 0 and
         page["offset"] === min(offset, total) and page["limit"] === limit and
         is_list(items) and page["returned"] === length(items) and
         page["returned"] == min(limit, total - page["offset"]) do
      {:ok, page}
    else
      {:error, Error.rpc("inconsistent result page", code: "result_shape")}
    end
  end

  defp identity_error do
    {:error, Error.rpc("missing or mismatched job identifier", code: "job_identity")}
  end

  defp validate_auth(auth) do
    case Auth.validate(auth) do
      :ok -> :ok
      {:error, message} -> {:error, Error.transport(message)}
    end
  end

  defp append_query(path, opts) do
    query =
      opts
      |> Enum.filter(fn {_key, value} -> not is_nil(value) and value != "" end)
      |> Enum.map(fn {key, value} -> {to_string(key), to_string(value)} end)

    path <> if(query == [], do: "", else: "?" <> URI.encode_query(query))
  end

  defp maybe_put_payload(payload, _key, nil), do: payload
  defp maybe_put_payload(payload, key, value), do: Map.put(payload, key, value)
end
