"""Minimal stdlib tracer that writes Trace Theater JSON (see src/types.ts).

Exception text and explicit input/output can contain private data. Nothing
from the environment, call stack, or arguments is captured automatically.
"""
import json
import time
import uuid
from contextlib import contextmanager
from dataclasses import asdict, dataclass

KINDS = ("agent", "llm", "tool", "retrieval", "other")


@dataclass
class Span:
    id: str
    name: str
    kind: str
    start: float
    end: float
    status: str = "ok"
    parentId: str | None = None
    error: str | None = None
    input: object = None
    output: object = None
    tokens: int | None = None
    retryOf: str | None = None

    def to_dict(self) -> dict:
        return {k: v for k, v in asdict(self).items() if v is not None}


class Tracer:
    def __init__(self, name: str = "trace"):
        self.id = uuid.uuid4().hex
        self.name = name
        self._t0 = time.monotonic()
        self._spans: list[Span] = []
        self._stack: list[Span] = []

    def _now(self) -> float:
        return round((time.monotonic() - self._t0) * 1000, 3)

    @contextmanager
    def span(self, name: str, kind: str, input: object = None, retry_of: str | None = None):
        if kind not in KINDS:
            raise ValueError(f"unknown kind {kind!r}")
        s = Span(
            id=uuid.uuid4().hex[:12],
            name=name,
            kind=kind,
            start=self._now(),
            end=self._now(),
            parentId=self._stack[-1].id if self._stack else None,
            input=input,
            retryOf=retry_of,
        )
        self._spans.append(s)
        self._stack.append(s)
        try:
            yield s
        except Exception as exc:
            s.status = "error"
            s.error = f"{type(exc).__name__}: {exc}"
            raise
        finally:
            s.end = self._now()
            self._stack.pop()

    def trace(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "spans": [s.to_dict() for s in sorted(self._spans, key=lambda s: s.start)],
        }


def demo() -> dict:
    t = Tracer("slow-build-demo")
    with t.span("answer", "agent", input={"question": "why is the build slow?"}) as root:
        with t.span("plan", "llm", input={"messages": ["check the cache tool"]}) as plan:
            plan.output = "call local_tool"
            plan.tokens = 42
        failed_id = None
        try:
            with t.span("local_tool", "tool", input={"path": "cache"}) as tool:
                time.sleep(0.35)  # simulate a slow response in this example only
                raise TimeoutError("local tool timed out")
        except TimeoutError:
            failed_id = tool.id
        with t.span("local_tool", "tool", input={"path": "cache"}, retry_of=failed_id) as retry:
            time.sleep(0.15)
            retry.output = {"ok": True}
        with t.span("summarize", "llm", input={"result": "retry succeeded"}) as summary:
            summary.output = "build is slow because the first cache read timed out"
            summary.tokens = 18
        root.output = summary.output
    return t.trace()


if __name__ == "__main__":
    print(json.dumps(demo(), indent=2))
