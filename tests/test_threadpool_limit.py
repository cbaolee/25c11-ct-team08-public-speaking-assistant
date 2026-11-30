import anyio
import anyio.to_thread
import pytest
from fastapi.testclient import TestClient

import src.app.main as main
from src.app.constants import CONSTANTS


def test_constants_have_a_positive_threadpool_limit():
    tokens = CONSTANTS["server"]["threadpool_tokens"]
    assert isinstance(tokens, int)
    assert tokens >= 1


def test_startup_sets_the_threadpool_limit_from_constants(monkeypatch):
    # The start-up also refuses to run without API keys; CI has none, and this test is only
    # about the thread limit, so that check is skipped here.
    monkeypatch.setattr(main, "missing_required_settings", lambda _settings: [])
    seen = {}

    @main.app.get("/__test/threadpool-tokens")
    async def read_tokens():
        seen["tokens"] = anyio.to_thread.current_default_thread_limiter().total_tokens
        return {}

    try:
        with TestClient(main.app) as client:   # "with" runs the lifespan (startup)
            client.get("/__test/threadpool-tokens")
    finally:
        main.app.router.routes.pop()   # remove the test route again

    assert seen["tokens"] == CONSTANTS["server"]["threadpool_tokens"]


@pytest.mark.parametrize("bad", [0, -1, 2.5, True, "100"])
def test_set_threadpool_tokens_rejects_bad_values(bad):
    async def run():
        main.set_threadpool_tokens(bad)

    with pytest.raises(RuntimeError):
        anyio.run(run)


def test_set_threadpool_tokens_changes_the_limiter():
    async def run():
        main.set_threadpool_tokens(7)
        return anyio.to_thread.current_default_thread_limiter().total_tokens

    assert anyio.run(run) == 7
