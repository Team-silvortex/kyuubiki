use super::{OPERATOR_TASK_MODE_EXECUTE, OperatorTaskRuntimeError};
use kyuubiki_engine::{EngineSolveRequest, solve};
use kyuubiki_protocol::{
    AgentBuiltinSolver, AnalysisResult, OperatorTaskExecutionSummary, SolverExecutionCapability,
    check_operator_task_execution_capability,
};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;

pub(super) const AGENT_ENGINE_SOLVER_STATUS: &str = "agent_engine_solver_executed";

pub(super) struct EngineSolverExecution {
    pub capability_report: Value,
    pub result: Value,
}

pub(super) fn try_execute(
    mode: &str,
    summary: &OperatorTaskExecutionSummary,
    task_ir: &Value,
) -> Result<Option<EngineSolverExecution>, OperatorTaskRuntimeError> {
    if mode != OPERATOR_TASK_MODE_EXECUTE
        || summary.program_kind != "solver"
        || summary.abi_kind != "solver_rpc"
    {
        return Ok(None);
    }

    let capability = SolverExecutionCapability::agent_builtin();
    let report =
        check_operator_task_execution_capability(task_ir, &capability).map_err(|error| {
            OperatorTaskRuntimeError::with_task(
                "operator_task_solver_capability_invalid",
                error.message,
                "check_solver_capability",
                Some(task_ir),
            )
        })?;
    if !report.accepted {
        return Err(OperatorTaskRuntimeError::with_task(
            "operator_task_solver_capability_rejected",
            report.rejection_reasons.join("; "),
            "check_solver_capability",
            Some(task_ir),
        ));
    }

    let result = dispatch_engine_solver(&summary.operator_id, task_ir)?;
    let capability_report = serde_json::to_value(report).map_err(|error| {
        OperatorTaskRuntimeError::with_task(
            "operator_task_solver_capability_invalid",
            format!("failed to serialize solver capability report: {error}"),
            "check_solver_capability",
            Some(task_ir),
        )
    })?;
    Ok(Some(EngineSolverExecution {
        capability_report,
        result,
    }))
}

fn dispatch_engine_solver(
    operator_id: &str,
    task_ir: &Value,
) -> Result<Value, OperatorTaskRuntimeError> {
    let input = task_ir.get("input_artifact").cloned().ok_or_else(|| {
        OperatorTaskRuntimeError::with_task(
            "operator_task_solver_input_invalid",
            "solver TaskIR is missing input_artifact",
            "decode_solver_input",
            Some(task_ir),
        )
    })?;
    let solver = AgentBuiltinSolver::from_operator_id(operator_id).ok_or_else(|| {
        OperatorTaskRuntimeError::with_task(
            "operator_task_solver_capability_rejected",
            format!("Agent engine does not advertise TaskIR solver {operator_id}"),
            "check_solver_capability",
            Some(task_ir),
        )
    })?;
    let request = match solver {
        AgentBuiltinSolver::Bar1d => {
            EngineSolveRequest::Bar1d(decode(input, operator_id, task_ir)?)
        }
        AgentBuiltinSolver::ModalFrame2d => {
            EngineSolveRequest::ModalFrame2d(decode(input, operator_id, task_ir)?)
        }
        AgentBuiltinSolver::ModalFrame3d => {
            EngineSolveRequest::ModalFrame3d(decode(input, operator_id, task_ir)?)
        }
        AgentBuiltinSolver::Beam1d => {
            EngineSolveRequest::Beam1d(decode(input, operator_id, task_ir)?)
        }
        AgentBuiltinSolver::ThermalBeam1d => {
            EngineSolveRequest::ThermalBeam1d(decode(input, operator_id, task_ir)?)
        }
        AgentBuiltinSolver::NonlinearSpring1d => {
            EngineSolveRequest::NonlinearSpring1d(decode(input, operator_id, task_ir)?)
        }
    };

    let failed = |error| {
        OperatorTaskRuntimeError::with_task(
            "operator_task_solver_execution_failed",
            error,
            "dispatch_engine_solver",
            Some(task_ir),
        )
    };
    let result = solve(request).map_err(failed)?;
    match (solver, result) {
        (AgentBuiltinSolver::Bar1d, AnalysisResult::Bar1d(result)) => {
            encode(result, operator_id, task_ir)
        }
        (AgentBuiltinSolver::ModalFrame2d, AnalysisResult::ModalFrame2d(result)) => {
            encode(result, operator_id, task_ir)
        }
        (AgentBuiltinSolver::ModalFrame3d, AnalysisResult::ModalFrame3d(result)) => {
            encode(result, operator_id, task_ir)
        }
        (AgentBuiltinSolver::Beam1d, AnalysisResult::Beam1d(result)) => {
            encode(result, operator_id, task_ir)
        }
        (AgentBuiltinSolver::ThermalBeam1d, AnalysisResult::ThermalBeam1d(result)) => {
            encode(result, operator_id, task_ir)
        }
        (AgentBuiltinSolver::NonlinearSpring1d, AnalysisResult::NonlinearSpring1d(result)) => {
            // A partial equilibrium is usable diagnostic data for direct callers,
            // not a completed load path for downstream workflow operators.
            if !result.converged || result.achieved_load_factor != Some(1.0) {
                return Err(failed(format!(
                    "{operator_id} did not converge at step {}: achieved load factor {:?}",
                    result.steps.len(),
                    result.achieved_load_factor
                )));
            }
            encode(result, operator_id, task_ir)
        }
        _ => Err(OperatorTaskRuntimeError::with_task(
            "operator_task_solver_result_invalid",
            "Agent engine returned a mismatched solver result variant",
            "serialize_solver_result",
            Some(task_ir),
        )),
    }
}

fn decode<T: DeserializeOwned>(
    input: Value,
    operator_id: &str,
    task_ir: &Value,
) -> Result<T, OperatorTaskRuntimeError> {
    serde_json::from_value(input).map_err(|error| {
        OperatorTaskRuntimeError::with_task(
            "operator_task_solver_input_invalid",
            format!("invalid {operator_id} input_artifact: {error}"),
            "decode_solver_input",
            Some(task_ir),
        )
    })
}

fn encode(
    result: impl Serialize,
    operator_id: &str,
    task_ir: &Value,
) -> Result<Value, OperatorTaskRuntimeError> {
    serde_json::to_value(result).map_err(|error| {
        OperatorTaskRuntimeError::with_task(
            "operator_task_solver_result_invalid",
            format!("failed to serialize {operator_id} result: {error}"),
            "serialize_solver_result",
            Some(task_ir),
        )
    })
}
