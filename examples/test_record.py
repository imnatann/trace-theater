import json
import unittest

import record


class TestRecord(unittest.TestCase):
    def test_demo_trace_shape(self):
        trace = record.demo()
        self.assertEqual(trace["name"], "slow-build-demo")
        spans = trace["spans"]
        self.assertEqual([s["start"] for s in spans], sorted(s["start"] for s in spans))

        root = spans[0]
        self.assertEqual(root["name"], "answer")
        self.assertEqual(root["kind"], "agent")
        self.assertNotIn("parentId", root)
        self.assertEqual(sum(s.get("tokens", 0) for s in spans), 60)
        self.assertTrue(all(s["end"] >= s["start"] for s in spans))

        tools = [s for s in spans if s["kind"] == "tool"]
        failed = next(s for s in tools if s["status"] == "error")
        retry = next(s for s in tools if s["status"] == "ok")
        self.assertEqual(failed["error"], "TimeoutError: local tool timed out")
        self.assertEqual(retry["retryOf"], failed["id"])
        self.assertNotIn("retryOf", failed)

        for s in spans[1:]:
            self.assertEqual(s["parentId"], root["id"])
        json.dumps(trace)

    def test_span_context_manager(self):
        t = record.Tracer("ctx")
        with t.span("outer", "other", input={"k": 1}) as outer:
            with self.assertRaises(ValueError) as cm:
                with t.span("inner", "retrieval") as inner:
                    self.assertEqual(inner.parentId, outer.id)
                    inner.tokens = 3
                    raise ValueError("boom")
            self.assertEqual(str(cm.exception), "boom")
            outer.output = {"done": True}

        spans = t.trace()["spans"]
        outer_d, inner_d = spans
        self.assertEqual(outer_d["status"], "ok")
        self.assertEqual(outer_d["input"], {"k": 1})
        self.assertEqual(outer_d["output"], {"done": True})
        self.assertNotIn("tokens", outer_d)
        self.assertEqual(inner_d["status"], "error")
        self.assertEqual(inner_d["error"], "ValueError: boom")
        self.assertEqual(inner_d["tokens"], 3)
        self.assertNotIn("input", inner_d)
        self.assertEqual(inner_d["parentId"], outer_d["id"])
        self.assertLessEqual(outer_d["start"], inner_d["start"])
        self.assertGreaterEqual(outer_d["end"], inner_d["end"])

        with self.assertRaises(ValueError):
            with t.span("bad", "nope"):
                pass


if __name__ == "__main__":
    unittest.main()
