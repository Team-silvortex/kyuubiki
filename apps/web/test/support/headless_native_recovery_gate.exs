defmodule KyuubikiWeb.TestSupport.HeadlessNativeRecoveryGate do
  @moduledoc false
  alias KyuubikiWeb.Playground.AgentClient

  def run_operator_task_ir(task, opts, progress) do
    root = System.fetch_env!("KYUUBIKI_HEADLESS_LIVE_NATIVE_GATE_ROOT")
    marker = Path.join(root, "native-recovery-gate")

    kind = get_in(task, ["operator", "kind"])

    if kind == "extract" do
      publish_snapshot(root, "native-recovery-diagnostic.json", task)
    end

    if kind == "transform" and File.regular?(marker) do
      hold(root, marker, task, opts)
    end

    reply = AgentClient.run_operator_task_ir(task, opts, progress)

    # At this point AgentClient has finished its real dispatch journal entry.
    # The caller cannot have committed the native checkpoint until we return.
    if kind == "extract" and match?({:ok, _}, reply) and File.regular?(marker) and
         File.read(marker) == {:ok, "hold-before-native-retain"} do
      hold(root, marker, task, opts)
    end

    reply
  end

  defp hold(root, marker, task, opts) do
    publish_snapshot(root, "native-recovery-held.json", %{
      "job_id" => opts[:job_id],
      "task_id" => task["task_id"],
      "task_digest" => task["integrity"]["task_digest"],
      "task_ir" => task
    })

    wait(marker, System.monotonic_time(:millisecond) + 25_000)
  end

  def publish_snapshot(root, name, value)
      when name in ["native-recovery-diagnostic.json", "native-recovery-held.json"] do
    path = Path.join(root, name)
    temporary = path <> ".next-" <> Integer.to_string(System.unique_integer([:positive]))

    try do
      # A reader must see the complete capture, not File.write!'s initial empty file.
      File.write!(temporary, Jason.encode!(value))
      File.rename!(temporary, path)
    after
      File.rm(temporary)
    end
  end

  defp wait(marker, deadline) do
    if File.regular?(marker) do
      if System.monotonic_time(:millisecond) >= deadline,
        do: raise("native recovery gate timed out")

      Process.sleep(10)
      wait(marker, deadline)
    end
  end
end
