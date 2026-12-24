defmodule KyuubikiWeb.Library.CheckpointReceiptTransactionTest do
  use KyuubikiWeb.TestSupport.ApiRouterCase
  alias Ecto.Adapters.SQL
  alias KyuubikiWeb.Storage
  @moduletag skip: not Storage.sql?()

  test "receipt insertion failure rolls back the model/version and a clean retry commits once" do
    repo = Storage.repo_module!()
    {:ok, project} = Library.create_project(%{"name" => "Receipt transaction"})

    input = %{
      "request_id" => "atomic-receipt-0001",
      "name" => "Truss",
      "kind" => "truss_3d",
      "payload" => %{"h" => 1}
    }

    {:ok, model} = Library.create_model(project["project_id"], Map.delete(input, "request_id"))
    before = Library.get_model(model["model_id"])

    on_exit(fn -> remove_failure(repo) end)
    exception = reject_receipts(repo)

    for write <- [
          fn -> Library.create_model(project["project_id"], input) end,
          fn -> Library.create_version(model["model_id"], input) end
        ] do
      assert_raise exception, ~r/receipt_failure/, write
      assert Library.get_model(model["model_id"]) == before
      assert {:ok, [_]} = Library.list_models(project["project_id"])
      assert {:ok, [_]} = Library.list_versions(model["model_id"])

      assert [[0]] ==
               SQL.query!(repo, "SELECT count(*) FROM kyuubiki_checkpoint_requests", []).rows
    end

    remove_failure(repo)
    {:ok, version} = Library.create_version(model["model_id"], input)
    assert Library.create_version(model["model_id"], input) == {:ok, version}
    assert {:ok, [_, _]} = Library.list_versions(model["model_id"])

    [[metadata]] =
      SQL.query!(repo, "SELECT response_meta FROM kyuubiki_checkpoint_requests", []).rows

    receipt = if Storage.sqlite?(), do: Jason.decode!(metadata), else: metadata
    assert receipt["version_id"] == version["version_id"]
    refute Map.has_key?(receipt, "payload")
  end

  defp reject_receipts(repo) do
    if Storage.sqlite?() do
      SQL.query!(
        repo,
        "CREATE TRIGGER reject_receipt BEFORE INSERT ON kyuubiki_checkpoint_requests BEGIN SELECT RAISE(ABORT, 'receipt_failure'); END",
        []
      )

      Exqlite.Error
    else
      SQL.query!(
        repo,
        """
        CREATE FUNCTION checkpoint_test_reject_receipt() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'receipt_failure';
        END;
        $$ LANGUAGE plpgsql
        """,
        []
      )

      SQL.query!(
        repo,
        """
        CREATE TRIGGER reject_receipt BEFORE INSERT ON kyuubiki_checkpoint_requests
        FOR EACH ROW EXECUTE FUNCTION checkpoint_test_reject_receipt()
        """,
        []
      )

      Postgrex.Error
    end
  end

  defp remove_failure(repo) do
    if Storage.sqlite?() do
      SQL.query!(repo, "DROP TRIGGER IF EXISTS reject_receipt", [])
    else
      SQL.query!(
        repo,
        "DROP TRIGGER IF EXISTS reject_receipt ON kyuubiki_checkpoint_requests",
        []
      )

      SQL.query!(repo, "DROP FUNCTION IF EXISTS checkpoint_test_reject_receipt()", [])
    end
  end
end
