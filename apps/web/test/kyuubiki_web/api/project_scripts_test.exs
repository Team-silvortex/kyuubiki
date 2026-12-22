defmodule KyuubikiWeb.Api.ProjectScriptsTest do
  use KyuubikiWeb.TestSupport.ApiRouterCase
  alias KyuubikiWeb.Storage

  @guid "a78a6763-887d-4c47-8c45-eefab6022272"
  @source "// editable\nfn main() = 1\n"

  setup do
    {:ok, %{"project_id" => project}} = Library.create_project(%{"name" => "Bound study"})
    %{project: project, route: "/api/v1/projects/#{project}/lese"}
  end

  test "one of multiple distinct edits from the same revision wins", %{project: p, route: route} do
    start = update([nil])

    snapshots =
      for n <- 1..6 do
        put_in(start, ["lese", "scripts", Access.at(0), "source"], "fn main() = #{n}\n")
      end

    replies =
      snapshots
      |> Enum.map(fn attrs -> Task.async(fn -> Library.save_project_scripts(p, attrs) end) end)
      |> Enum.map(&Task.await(&1, 15_000))

    assert [{:ok, %{"revision" => 1} = winner}] = Enum.filter(replies, &match?({:ok, _}, &1))
    assert Enum.count(replies, &(&1 == {:error, :project_scripts_conflict})) == 5
    assert Enum.any?(snapshots, &(&1["lese"] == winner["lese"]))
    assert call(route, 200)["script_set"] == winner
  end

  test "concurrent attach and delete never leaves a dangling model or discards project code", %{
    project: p,
    route: route
  } do
    id = model(p)
    before = call(route, 200, update([nil]))["script_set"]
    attach = Task.async(fn -> Library.save_project_scripts(p, update([nil, id], 1)) end)
    remove = Task.async(fn -> Library.delete_model(id) end)
    reply = Task.await(attach, 15_000)
    assert {:ok, _} = Task.await(remove, 15_000)
    final = call(route, 200)["script_set"]
    assert final["lese"] == before["lese"]

    case reply do
      {:ok, %{"revision" => 2}} -> assert final["revision"] == 3
      {:error, :project_script_model_missing} -> assert final == before
    end
  end

  defp model(project) do
    {:ok, model} =
      Library.create_model(project, %{
        "name" => "same display name",
        "kind" => "truss_2d",
        "payload" => %{"v" => 1}
      })

    model["model_id"]
  end

  defp update(owners, base \\ 0) do
    %{
      "base_revision" => base,
      "lese" => %{
        "schema_version" => "kyuubiki.project-lese/v1",
        "scripts" => [%{"guid" => @guid, "name" => "Study.lese", "source" => @source}],
        "bindings" => Enum.map(owners, &%{"script_guid" => @guid, "model_id" => &1})
      }
    }
  end

  defp call(route, status, data \\ nil) do
    request =
      if data do
        conn(:patch, route, Jason.encode!(data))
        |> put_req_header("content-type", "application/json")
      else
        conn(:get, route)
      end

    reply = Router.call(request, @opts)
    assert reply.status == status

    if String.ends_with?(route, ["/lese", "/bundle", "/export/database"]),
      do: assert(get_resp_header(reply, "cache-control") == ["no-store"])

    Jason.decode!(reply.resp_body)
  end

  test "source is project-scoped, only returned on demand, and exported with its bindings", %{
    project: p,
    route: route
  } do
    first = model(p)
    second = model(p)
    {:ok, %{"project_id" => other}} = Library.create_project(%{"name" => "Bound study"})
    data = update([nil, first, second])
    assert call(route, 200)["script_set"]["revision"] == 0
    result = call(route, 200, data)["script_set"]
    assert result == %{"project_id" => p, "revision" => 1, "lese" => data["lese"]}
    assert call(route, 200)["script_set"] == result
    assert call("/api/v1/projects/#{p}/bundle", 200)["lese"] == data["lese"]
    refute inspect(call("/api/v1/projects", 200)) =~ "fn main"
    assert call("/api/v1/export/database", 200)["project_scripts"] == [result]
    assert call("/api/v1/projects/#{other}/lese", 200)["script_set"]["lese"]["scripts"] == []
    assert call(route, 422, update([model(other)], 1))["error"] == "project_script_model_missing"
    assert call(route, 200)["script_set"] == result
  end

  test "lost reply is idempotent; competing editor must reload before overwriting", %{
    route: route
  } do
    data = update([nil])
    retry = call(route, 200, data)
    assert call(route, 200, data) == retry
    renamed = put_in(data, ["lese", "scripts", Access.at(0), "name"], "Renamed.lese")
    assert call(route, 409, renamed) == %{"error" => "project_scripts_conflict"}
    confirmed = call(route, 200, %{renamed | "base_revision" => 1})["script_set"]
    assert confirmed["revision"] == 2
    assert confirmed["lese"]["bindings"] == data["lese"]["bindings"]
    assert call(route, 409, data)["error"] == "project_scripts_conflict"
    assert call(route, 200)["script_set"] == confirmed
  end

  test "model deletion detaches only its references; project deletion removes the assets", %{
    project: p,
    route: route
  } do
    a = model(p)
    b = model(p)
    data = update([a, b])
    call(route, 200, data)
    assert {:ok, _} = Library.delete_model(a)
    assert call(route, 200)["script_set"]["lese"] == update([b])["lese"]
    assert {:ok, _} = Library.delete_model(b)
    detached = call(route, 200)["script_set"]
    assert detached["revision"] == 3
    assert detached["lese"] == update([])["lese"]
    assert call(route, 409, update([], 1))["error"] == "project_scripts_conflict"
    assert {:ok, _} = Library.delete_project(p)
    assert call(route, 404)["error"] == "project_not_found"
    assert call(route, 404, data)["error"] == "project_not_found"

    if Storage.sql?(),
      do: assert(is_nil(Storage.repo_module!().get(Storage.ProjectScriptRecord, p)))
  end

  test "reject ambiguous, oversized or sensitive writes without echoing content", %{route: route} do
    data = update([nil])
    [asset] = data["lese"]["scripts"]
    changed = fn field, value -> put_in(data, ["lese", "scripts", Access.at(0), field], value) end

    for bad <- [
          %{},
          Map.put(data, "token", "fixture"),
          update([nil, nil]),
          update([], -1),
          changed.("name", "../escape.lese"),
          changed.("name", "Nul.lese"),
          changed.("extra", "test"),
          changed.("source", " "),
          changed.("source", "api_key = \"synthetic\""),
          changed.("source", String.duplicate("a", 65_537)),
          put_in(data, ["lese", "bindings"], [%{"script_guid" => @guid}]),
          put_in(data, ["lese", "scripts"], [asset, %{asset | "name" => "Other.lese"}]),
          put_in(data, ["lese", "scripts"], [
            asset,
            %{asset | "name" => "study.lese", "guid" => Ecto.UUID.generate()}
          ])
        ] do
      assert call(route, 422, bad) == %{"error" => "invalid_project_scripts"}
    end

    assert call(route, 200)["script_set"]["revision"] == 0
  end
end
