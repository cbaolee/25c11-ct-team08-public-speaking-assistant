import threading
import time

import pytest

from src.audio_processing import cpu_gate
from src.audio_processing.cpu_gate import CpuGate, holding, waiting_on_network


def test_needs_a_slot():
    with pytest.raises(ValueError):
        CpuGate(0)


def test_one_slot_runs_one_holder_at_a_time():
    gate, running, peak = CpuGate(1), [0], [0]

    def work(p):
        with holding(gate, p):
            running[0] += 1
            peak[0] = max(peak[0], running[0])
            time.sleep(0.02)
            running[0] -= 1

    threads = [threading.Thread(target=work, args=(i,)) for i in range(5)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert peak[0] == 1


def test_network_wait_lends_the_slot_and_the_older_job_gets_it_back_first():
    """A (sent first) waits on the network: B uses the CPU. When A's answer is in and a slot is
    free, A goes before C even though C asked for the slot earlier."""
    gate, order = CpuGate(1), []
    a_waiting, b_running, release_b = threading.Event(), threading.Event(), threading.Event()
    a_back = threading.Event()

    def job_a():
        with holding(gate, 1):
            order.append("A cpu")
            with waiting_on_network():
                a_waiting.set()
                b_running.wait(2)
                time.sleep(0.05)   # C joins the line meanwhile
                a_back.set()
            order.append("A back")

    def job_b():
        a_waiting.wait(2)
        with holding(gate, 2):
            order.append("B cpu")
            b_running.set()
            release_b.wait(2)

    def job_c():
        b_running.wait(2)
        with holding(gate, 3):
            order.append("C cpu")

    threads = [threading.Thread(target=f) for f in (job_a, job_b, job_c)]
    [t.start() for t in threads]
    a_back.wait(2)
    time.sleep(0.05)
    release_b.set()
    [t.join(3) for t in threads]
    assert order == ["A cpu", "B cpu", "A back", "C cpu"]


def test_network_wait_outside_a_job_does_nothing():
    with waiting_on_network():
        pass
    assert getattr(cpu_gate._current, "gate", None) is None
