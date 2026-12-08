"""Idempotency-Key and If-Match on the write routes (issue #148, src/app/write_safety.py).

Uses the in-memory repositories and the test user from tests/conftest.py.
"""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import src.app.main as main
from src.app.db.factory import get_repos
from src.app.db.models import NewScript, ProfileUpsert, ScriptPatch, StorageError
from src.app.write_safety import parse_if_match, request_hash
from tests.conftest import TEST_USER_ID
from tests.test_script_api import setup_pipeline  # noqa: F401 - pytest fixture

EVENT = {
    "date": "2027-01-10",
    "time": "09:00",
    "all_day": False,
    "timezone": "UTC",
    "duration_min": 10,
    "category": "sports",
    "color": "lime",
    "script": {"kind": "free"},
    "note": "Practice",
    "recurrence": {"kind": "none", "days": [], "end": {"kind": "never"}},
}


def _key() -> str:
    return "k-" + uuid4().hex


@pytest.fixture
def repos():
    return main.app.dependency_overrides[get_repos]()


@pytest.fixture
def client(repos):
    repos.profiles.upsert_profile(
        TEST_USER_ID, ProfileUpsert(target_accent="American", display_name="ana")
    )
    return TestClient(main.app)


def _script(repos, title="Talk"):
    return repos.scripts.create_script(
        TEST_USER_ID, NewScript(title=title, body="Good morning.", content_hash=uuid4().hex)
    )


# ---------- helpers ----------


@pytest.mark.parametrize(
    "value,expected", [(None, None), ("3", 3), ('"3"', 3), ('W/"12"', 12), (" 7 ", 7)]
)
def test_parse_if_match_accepts_versions(value, expected):
    assert parse_if_match(value) == expected


@pytest.mark.parametrize("value", ["", "abc", '"-1"', "1.5", "*"])
def test_parse_if_match_rejects_other_values(value):
    with pytest.raises(ValueError):
        parse_if_match(value)


def test_request_hash_changes_with_method_path_and_body():
    base = request_hash("POST", "/api/scripts", b"{}")
    assert base == request_hash("post", "/api/scripts", b"{}")
    assert base != request_hash("PATCH", "/api/scripts", b"{}")
    assert base != request_hash("POST", "/api/scripts/x", b"{}")
    assert base != request_hash("POST", "/api/scripts", b'{"a":1}')


# ---------- Idempotency-Key ----------


def test_save_script_twice_with_one_key_creates_one_script(setup_pipeline, client, repos):  # noqa: F811
    key = _key()
    body = {"title": "Morning", "body": "Good morning."}
    first = client.post("/api/scripts", json=body, headers={"Idempotency-Key": key})
    second = client.post("/api/scripts", json=body, headers={"Idempotency-Key": key})

    assert first.status_code == second.status_code == 201
    assert second.json() == first.json()
    assert second.headers["Idempotent-Replayed"] == "true"
    assert "Idempotent-Replayed" not in first.headers
    assert repos.scripts.count_scripts(TEST_USER_ID) == 1


def test_without_a_key_the_route_runs_every_time(setup_pipeline, client, repos):  # noqa: F811
    client.post("/api/scripts", json={"title": "A", "body": "Good morning."})
    client.post("/api/scripts", json={"title": "B", "body": "Good evening."})
    assert repos.scripts.count_scripts(TEST_USER_ID) == 2


def test_same_key_for_another_request_is_refused(setup_pipeline, client):  # noqa: F811
    key = _key()
    headers = {"Idempotency-Key": key}
    client.post("/api/scripts", json={"title": "A", "body": "Hi."}, headers=headers)
    other = client.post(
        "/api/scripts", json={"title": "B", "body": "Bye."}, headers={"Idempotency-Key": key}
    )
    assert other.status_code == 422
    assert other.json()["error_code"] == "idempotency_key_reused"


def test_invalid_key_is_refused_before_the_route_runs(client, repos):
    script = _script(repos)
    r = client.delete(f"/api/scripts/{script.id}", headers={"Idempotency-Key": "bad key!"})
    assert r.status_code == 400
    assert r.json()["error_code"] == "invalid_idempotency_key"
    assert repos.scripts.get_script(TEST_USER_ID, script.id) is not None


def test_pending_key_answers_request_in_progress(client, repos):
    key = _key()
    script = _script(repos)
    path = f"/api/scripts/{script.id}"
    repos.idempotency.claim(TEST_USER_ID, key, request_hash("DELETE", path, b""))

    r = client.delete(path, headers={"Idempotency-Key": key})

    assert r.status_code == 409
    assert r.json()["error_code"] == "request_in_progress"
    assert r.headers["Retry-After"] == "1"
    assert repos.scripts.get_script(TEST_USER_ID, script.id) is not None


def test_delete_script_twice_gives_the_first_answer(client, repos):
    key = _key()
    script = _script(repos)
    first = client.delete(f"/api/scripts/{script.id}", headers={"Idempotency-Key": key})
    second = client.delete(f"/api/scripts/{script.id}", headers={"Idempotency-Key": key})
    assert first.status_code == second.status_code == 200   # not 404 the second time
    assert second.json() == {"deleted": True, "id": str(script.id)}


def test_server_error_forgets_the_key_so_a_retry_runs(client, repos, monkeypatch):
    key = _key()
    script = _script(repos)
    original = repos.scripts.delete_script

    def broken(*args):
        raise StorageError("down")

    monkeypatch.setattr(repos.scripts, "delete_script", broken)
    failed = client.delete(f"/api/scripts/{script.id}", headers={"Idempotency-Key": key})
    assert failed.status_code == 503

    monkeypatch.setattr(repos.scripts, "delete_script", original)
    retry = client.delete(f"/api/scripts/{script.id}", headers={"Idempotency-Key": key})
    assert retry.status_code == 200
    assert "Idempotent-Replayed" not in retry.headers


def test_delete_session_is_idempotent(client, repos):
    from tests.test_api_sessions import _create_session

    row = _create_session(repos, TEST_USER_ID)
    key = _key()
    first = client.delete(f"/api/sessions/{row.id}", headers={"Idempotency-Key": key})
    second = client.delete(f"/api/sessions/{row.id}", headers={"Idempotency-Key": key})
    assert first.status_code == second.status_code
    assert second.headers["Idempotent-Replayed"] == "true"


def test_profile_patch_is_idempotent(client, repos):
    key = _key()
    first = client.patch("/api/profile", json={"age": 30}, headers={"Idempotency-Key": key})
    second = client.patch("/api/profile", json={"age": 30}, headers={"Idempotency-Key": key})
    assert second.json() == first.json()
    assert repos.profiles.get_profile(TEST_USER_ID).version == 2   # changed once


def test_schedule_event_create_twice_with_one_key_creates_one_event(client, repos):
    key = _key()
    first = client.post("/api/schedule/events", json=EVENT, headers={"Idempotency-Key": key})
    second = client.post("/api/schedule/events", json=EVENT, headers={"Idempotency-Key": key})
    assert first.status_code == second.status_code == 201
    assert second.json()["id"] == first.json()["id"]
    assert repos.schedule.count_events(TEST_USER_ID) == 1


def test_schedule_delete_occurrence_replays_204(client):
    event = client.post("/api/schedule/events", json=EVENT).json()
    path = f"/api/schedule/events/{event['id']}/occurrences/{EVENT['date']}"
    key = _key()
    first = client.delete(path, headers={"Idempotency-Key": key})
    second = client.delete(path, headers={"Idempotency-Key": key})
    assert first.status_code == second.status_code == 204
    assert second.headers["Idempotent-Replayed"] == "true"


def test_keys_of_two_users_do_not_meet(client, repos):
    key = _key()
    script = _script(repos)
    repos.idempotency.claim(uuid4(), key, "0" * 64)   # another user, same key
    r = client.delete(f"/api/scripts/{script.id}", headers={"Idempotency-Key": key})
    assert r.status_code == 200


# ---------- If-Match ----------


def test_script_edit_with_current_version_works(setup_pipeline, client, repos):  # noqa: F811
    script = _script(repos)
    r = client.patch(
        f"/api/scripts/{script.id}", json={"title": "New"}, headers={"If-Match": '"1"'}
    )
    assert r.status_code == 200
    assert (r.json()["title"], r.json()["version"]) == ("New", 2)


def test_script_edit_with_old_version_is_a_conflict(setup_pipeline, client, repos):  # noqa: F811
    script = _script(repos)
    repos.scripts.update_script(TEST_USER_ID, script.id, ScriptPatch(title="Elsewhere"))
    r = client.patch(f"/api/scripts/{script.id}", json={"title": "Mine"}, headers={"If-Match": "1"})
    assert r.status_code == 409
    body = r.json()
    assert body["error_code"] == "version_conflict"
    assert (body["latest"]["title"], body["latest"]["version"]) == ("Elsewhere", 2)
    assert repos.scripts.get_script(TEST_USER_ID, script.id).title == "Elsewhere"


def test_bad_if_match_is_refused(setup_pipeline, client, repos):  # noqa: F811
    script = _script(repos)
    r = client.patch(f"/api/scripts/{script.id}", json={"title": "X"}, headers={"If-Match": "*"})
    assert r.status_code == 400
    assert r.json()["error_code"] == "invalid_if_match"


def test_profile_patch_with_old_version_is_a_conflict(client, repos):
    client.patch("/api/profile", json={"age": 30})   # version 2 now
    r = client.patch("/api/profile", json={"age": 40}, headers={"If-Match": "1"})
    assert r.status_code == 409
    assert r.json()["latest"]["age"] == 30
    assert repos.profiles.get_profile(TEST_USER_ID).age == 30


def test_profile_patch_with_current_version_works(client):
    r = client.patch("/api/profile", json={"age": 41}, headers={"If-Match": "1"})
    assert r.status_code == 200
    assert (r.json()["age"], r.json()["version"]) == (41, 2)


def test_schedule_patch_with_old_version_is_a_conflict(client, repos):
    event = client.post("/api/schedule/events", json=EVENT).json()
    assert event["version"] == 1
    path = f"/api/schedule/events/{event['id']}/occurrences/{EVENT['date']}"
    assert client.patch(path, json={"color": "sky"}, headers={"If-Match": "1"}).status_code == 200
    stale = client.patch(path, json={"color": "rose"}, headers={"If-Match": "1"})
    assert stale.status_code == 409
    assert stale.json()["latest"]["color"] == "sky"
    assert stale.json()["latest"]["version"] == 2


def test_conflict_answer_is_kept_for_the_same_key(setup_pipeline, client, repos):  # noqa: F811
    script = _script(repos)
    repos.scripts.update_script(TEST_USER_ID, script.id, ScriptPatch(title="Else"))
    key = _key()
    headers = {"If-Match": "1", "Idempotency-Key": key}
    first = client.patch(f"/api/scripts/{script.id}", json={"title": "Mine"}, headers=headers)
    second = client.patch(f"/api/scripts/{script.id}", json={"title": "Mine"}, headers=headers)
    assert first.status_code == second.status_code == 409
    assert second.headers["Idempotent-Replayed"] == "true"


def test_script_list_carries_the_version_for_if_match(client, repos):
    script = _script(repos)
    repos.scripts.update_script(TEST_USER_ID, script.id, ScriptPatch(title="Renamed"))
    items = client.get("/api/scripts").json()["items"]
    assert [(item["title"], item["version"]) for item in items] == [("Renamed", 2)]


def test_stale_pending_route_takeover_completes(client, repos):
    key = _key()
    script = _script(repos)
    path = f"/api/scripts/{script.id}"
    repos.idempotency.claim(TEST_USER_ID, key, request_hash("DELETE", path, b""))
    state = repos.idempotency._state
    row = state.idempotency_keys[(TEST_USER_ID, key)]
    state.idempotency_keys[(TEST_USER_ID, key)] = row.model_copy(
        update={"created_at": row.created_at - timedelta(seconds=31)}
    )
    response = client.delete(path, headers={"Idempotency-Key": key})
    assert response.status_code == 200
    assert state.idempotency_keys[(TEST_USER_ID, key)].status == "done"


def test_stale_pending_different_hash_is_rejected(client, repos):
    key = _key()
    script = _script(repos)
    repos.idempotency.claim(TEST_USER_ID, key, "other")
    state = repos.idempotency._state
    row = state.idempotency_keys[(TEST_USER_ID, key)]
    state.idempotency_keys[(TEST_USER_ID, key)] = row.model_copy(
        update={"created_at": row.created_at - timedelta(seconds=31)}
    )
    response = client.delete(f"/api/scripts/{script.id}", headers={"Idempotency-Key": key})
    assert response.status_code == 422
    assert response.json()["error_code"] == "idempotency_key_reused"


def test_claim_storage_error_returns_503(client, repos, monkeypatch):
    def fail_claim(*args):
        raise StorageError("insert failed and key was not found")

    monkeypatch.setattr(repos.idempotency, "claim", fail_claim)
    script = _script(repos)
    response = client.delete(f"/api/scripts/{script.id}", headers={"Idempotency-Key": _key()})
    assert response.status_code == 503
    assert response.json()["error_code"] == "storage_unavailable"
    assert repos.scripts.get_script(TEST_USER_ID, script.id) is not None
