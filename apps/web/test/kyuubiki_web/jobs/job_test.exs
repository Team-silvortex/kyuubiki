defmodule KyuubikiWeb.Jobs.JobTest do
  use ExUnit.Case, async: true

  alias KyuubikiWeb.Jobs.Job
  alias KyuubikiWeb.Jobs.ProgressEvent

  for field <- [:job_id, :project_id, :simulation_case_id], value <- ["  ", "\t\r\n"] do
    test "rejects whitespace-only #{field} #{inspect(value)} on creation" do
      attrs = %{job_id: "job-1", project_id: "project-1", simulation_case_id: "case-1"}

      assert {:error, {:invalid_or_missing, unquote(field)}} =
               Job.new(Map.put(attrs, unquote(field), unquote(value)))
    end
  end

  for field <- [:project_id, :simulation_case_id] do
    test "rejects whitespace-only #{field} on metadata updates" do
      assert {:ok, job} =
               Job.new(%{job_id: "job-1", project_id: "project-1", simulation_case_id: "case-1"})

      assert {:error, {:invalid_or_missing, unquote(field)}} =
               Job.update_metadata(job, %{Atom.to_string(unquote(field)) => "\t\r\n"})
    end
  end

  test "required identity checks never silently trim a nonblank identifier" do
    attrs = %{job_id: " job-1 ", project_id: " project-1 ", simulation_case_id: " case-1 "}
    assert {:ok, job} = Job.new(attrs)
    for {key, value} <- attrs, do: assert(Map.fetch!(job, key) == value)
    assert {:ok, updated} = Job.update_metadata(job, %{"project_id" => " project-2 "})
    assert updated.project_id == " project-2 "
  end

  test "durable job and public progress stages match their respective contracts" do
    enum = fn schema, field ->
      path = Path.expand("../../../../../schemas/#{schema}.schema.json", __DIR__)
      Jason.decode!(File.read!(path))["properties"][field]["enum"] |> Enum.sort()
    end

    durable = enum.("job", "status")
    assert Enum.sort(Enum.map(Job.statuses(), &Atom.to_string/1)) == durable
    assert enum.("progress-event", "stage") == durable -- ["paused"]

    attrs = %{job_id: "0123456789abcdef", project_id: "p", simulation_case_id: "c", progress: 1.0}

    for status <- Job.statuses(), value <- [status, Atom.to_string(status)] do
      assert {:ok, %{status: ^status}} = Job.new(Map.put(attrs, :status, value))

      event = %{job_id: attrs.job_id, stage: value, progress: 1.0, study_boundary: true}

      if status == :paused do
        assert {:error, {:invalid_stage, ^value}} = ProgressEvent.new(event)
      else
        assert {:ok, %{stage: ^status, study_boundary: false}} = ProgressEvent.new(event)
      end
    end
  end

  test "rejects unknown statuses" do
    assert {:error, {:invalid_status, "mystery"}} =
             Job.new(%{
               job_id: "job-1",
               project_id: "project-1",
               simulation_case_id: "case-1",
               status: "mystery"
             })
  end

  test "rejects progress outside the 0..1 range" do
    assert {:error, {:invalid_progress, :progress}} =
             Job.new(%{
               job_id: "job-1",
               project_id: "project-1",
               simulation_case_id: "case-1",
               progress: 1.2
             })
  end

  test "keeps the last solver metrics when a completion event omits them" do
    {:ok, job} =
      Job.new(%{
        job_id: "job-1",
        project_id: "project-1",
        simulation_case_id: "case-1",
        residual: 0.25,
        iteration: 3
      })

    {:ok, progress_event} =
      ProgressEvent.new(%{
        job_id: "job-1",
        stage: "completed",
        progress: 1.0
      })

    {:ok, updated} = Job.apply_progress(job, progress_event)

    assert updated.status == :completed
    assert updated.progress == 1.0
    assert updated.iteration == 3
    assert updated.residual == 0.25
  end

  test "does not revive a terminal job with a late agent heartbeat" do
    {:ok, job} =
      Job.new(%{
        job_id: "job-terminal",
        project_id: "project-1",
        simulation_case_id: "case-1",
        status: :failed,
        progress: 0.4,
        message: "watchdog marked job stalled"
      })

    {:ok, heartbeat} =
      ProgressEvent.new(%{
        job_id: "job-terminal",
        stage: "solving",
        progress: 0.7,
        message: "agent heartbeat: solver still active"
      })

    assert {:error, {:terminal_job_mutation, :failed, :solving}} =
             Job.apply_progress(job, heartbeat)
  end

  test "records separate queue and execution deadlines" do
    created_at = ~U[2026-08-04 12:00:00.000000Z]

    {:ok, job} =
      Job.new(%{
        job_id: "job-timing",
        project_id: "project-1",
        simulation_case_id: "case-1",
        queue_timeout_ms: 120_000,
        execution_timeout_ms: 600_000,
        created_at: created_at,
        updated_at: created_at
      })

    assert %{
             "phase" => "queue",
             "queue_wait_ms" => 0,
             "execution_elapsed_ms" => nil,
             "total_elapsed_ms" => 0,
             "effective_timeout_ms" => 120_000,
             "job_submission_deadline" => "2026-08-04T12:02:00.000000Z"
           } = Job.status_detail(job)["timing"]

    {:ok, event} =
      ProgressEvent.new(%{
        job_id: "job-timing",
        stage: "preprocessing",
        progress: 0.01,
        emitted_at: ~U[2026-08-04 12:01:00.000000Z]
      })

    {:ok, running} = Job.apply_progress(job, event)

    assert running.execution_started_at == ~U[2026-08-04 12:01:00.000000Z]

    assert %{
             "phase" => "execution",
             "queue_wait_ms" => 60_000,
             "execution_elapsed_ms" => 0,
             "total_elapsed_ms" => 60_000,
             "effective_timeout_ms" => 600_000,
             "effective_deadline" => "2026-08-04T12:11:00.000000Z"
           } = Job.status_detail(running)["timing"]
  end

  test "rejects progress, stage, and timestamp regression" do
    updated_at = ~U[2026-08-04 12:01:00.000000Z]

    {:ok, job} =
      Job.new(%{
        job_id: "job-monotonic",
        project_id: "project-1",
        simulation_case_id: "case-1",
        status: :solving,
        progress: 0.6,
        created_at: ~U[2026-08-04 12:00:00.000000Z],
        updated_at: updated_at
      })

    {:ok, progress_regression} =
      ProgressEvent.new(%{
        job_id: job.job_id,
        stage: :solving,
        progress: 0.5,
        emitted_at: DateTime.add(updated_at, 1, :second)
      })

    assert {:error, {:progress_regression, 0.6, 0.5}} =
             Job.apply_progress(job, progress_regression)

    {:ok, stage_regression} =
      ProgressEvent.new(%{
        job_id: job.job_id,
        stage: :partitioning,
        progress: 0.6,
        emitted_at: DateTime.add(updated_at, 1, :second)
      })

    assert {:error, {:stage_regression, :solving, :partitioning}} =
             Job.apply_progress(job, stage_regression)

    {:ok, stale_event} =
      ProgressEvent.new(%{
        job_id: job.job_id,
        stage: :solving,
        progress: 0.7,
        emitted_at: DateTime.add(updated_at, -1, :second)
      })

    assert {:error, {:stale_progress_event, ^updated_at, _emitted_at}} =
             Job.apply_progress(job, stale_event)
  end

  test "validates completion, residual, message, and emitted timestamp contracts" do
    base = %{job_id: "job-contract", stage: :completed, progress: 0.9}

    assert {:error, :completed_progress_must_equal_one} = ProgressEvent.new(base)

    assert {:error, {:invalid_non_negative_number, :residual}} =
             ProgressEvent.new(Map.merge(base, %{stage: :solving, residual: -0.1}))

    assert {:error, {:message_too_large, 4_097}} =
             ProgressEvent.new(
               Map.merge(base, %{stage: :solving, message: String.duplicate("x", 4_097)})
             )

    assert {:error, :invalid_emitted_at} =
             ProgressEvent.new(Map.merge(base, %{stage: :solving, emitted_at: "not-a-time"}))

    assert {:error, {:invalid_non_negative_integer, :iteration}} =
             ProgressEvent.new(Map.merge(base, %{stage: :solving, iteration: -1}))
  end

  test "rejects invalid or reversed lifecycle timestamps" do
    base = %{
      job_id: "job-time-contract",
      project_id: "project-1",
      simulation_case_id: "case-1"
    }

    assert {:error, {:invalid_datetime, :created_at}} =
             Job.new(Map.put(base, :created_at, "not-a-time"))

    assert {:error, :updated_at_precedes_created_at} =
             Job.new(
               Map.merge(base, %{
                 created_at: ~U[2026-08-04 12:01:00.000000Z],
                 updated_at: ~U[2026-08-04 12:00:00.000000Z]
               })
             )
  end
end
