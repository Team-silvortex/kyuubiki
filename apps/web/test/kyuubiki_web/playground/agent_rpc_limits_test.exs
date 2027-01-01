defmodule KyuubikiWeb.Playground.AgentRpcLimitsTest do
  use ExUnit.Case, async: true

  alias KyuubikiWeb.Playground.AgentRpcLimits, as: Limits

  test "a probe has its own socket limits but cannot exceed the request or configured ceilings" do
    opts = [connect_timeout_ms: 5, max_rpc_frame_bytes: 64, queue_timeout_ms: 1]
    assert {:ok, probe} = Limits.preflight_options(opts, 120_000, 0)

    assert probe == [
             request_timeout_ms: 1_500,
             connect_timeout_ms: 1_500,
             max_rpc_frame_bytes: 1_048_576
           ]

    config = [connect_timeout_ms: 500, max_rpc_frame_bytes: 16_384]
    assert Limits.connect_timeout_ms(probe, config) == 500
    assert Limits.max_rpc_frame_bytes(probe, config) == 16_384

    assert {:ok, short} = Limits.preflight_options(opts, 80, 0)
    assert short[:request_timeout_ms] == 80
    assert Limits.connect_timeout_ms(short, config) == 80
  end

  test "queue and probe share the last millisecond of a retry but not a fresh budget" do
    opts = [capacity_retry_deadline_ms: -10]
    assert Limits.capacity_wait_ms(opts, 50, -100) == {:ok, 50}
    assert {:ok, probe} = Limits.preflight_options(opts, 500, -100)
    assert probe[:request_timeout_ms] == 90

    assert Limits.capacity_wait_ms(opts, 50, -11) == {:ok, 1}
    assert {:ok, last} = Limits.preflight_options(opts, 500, -11)
    assert last[:request_timeout_ms] == 1
    assert last[:connect_timeout_ms] == 1

    for now <- [-10, -9] do
      assert Limits.capacity_wait_ms(opts, 50, now) == :expired
      assert Limits.preflight_options(opts, 500, now) == :expired
    end

    assert Limits.request_timeout_ms(opts, request_timeout_ms: 500) == 500
  end

  test "invalid socket settings fall back to defaults without discarding tighter overrides" do
    config = [connect_timeout_ms: -1, recv_timeout_ms: 0, max_rpc_frame_bytes: "1024"]
    assert Limits.connect_timeout_ms([], config) == 1_500
    assert Limits.recv_timeout_ms(config) == 15_000
    assert Limits.max_rpc_frame_bytes([], config) == 512 * 1024 * 1024
    assert Limits.connect_timeout_ms([connect_timeout_ms: 100], config) == 100
    assert Limits.max_rpc_frame_bytes([max_rpc_frame_bytes: 512], config) == 512
  end
end
