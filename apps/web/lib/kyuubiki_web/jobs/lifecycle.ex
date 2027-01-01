defmodule KyuubikiWeb.Jobs.Lifecycle do
  @moduledoc """
  Phases of a durable job, independent of Agent placement and workflow replay.
  A paused job remains open for handoff or cancellation, not for runner writes.
  """

  @phases [
    queued: :queue,
    preprocessing: :execution,
    partitioning: :execution,
    solving: :execution,
    paused: :paused,
    postprocessing: :execution,
    completed: :terminal,
    failed: :terminal,
    cancelled: :terminal
  ]
  @statuses Keyword.keys(@phases)
  @names Map.new(@statuses, &{Atom.to_string(&1), &1})
  @executing for {status, :execution} <- @phases, do: status
  @terminal for {status, :terminal} <- @phases, do: status
  @active_stage_order [:queued | @executing] |> Enum.with_index() |> Map.new()

  @type status :: unquote(Enum.reduce(@statuses, &{:|, [], [&1, &2]}))

  def statuses, do: @statuses

  defguard active?(status) when is_map_key(@active_stage_order, status)
  defguard executing?(status) when status in @executing
  defguard open?(status) when active?(status) or status == :paused
  defguard terminal?(status) when status in @terminal

  def parse(value) when value in @statuses, do: {:ok, value}
  def parse(value), do: Map.fetch(@names, value)

  def validate_progress(:completed, 1.0), do: :ok

  def validate_progress(:completed, _progress),
    do: {:error, :completed_progress_must_equal_one}

  def validate_progress(_status, _progress), do: :ok

  def validate_transition(:solving, :paused), do: :ok

  def validate_transition(:paused, stage) when stage in [:solving, :cancelled, :failed],
    do: :ok

  def validate_transition(current, next) when current == :paused or next == :paused,
    do: {:error, {:invalid_study_transition, current, next}}

  def validate_transition(current, next) do
    if regresses?(current, next), do: {:error, {:stage_regression, current, next}}, else: :ok
  end

  def regresses?(current, next) when active?(current) and active?(next),
    do: Map.fetch!(@active_stage_order, next) < Map.fetch!(@active_stage_order, current)

  def regresses?(_, _), do: false
end
