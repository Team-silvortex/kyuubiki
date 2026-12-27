"""Wire bindings for the shared, explicitly supported FEM study kinds."""

from ._solver_bindings import SOLVERS

RPC_METHODS = {names[0]: method for names, method, _ in SOLVERS}
JOB_PATHS = {names[0]: path for names, _, path in SOLVERS}
_ALIASES = {alias: names[0] for names, _, _ in SOLVERS for alias in names[1:]}


def normalize_solve_kind(solve_kind: str) -> str:
    normalized = solve_kind.strip().lower()
    return _ALIASES.get(normalized, normalized)
