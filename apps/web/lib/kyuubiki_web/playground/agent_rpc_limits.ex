defmodule KyuubikiWeb.Playground.AgentRpcLimits do
  @moduledoc false

  @probe_timeout_ms 1_500
  @probe_frame_bytes 1024 * 1024

  # A request budget replaces the default. Socket options can only tighten a ceiling.
  def request_timeout_ms(opts, config) do
    positive(opts, :request_timeout_ms) || positive(config, :request_timeout_ms) || 120_000
  end

  def connect_timeout_ms(opts, config) do
    ceiling(opts, config, :connect_timeout_ms, 1_500)
  end

  def max_rpc_frame_bytes(opts, config) do
    ceiling(opts, config, :max_rpc_frame_bytes, 512 * 1024 * 1024)
  end

  def recv_timeout_ms(config), do: positive(config, :recv_timeout_ms) || 15_000

  defp ceiling(opts, config, key, default) do
    limit = positive(config, key) || default
    min(positive(opts, key) || limit, limit)
  end

  defp positive(values, key) do
    case Keyword.get(values, key) do
      value when is_integer(value) and value > 0 -> value
      _ -> nil
    end
  end

  # Queue waits and probes share the retry deadline. Execution gets its own deadline.
  def capacity_wait_ms(opts, timeout_ms, now_ms) do
    case Keyword.get(opts, :capacity_retry_deadline_ms) do
      nil ->
        {:ok, timeout_ms}

      deadline ->
        remaining = deadline - now_ms
        if remaining > 0, do: {:ok, min(timeout_ms, remaining)}, else: :expired
    end
  end

  def preflight_options(opts, request_timeout_ms, now_ms) do
    limit = min(@probe_timeout_ms, request_timeout_ms)

    with {:ok, timeout} <- capacity_wait_ms(opts, limit, now_ms) do
      {:ok,
       [
         request_timeout_ms: timeout,
         connect_timeout_ms: timeout,
         max_rpc_frame_bytes: @probe_frame_bytes
       ]}
    end
  end
end
