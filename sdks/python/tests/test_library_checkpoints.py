import unittest
from unittest.mock import call, patch

from kyuubiki_sdk import ControlPlaneClient
from kyuubiki_sdk.errors import KyuubikiHttpError


class LibraryCheckpointTests(unittest.TestCase):
    def setUp(self):
        self.client = ControlPlaneClient("http://127.0.0.1")
        self.body = {"request_id": "save-request-123456", "payload": {"tip_force": 140}}

    def test_project_and_model_reads_do_not_replay_a_write(self):
        c, body = self.client, self.body
        with patch.object(c, "_request") as request:
            c.list_projects()
            c.create_project(body)
            c.create_model("p1", body)
            c.fetch_checkpoint("model", "p1", body["request_id"])
            c.create_model_version("m1", "v1", body)
            c.fetch_checkpoint("version", "m1", body["request_id"])
            c.fetch_model_version("v2")
            c.fetch_project_bundle("p1")
        self.assertEqual(request.call_args_list, [
            call("/api/v1/projects"),
            call("/api/v1/projects", method="POST", payload=body),
            call("/api/v1/projects/p1/models", method="POST", payload=body),
            call("/api/v1/checkpoints/model/p1/save-request-123456"),
            call("/api/v1/models/m1/versions/after/v1", method="POST", payload=body),
            call("/api/v1/checkpoints/version/m1/save-request-123456"),
            call("/api/v1/model-versions/v2"),
            call("/api/v1/projects/p1/bundle"),
        ])
        self.assertNotIn("expected_version_id", body)

    def test_guarded_write_never_falls_back(self):
        for status in (404, 409):
            with self.subTest(status=status), patch.object(
                self.client, "_request", side_effect=KyuubikiHttpError(status, "{}")
            ) as request:
                with self.assertRaises(KyuubikiHttpError) as caught:
                    self.client.create_model_version("m1", "v1", self.body)
                self.assertEqual(caught.exception.status_code, status)
                request.assert_called_once_with(
                    "/api/v1/models/m1/versions/after/v1", method="POST", payload=self.body
                )

    def test_invalid_intent_is_refused_before_dispatch(self):
        c, body = self.client, self.body
        with patch.object(c, "_request") as request:
            for invalid in ("", "x" * 15, "x" * 129, "save-request-123456\n", None):
                with self.assertRaises(ValueError):
                    c.create_project({"request_id": invalid})
                with self.assertRaises(ValueError):
                    c.fetch_checkpoint("version", "m1", invalid)
            for operation in (
                lambda: c.create_model("p1", {}),
                lambda: c.create_model("p1/p2", body),
                lambda: c.create_model_version("m1", "", body),
                lambda: c.create_model_version("m1", "v1", dict(body, expected_version_id="v2")),
                lambda: c.fetch_checkpoint("project", "p1", body["request_id"]),
                lambda: c.fetch_model_version("v1?other"),
                lambda: c.fetch_project_bundle(".."),
            ):
                with self.assertRaises(ValueError):
                    operation()
            request.assert_not_called()
