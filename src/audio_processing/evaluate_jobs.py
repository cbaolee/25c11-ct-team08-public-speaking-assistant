"""In-memory evaluation jobs; MVP requires one worker (CLAUDE.md R8)."""

import itertools
import logging
import shutil
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from uuid import uuid4

from src.app.constants import CONSTANTS
from src.audio_processing import cpu_gate
from src.audio_processing.contracts import AudioRejected, SttUnavailable
from src.audio_processing.pipeline import EvaluationCancelled

logger = logging.getLogger(__name__)
# Stage timings go through uvicorn's logger, which the server prints at INFO level
timing_logger = logging.getLogger("uvicorn.error.evaluate")


def load_weights(config: dict) -> dict[str, int]:
    weights = dict(config["stage_weights"])
    if (
        set(weights)
        != {"upload", "decode", "vad", "stt", "align", "fluency", "pitch", "semantic", "save"}
        or sum(weights.values()) != 100
    ):
        raise ValueError("Evaluate stage weights must cover nine stages and sum to 100")
    return weights


WEIGHTS = load_weights(CONSTANTS["evaluate_job"])


class RateLimited(Exception):  # noqa: N818
    """The user already has the maximum number of active jobs."""


@dataclass
class EvaluateJob:
    job_id: str
    user_id: str
    workdir: Path
    created_at: float
    seq: int = 0   # order of sending; the lower number gets a free CPU slot first
    status: str = "queued"
    stage: str | None = None
    stages: list[dict[str, str]] = field(
        default_factory=lambda: [
            {"key": key, "state": "done" if key == "upload" else "pending"} for key in WEIGHTS
        ]
    )
    progress: int = field(default_factory=lambda: WEIGHTS["upload"])
    result: dict | None = None
    error_code: str | None = None
    message: str | None = None
    cancel_requested: bool = False
    finished_at: float | None = None


class EvaluateJobStore:
    """Jobs of all users. At most `global_limit` jobs run at once on the whole server; the others
    wait in one first-in, first-out line (status "queued" with a `queue_position`, 1 = next).
    Among the running jobs, at most `cpu_slots` do CPU-heavy work at once (cpu_gate.CpuGate)."""

    def __init__(
        self,
        *,
        clock: Callable[[], float] = time.monotonic,
        ttl: float | None = None,
        limit: int | None = None,
        global_limit: int | None = None,
        cpu_slots: int | None = None,
    ):
        config = CONSTANTS["evaluate_job"]
        self.clock = clock
        self.ttl = config["job_ttl_s"] if ttl is None else ttl
        self.limit = config["max_running_per_user"] if limit is None else limit
        self.global_limit = config["max_running_global"] if global_limit is None else global_limit
        if self.global_limit < 1:
            raise ValueError("max_running_global must be at least 1")
        slots = config["cpu_slots"] if cpu_slots is None else cpu_slots
        if not 1 <= slots <= self.global_limit:
            raise ValueError("cpu_slots must be between 1 and max_running_global")
        self.cpu_gate = cpu_gate.CpuGate(slots)
        self._seq = itertools.count(1)
        self._jobs: dict[str, EvaluateJob] = {}
        self._waiting: list[str] = []   # job ids in arrival order, not running yet
        self._running = 0
        self._lock = threading.Lock()
        self._slot_free = threading.Condition(self._lock)

    def _cleanup(self) -> None:
        now = self.clock()
        self._jobs = {
            k: v
            for k, v in self._jobs.items()
            if v.finished_at is None or now - v.finished_at < self.ttl
        }

    def acquire_slot(self, job: EvaluateJob) -> None:
        """Block the job's worker until the job is first in line and a slot is free.

        Raises EvaluationCancelled (and leaves the line) when the user cancels while waiting.
        """
        with self._slot_free:
            while not job.cancel_requested and not (
                self._waiting and self._waiting[0] == job.job_id
                and self._running < self.global_limit
            ):
                self._slot_free.wait()
            if job.job_id in self._waiting:
                self._waiting.remove(job.job_id)
            if job.cancel_requested:
                self._slot_free.notify_all()   # the next job may now be first in line
                raise EvaluationCancelled()
            self._running += 1
            job.status = "running"

    def release_slot(self) -> None:
        with self._slot_free:
            self._running -= 1
            self._slot_free.notify_all()

    def count_active(self, user_id: str) -> int:
        with self._lock:
            return sum(
                j.user_id == user_id and j.status in {"queued", "running"}
                for j in self._jobs.values()
            )

    def create_job(self, user_id: str, workdir: Path) -> EvaluateJob:
        with self._lock:
            self._cleanup()
            if (
                sum(
                    j.user_id == user_id and j.status in {"queued", "running"}
                    for j in self._jobs.values()
                )
                >= self.limit
            ):
                raise RateLimited()
            job = EvaluateJob(str(uuid4()), user_id, workdir, self.clock(), seq=next(self._seq))
            self._jobs[job.job_id] = job
            self._waiting.append(job.job_id)
            return job

    def get(self, job_id: str, user_id: str) -> dict | None:
        with self._lock:
            self._cleanup()
            job = self._jobs.get(job_id)
            return self._snapshot(job) if job and job.user_id == user_id else None

    def cancel(self, job_id: str, user_id: str) -> dict | None:
        with self._slot_free:
            self._cleanup()
            job = self._jobs.get(job_id)
            if job is None or job.user_id != user_id:
                return None
            if job.status in {"queued", "running"} and job.stage != "save":
                job.cancel_requested = True
                self._slot_free.notify_all()   # wakes the worker if the job is still waiting
            return self._snapshot(job)

    def _snapshot(self, job: EvaluateJob) -> dict:
        waiting = job.job_id in self._waiting and not job.cancel_requested
        return {
            "job_id": job.job_id,
            "status": job.status,
            "queue_position": self._queue_position(job) if waiting else None,
            "stage": job.stage,
            "progress": job.progress,
            "stages": [s.copy() for s in job.stages],
            "result": job.result,
            "error_code": job.error_code,
            "message": job.message,
        }

    def _queue_position(self, job: EvaluateJob) -> int:
        """1 = this job runs next. Cancelled jobs still in the list are not counted."""
        ahead = 0
        for job_id in self._waiting:
            if job_id == job.job_id:
                return ahead + 1
            other = self._jobs.get(job_id)
            if other is not None and not other.cancel_requested:
                ahead += 1
        return ahead + 1

    def cancelled(self, job: EvaluateJob) -> bool:
        with self._lock:
            return job.cancel_requested

    def start(self, job: EvaluateJob, key: str) -> None:
        with self._lock:
            if job.cancel_requested:
                raise EvaluationCancelled()
            job.status = "running"
            for stage in job.stages:
                if stage["state"] == "running":
                    stage["state"] = "done"
                if stage["key"] == key:
                    stage["state"] = "running"
            job.stage = key
            job.progress = max(
                job.progress,
                min(
                    100,
                    sum(WEIGHTS[s["key"]] for s in job.stages if s["state"] in {"done", "skipped"}),
                ),
            )

    def begin_save(self, job: EvaluateJob) -> None:
        with self._lock:
            if job.cancel_requested:
                raise EvaluationCancelled()
            for stage in job.stages:
                if stage["state"] == "running":
                    stage["state"] = "done"
                elif stage["state"] == "pending" and stage["key"] != "save":
                    stage["state"] = "skipped"
                if stage["key"] == "save":
                    stage["state"] = "running"
            job.stage = "save"
            job.progress = max(
                job.progress,
                sum(WEIGHTS[s["key"]] for s in job.stages if s["state"] in {"done", "skipped"}),
            )

    def finish(
        self,
        job: EvaluateJob,
        status: str,
        *,
        result: dict | None = None,
        error_code: str | None = None,
        message: str | None = None,
    ) -> None:
        with self._lock:
            job.status, job.result, job.error_code, job.message = (
                status,
                result,
                error_code,
                message,
            )
            job.finished_at = self.clock()
            if status in {"failed", "cancelled"}:
                for stage in job.stages:
                    if stage["state"] == "running":
                        stage["state"] = "pending"
            if status == "done":
                job.stages[-1]["state"] = "done"
                job.progress = 100


def run_evaluate_job(
    store: EvaluateJobStore, job: EvaluateJob, evaluate: Callable, save: Callable
) -> None:
    """Run a job synchronously in a background worker and always remove its upload.

    The worker first waits for a server-wide slot (see EvaluateJobStore.acquire_slot), then holds
    a CPU slot for the scoring and the save; it lends that slot to other jobs while it waits for
    the speech-to-text service (cpu_gate.waiting_on_network in stt.py).
    """
    has_slot = False
    timeline: list[tuple[str, float]] = []

    def on_stage(key: str) -> None:
        timeline.append((key, time.perf_counter()))
        store.start(job, key)

    try:
        store.acquire_slot(job)
        has_slot = True
        timeline.append(("cpu_wait", time.perf_counter()))
        with cpu_gate.holding(store.cpu_gate, job.seq):
            result = evaluate(on_stage=on_stage, should_cancel=lambda: store.cancelled(job))
            timeline.append(("save", time.perf_counter()))
            store.begin_save(job)
            result = save(result)
        timeline.append(("end", time.perf_counter()))
        store.finish(job, "done", result=result)
        _log_timeline(job, timeline)
    except EvaluationCancelled:
        store.finish(job, "cancelled")
    except AudioRejected as exc:
        store.finish(job, "failed", error_code=exc.code, message=exc.message)
    except SttUnavailable:
        store.finish(
            job,
            "failed",
            error_code="stt_unavailable",
            message="The speech recognition service is not available right now. "
            "Please try again in a few minutes.",
        )
    except Exception:
        logger.exception("Evaluation job failed")
        store.finish(
            job,
            "failed",
            error_code="evaluation_failed",
            message="Evaluation failed. Please try again.",
        )
    finally:
        if has_slot:
            store.release_slot()
        shutil.rmtree(job.workdir, ignore_errors=True)


def _log_timeline(job: EvaluateJob, timeline: list[tuple[str, float]]) -> None:
    """One log line per finished job: seconds spent in each stage (cpu_wait = waiting for a CPU
    slot at the start; the stt stage includes any wait to get a slot back after the request)."""
    steps = zip(timeline, timeline[1:], strict=False)
    parts = [f"{key} {end - start:.1f}s" for (key, start), (_, end) in steps]
    timing_logger.info("Evaluate job %s stages: %s", job.seq, ", ".join(parts))
