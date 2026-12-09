"""CPU Gate: at most `slots` Evaluate jobs do CPU-heavy work at the same time.

A running job holds a slot while it decodes, runs VAD, encodes and scores. While it only waits
for an outside service (the speech-to-text request), it gives the slot back so the next job can
use the CPU, and asks for a slot again when the answer is in. When several jobs wait for a slot,
the job that was sent first (lowest priority number) gets it, so older jobs finish first.
"""

import threading
from collections.abc import Iterator
from contextlib import contextmanager


class CpuGate:
    def __init__(self, slots: int):
        if slots < 1:
            raise ValueError("The CPU Gate needs at least one slot")
        self.slots = slots
        self._in_use = 0
        self._waiting: set[int] = set()
        self._cond = threading.Condition()

    def acquire(self, priority: int) -> None:
        """Block until a slot is free and no waiting job was sent earlier than this one."""
        with self._cond:
            self._waiting.add(priority)
            try:
                while not (self._in_use < self.slots and priority == min(self._waiting)):
                    self._cond.wait()
            finally:
                self._waiting.discard(priority)
            self._in_use += 1
            self._cond.notify_all()   # the next waiter may also fit when more slots are free

    def release(self) -> None:
        with self._cond:
            self._in_use -= 1
            self._cond.notify_all()

    @property
    def in_use(self) -> int:
        with self._cond:
            return self._in_use


_current = threading.local()


@contextmanager
def holding(gate: CpuGate, priority: int) -> Iterator[None]:
    """Hold a CPU slot for the work inside; waiting_on_network() in that work lends it back."""
    gate.acquire(priority)
    _current.gate, _current.priority = gate, priority
    try:
        yield
    finally:
        _current.gate = None
        gate.release()


@contextmanager
def waiting_on_network() -> Iterator[None]:
    """Give the current thread's slot back while it only waits for an outside service.

    Does nothing outside holding() (baseline uploads, tests, scripts)."""
    gate = getattr(_current, "gate", None)
    if gate is None:
        yield
        return
    priority = _current.priority
    gate.release()
    _current.gate = None
    try:
        yield
    finally:
        gate.acquire(priority)
        _current.gate = gate
