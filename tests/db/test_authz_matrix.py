"""Authorization matrix (P5C), generated from Flask's url_map: every route x every kind of caller.

ROUTE_KINDS classifies each endpoint; the expected status of each caller follows from the kind. A route
that is not in ROUTE_KINDS fails test_every_route_is_classified: a new route can't ship without a rule.

Callers: no key, a bad key, tenant A's full key, tenant A's ask-only key, tenant B's full key (on A's ids).
"""

import re

import pytest

from apps.api.retrieval.pipeline import RetrievalDeps
from tests.conftest import make_test_app
from tests.fakes import FakeLLM
from tests.helpers import auth, file_spec, pdf_bytes

# public | read (no id) | read_id (A's resource) | mutate (no id) | mutate_id (A's resource) | ask
ROUTE_KINDS = {
    "health": "public",
    "dead_letters.list_dead_letters": "read",
    "batches.get_batch": "read_id",
    "documents.get_document": "read_id",
    "documents.document_url": "read_id",
    "batches.create_batch": "mutate",
    "batches.cancel_batch": "mutate_id",
    "documents.complete_upload": "mutate_id",
    "documents.replay_document": "mutate_id",
    "ask.ask": "ask",
}
CALLERS = ("none", "bad", "a_full", "a_ask", "b_full")


class BrokenEmbedder:
    model = "broken"

    def embed_with_usage(self, texts):
        raise RuntimeError("no network in DB tests")


def expected(kind: str, caller: str) -> set[int]:
    """Allowed statuses. Authorization outcomes are exact; "allowed" means any non-auth outcome."""
    if kind == "public":
        return {200}
    if caller in ("none", "bad"):
        return {401}
    allowed = {200, 201, 202, 409, 422, 502}  # past auth: success, or a domain/validation/upstream answer
    if caller == "a_ask":
        return allowed if kind in ("read", "read_id", "ask") else {403}
    if caller == "b_full" and kind in ("read_id", "mutate_id"):
        return {404}  # another tenant's id is "not found", never 403 (no existence oracle)
    return allowed


@pytest.fixture
def world(clean_db, test_env, fake_storage, make_tenant):
    def deps(state):
        return RetrievalDeps(settings=state.settings, sessions=state.sessions, redis=None, index=None,
                             embedder=BrokenEmbedder(), llm=FakeLLM())

    app = make_test_app(test_env, fake_storage, retrieval=deps)
    a_id, a_key = make_tenant("a")
    _, b_key = make_tenant("b")
    result = app.test_cli_runner().invoke(args=["create-ask-key", "--tenant", str(a_id)])
    a_ask = next(line.split("=", 1)[1] for line in result.output.splitlines() if line.startswith("ask_key="))
    client = app.test_client()
    body = client.post("/batches", json={"files": [file_spec("a.pdf", pdf_bytes())]}, headers=auth(a_key)).get_json()
    keys = {"none": None, "bad": "pc_not_a_real_key", "a_full": a_key, "a_ask": a_ask, "b_full": b_key}
    ids = {"batch_id": body["batchId"], "document_id": body["uploads"][0]["documentId"]}
    yield app, keys, ids
    app.extensions["pagecite"].engine.dispose()


def _url(rule: str, ids: dict) -> str:
    return re.sub(r"<(?:int:)?([^>]+)>", lambda m: str(ids[m.group(1)]), rule)


def _body(endpoint: str) -> dict | None:
    if endpoint == "batches.create_batch":
        return {"files": [file_spec("b.pdf", pdf_bytes("b"))]}
    if endpoint == "ask.ask":
        return {"question": "What is the repo rate?", "stream": False}
    return None


def test_every_route_is_classified(world):
    app, _, _ = world
    endpoints = {r.endpoint for r in app.url_map.iter_rules() if r.endpoint != "static"}
    assert endpoints - set(ROUTE_KINDS) == set(), "new route without an authorization rule in ROUTE_KINDS"
    assert set(ROUTE_KINDS) - endpoints == set(), "ROUTE_KINDS lists a route that no longer exists"


def test_authorization_matrix(world):
    app, keys, ids = world
    client = app.test_client()
    failures = []
    for rule in app.url_map.iter_rules():
        if rule.endpoint == "static":
            continue
        kind = ROUTE_KINDS[rule.endpoint]
        for method in sorted(rule.methods - {"HEAD", "OPTIONS"}):
            for caller in CALLERS:
                headers = auth(keys[caller]) if keys[caller] else {}
                resp = client.open(_url(rule.rule, ids), method=method, json=_body(rule.endpoint), headers=headers)
                if resp.status_code not in expected(kind, caller):
                    failures.append(f"{method} {rule.rule} as {caller}: {resp.status_code} "
                                    f"(expected {sorted(expected(kind, caller))})")
                if resp.status_code >= 400:  # every failure is the error envelope, never a traceback
                    err = (resp.get_json(silent=True) or {}).get("error") or {}
                    if not {"code", "message", "request_id"} <= set(err):
                        failures.append(f"{method} {rule.rule} as {caller}: no error envelope")
    assert failures == []
