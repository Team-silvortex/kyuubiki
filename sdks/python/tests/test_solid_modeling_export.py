import contextlib
import io
import unittest
from unittest.mock import Mock

from examples.run_solid_modeling import GRAPHS, run


def series(order):
    graph, (_, solver) = next(item for item in GRAPHS.items() if item[1][0] == order)
    jobs = []
    results = []
    for n in (1, 2, 4):
        seed = {"nodes": [None]*(n+1)**3, "elements": [None]*(6*n**3)}
        count = len(seed["nodes"])
        cells = seed["elements"]
        if order == "P2":
            seed["element_order"] = order
            count = (2*n+1)**3
            cells = [list(range(10)) for _ in cells]
        jobs.append({"graph": {"id": graph, "nodes": [{"kind": "solve", "operator_id": solver}]},
                     "input_artifacts": {"seed": seed}})
        result = {"max_displacement": 1., "elements": cells, "nodes": [None]*count}
        if order == "P2":
            result["element_order"] = "P2"
        results.append({"terminal": {"job": {"job_id": str(n), "status": "completed"},
                                    "result": {"artifacts": {"output.result": result}}}})
    session = Mock()
    session.submit_workflow_graph_job.side_effect = [{"job": {"job_id": str(n)}} for n in (1, 2, 4)]
    session.wait_for_job.side_effect = results
    return session, {"format": "kyuubiki.solid-refinement-jobs/v1", "jobs": jobs}, results


class SolidExportTest(unittest.TestCase):
    def test_legacy_and_quadratic_result_readback(self):
        with contextlib.redirect_stderr(io.StringIO()):
            for order, counts in [("P1", [8, 27, 125]), ("P2", [27, 125, 729])]:
                session, plan, _ = series(order)
                rows = run(session, plan)["rows"]
                self.assertEqual([(r["element_order"], r["nodes"]) for r in rows],
                                 [(order, n) for n in counts])

    def test_quadratic_never_falls_back_to_an_untagged_result(self):
        session, plan, results = series("P2")
        del results[0]["terminal"]["result"]["artifacts"]["output.result"]["element_order"]
        with self.assertRaisesRegex(ValueError, "Incomplete solid result"), contextlib.redirect_stderr(io.StringIO()):
            run(session, plan)
        self.assertEqual(session.submit_workflow_graph_job.call_count, 1)

    def test_mixed_orders_fail_before_first_submission(self):
        session, plan, _ = series("P2")
        plan["jobs"][2] = series("P1")[1]["jobs"][2]
        with self.assertRaisesRegex(ValueError, "same element order"):
            run(session, plan)
        session.submit_workflow_graph_job.assert_not_called()
