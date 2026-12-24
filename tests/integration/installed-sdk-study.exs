# Run separately from the SDK sources against a disposable, loopback-only installation.
defmodule InstalledStudy do
  alias KyuubikiSdk.ControlPlaneClient, as: Client

  defp save(path, object), do: File.write!(path, Jason.encode!(object), [:exclusive])
  defp read(path), do: path |> File.read!() |> Jason.decode!()

  defp prepare(client, name) do
    false = File.exists?(name <> ".json")
    nonce = Base.encode16(:crypto.strong_rand_bytes(16), case: :lower)

    {:ok, %{"project" => %{"project_id" => pid}}} =
      Client.create_project(client, %{
        name: "Axial study " <> nonce,
        request_id: "project-" <> nonce
      })

    p = %{
      "length" => 2.0,
      "area" => 0.002,
      "elements" => 6,
      "youngs_modulus_gpa" => 70,
      "tip_force" => 40
    }

    {:ok, %{"model" => %{"model_id" => mid, "latest_version_id" => v1}}} =
      Client.create_model(client, pid, %{
        name: "Bar",
        kind: "axial_bar_1d",
        payload: p,
        request_id: "model-" <> nonce
      })

    key = "version-" <> nonce
    revised = %{p | "tip_force" => 140}

    save(name <> ".json", %{
      project: pid,
      model: mid,
      base: v1,
      request: key,
      original: p,
      input: revised
    })

    # A later process will not have this response, only the durable intent.
    {:ok, _} =
      Client.create_model_version(client, mid, v1, %{
        request_id: key,
        name: "Revised",
        kind: "axial_bar_1d",
        payload: revised
      })

    IO.puts("Saved intent and revision; reply discarded #{pid}")
  end

  defp recover(client, d) do
    %{"project" => pid, "model" => mid, "input" => input} = d

    {:ok,
     %{
       "checkpoint" => %{
         "status" => "committed",
         "project_id" => ^pid,
         "model_id" => ^mid,
         "version_id" => vid
       }
     }} = Client.fetch_checkpoint(client, :version, mid, d["request"])

    {:ok,
     %{
       "version" => %{
         "version_number" => 2,
         "payload" => ^input,
         "model_id" => ^mid,
         "project_id" => ^pid
       }
     }} = Client.fetch_model_version(client, vid)

    vid
  end

  defp run(client, name, d, vid) do
    save(name <> ".started", %{version: vid})

    {:error, %KyuubikiSdk.Error{status_code: 409, body: body}} =
      Client.create_model_version(client, d["model"], d["base"], %{
        request_id: "stale-" <> d["request"],
        payload: d["original"]
      })

    %{"error" => "checkpoint_superseded"} = Jason.decode!(body)

    input = Map.merge(d["input"], %{"project_id" => d["project"], "model_version_id" => vid})
    {:ok, %{"job" => %{"job_id" => jid}}} = Client.create_axial_bar_job(client, input)
    save(name <> ".job", %{id: jid})
    worker = wait(client, jid, System.monotonic_time(:millisecond) + 45_000)
    IO.puts("Stale save refused; solved #{jid} #{worker}")
  end

  defp wait(client, jid, deadline) do
    true = System.monotonic_time(:millisecond) < deadline
    {:ok, %{"job" => job}} = Client.fetch_job(client, jid)

    case job do
      %{"status" => "completed", "worker_id" => worker} ->
        worker

      %{"status" => status} when status in ["queued", "running"] ->
        Process.sleep(150)
        wait(client, jid, deadline)

      _ ->
        raise "solve not confirmed"
    end
  end

  defp check_bar(result, input) do
    stress = input["tip_force"] / input["area"]
    delta = stress * input["length"] / (1.0e9 * input["youngs_modulus_gpa"])

    for {key, expected} <- [
          {"max_displacement", delta},
          {"max_stress", stress},
          {"total_strain_energy", delta * input["tip_force"] / 2}
        ] do
      true = abs(Map.fetch!(result, key) - expected) <= abs(expected) * 1.0e-9
    end
  end

  defp verify(client, name, d, vid) do
    %{"id" => jid} = read(name <> ".job")

    %{"project" => pid, "model" => mid, "base" => base, "input" => input, "original" => original} =
      d

    {:ok,
     %{
       "job" => %{
         "status" => "completed",
         "job_id" => ^jid,
         "project_id" => ^pid,
         "model_version_id" => ^vid,
         "worker_id" => worker
       }
     }} = Client.fetch_job(client, jid)

    {:ok, %{"result" => result}} = Client.fetch_result(client, jid)
    check_bar(result, input)
    {:ok, bundle} = Client.fetch_project_bundle(client, pid)

    %{
      "project" => %{"project_id" => ^pid},
      "models" => [%{"model_id" => ^mid, "latest_version_id" => ^vid}],
      "jobs" => [%{"job_id" => ^jid, "model_version_id" => ^vid}],
      "results" => [%{"job_id" => ^jid, "result" => ^result}]
    } = bundle

    [
      %{"version_id" => ^base, "payload" => ^original},
      %{"version_id" => ^vid, "payload" => ^input}
    ] = Enum.sort_by(bundle["model_versions"], & &1["version_number"])

    path = name <> ".elixir-export.json"
    save(path, bundle)
    ^bundle = read(path)
    IO.puts("Reopened #{path} #{vid} #{jid} #{worker} #{result["max_displacement"]}")
  end

  def main([port, stage, owner]) when owner in ["elixir", "python"] do
    n = String.to_integer(port)
    true = n in 10001..65535
    c = Client.new("http://127.0.0.1:#{n}")
    name = "bar-" <> owner

    if stage == "prepare" and owner == "elixir" do
      prepare(c, name)
    else
      data = read(name <> ".json")
      vid = recover(c, data)

      case stage do
        "run" when owner == "elixir" -> run(c, name, data, vid)
        "verify" -> verify(c, name, data, vid)
      end
    end
  end
end

InstalledStudy.main(System.argv())
