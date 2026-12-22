defmodule KyuubikiWeb.Library.ProjectScriptTransactionTest do
  use KyuubikiWeb.TestSupport.ApiRouterCase
  alias KyuubikiWeb.SqliteRepo, as: Repo
  alias KyuubikiWeb.Storage
  alias KyuubikiWeb.Storage.DatabaseMigrations
  alias KyuubikiWeb.TestSupport.DatabaseFixture, as: Fixture
  @moduletag skip: not Storage.sqlite?()

  @guid "dbdbc713-085f-4039-9779-2af583d69821"
  defp change(model, n) do
    %{
      "base_revision" => 0,
      "lese" => %{
        "schema_version" => "kyuubiki.project-lese/v1",
        "scripts" => [
          %{"guid" => @guid, "name" => "Study.lese", "source" => "// 观测\r\nfn main() = #{n}\r\n"}
        ],
        "bindings" => [%{"script_guid" => @guid, "model_id" => model}]
      }
    }
  end

  defp with_db(file, action) do
    Fixture.with_sqlite_repo(file, fn ->
      DatabaseMigrations.boot!(Repo, :sqlite)
      action.()
    end)
  end

  test "two connections, different edits: one winner survives closing, reopening and redelivery" do
    file = Path.join(Fixture.directory(), "assets.sqlite3")

    {id, model, winner} =
      with_db(file, fn ->
        {:ok, %{"project_id" => id}} = Library.create_project(%{"name" => "Draft"})

        {:ok, %{"model_id" => model}} =
          Library.create_model(id, %{
            "name" => "One",
            "kind" => "truss_2d",
            "payload" => %{"v" => 1}
          })

        repo = Repo.get_dynamic_repo()

        tasks =
          for n <- 1..8 do
            Task.async(fn ->
              Repo.put_dynamic_repo(repo)
              Library.save_project_scripts(id, change(model, n))
            end)
          end

        results = Enum.map(tasks, &Task.await(&1, 15_000))
        assert [{:ok, %{"revision" => 1} = winner}] = Enum.filter(results, &match?({:ok, _}, &1))
        assert Enum.count(results, &(&1 == {:error, :project_scripts_conflict})) == 7
        assert Enum.any?(1..8, &(change(model, &1)["lese"] == winner["lese"]))
        {id, model, winner}
      end)

    with_db(file, fn ->
      assert Library.get_project_scripts(id) == {:ok, winner}

      assert Library.save_project_scripts(id, %{"base_revision" => 0, "lese" => winner["lese"]}) ==
               {:ok, winner}

      Library.delete_model(model)

      assert {:ok, %{"revision" => 2, "lese" => %{"bindings" => []}}} =
               Library.get_project_scripts(id)
    end)

    with_db(file, fn ->
      assert {:ok, current} = Library.get_project_scripts(id)
      assert current["revision"] == 2
      assert current["lese"]["scripts"] == winner["lese"]["scripts"]
      assert current["lese"]["bindings"] == []

      assert Library.save_project_scripts(id, %{"base_revision" => 0, "lese" => winner["lese"]}) ==
               {:error, :project_scripts_conflict}
    end)
  end
end
