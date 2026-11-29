"""B5 (P5C): reconcile documents stuck because the broker lost a message the relay had already published.

Rows are backdated by MySQL's own clock (NOW(6) - INTERVAL n MINUTE): the reconcile cutoff is computed in
SQL too, so app/DB clock or timezone skew can't make a document look stuck too early, or never.
"""

import json

import pytest
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

from apps.api.config import Settings
from apps.api.reconcile import STAGE_REQUEUE, reconcile
from apps.worker.relay import relay_once
from tests.conftest import Recorder

STAGES = ("parse", "chunk", "embed", "index")


def seed(engine, tenant_id: int, status: str, minutes_ago: int, done: tuple[str, ...] = (), running: str | None = None,
         unpublished: bool = False) -> int:
    """One document in `status`, last updated `minutes_ago` (MySQL clock); `done` stages have processed jobs."""
    with engine.begin() as conn:
        batch_id = conn.execute(text("INSERT INTO batches (tenant_id, total, status) VALUES (:t, 1, 'PROCESSING')"),
                                {"t": tenant_id}).lastrowid
        doc_id = conn.execute(text(
            "INSERT INTO documents (batch_id, tenant_id, object_key, filename, sha256, size_bytes, mime, status) "
            "VALUES (:b, :t, :k, 'f.pdf', REPEAT('a', 64), 1, 'application/pdf', :s)"),
            {"b": batch_id, "t": tenant_id, "k": f"tenant/{tenant_id}/batch/{batch_id}/x.pdf", "s": status}).lastrowid
        for stage in done:
            conn.execute(text("INSERT INTO processed_jobs (job_key) VALUES (:k)"), {"k": f"doc:{doc_id}:{stage}:v1"})
            conn.execute(text("INSERT INTO document_stages (document_id, stage, version, status, attempts, started_at, finished_at) "
                              "VALUES (:d, :s, 1, 'SUCCEEDED', 1, NOW(6) - INTERVAL :m MINUTE, NOW(6) - INTERVAL :m MINUTE)"),
                         {"d": doc_id, "s": stage, "m": minutes_ago + 1})
        if running:
            conn.execute(text("INSERT INTO document_stages (document_id, stage, version, status, attempts, started_at) "
                              "VALUES (:d, :s, 1, 'RUNNING', 1, NOW(6) - INTERVAL :m MINUTE)"),
                         {"d": doc_id, "s": running, "m": minutes_ago})
        conn.execute(text("INSERT INTO outbox_events (type, aggregate_id, payload, created_at, published_at) "
                          "VALUES ('document.uploaded', :d, :p, NOW(6) - INTERVAL :m MINUTE, "
                          + ("NULL" if unpublished else "NOW(6) - INTERVAL :m MINUTE") + ")"),
                     {"d": doc_id, "p": json.dumps({"document_id": doc_id, "version": 1}), "m": minutes_ago + 1})
        # last: the backdated updated_at (an explicit value wins over ON UPDATE CURRENT_TIMESTAMP)
        conn.execute(text("UPDATE documents SET updated_at = NOW(6) - INTERVAL :m MINUTE WHERE id = :d"),
                     {"d": doc_id, "m": minutes_ago})
    return doc_id


def requeue_events(engine) -> list[dict]:
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT payload FROM outbox_events WHERE type = :t ORDER BY id"), {"t": STAGE_REQUEUE}).all()
    return [json.loads(p) if isinstance(p, str) else p for (p,) in rows]


@pytest.fixture
def tenant(clean_db, make_tenant):
    tenant_id, _ = make_tenant("reconcile")
    return tenant_id


def test_a_document_stuck_past_the_cutoff_is_requeued_and_the_relay_enqueues_its_stage(clean_db, tenant):
    doc = seed(clean_db, tenant, "PARSING", minutes_ago=61, running="parse")
    with sessionmaker(clean_db)() as session:
        stuck, requeued = reconcile(session, older_than_min=60)
    assert [(s.document_id, s.stage, s.version) for s in stuck] == [(doc, "parse", 1)] and requeued == 1
    assert requeue_events(clean_db) == [{"document_id": doc, "version": 1, "stage": "parse"}]
    rec = Recorder()
    with sessionmaker(clean_db)() as session:
        assert relay_once(session, rec) == 1
    assert rec.calls == [("pagecite.parse", doc, 1)]


def test_the_cutoff_is_computed_by_mysql(clean_db, tenant):
    seed(clean_db, tenant, "PARSING", minutes_ago=59, running="parse")
    with sessionmaker(clean_db)() as session:
        stuck, requeued = reconcile(session, older_than_min=60)
    assert stuck == [] and requeued == 0


def test_the_current_stage_is_the_first_without_a_processed_job(clean_db, tenant):
    doc = seed(clean_db, tenant, "EMBEDDING", minutes_ago=90, done=("parse", "chunk"), running="embed")
    with sessionmaker(clean_db)() as session:
        stuck, _ = reconcile(session, older_than_min=60)
    assert [(s.document_id, s.stage) for s in stuck] == [(doc, "embed")]


def test_uploaded_with_no_stage_row_requeues_parse(clean_db, tenant):
    doc = seed(clean_db, tenant, "UPLOADED", minutes_ago=120)
    with sessionmaker(clean_db)() as session:
        stuck, _ = reconcile(session, older_than_min=60)
    assert [(s.document_id, s.stage) for s in stuck] == [(doc, "parse")]


def test_healthy_terminal_or_not_yet_relayed_documents_are_left_alone(clean_db, tenant):
    seed(clean_db, tenant, "EMBEDDING", minutes_ago=5, done=("parse", "chunk"), running="embed")  # healthy
    seed(clean_db, tenant, "INDEXED", minutes_ago=600, done=STAGES)  # finished
    seed(clean_db, tenant, "FAILED", minutes_ago=600)  # terminal
    seed(clean_db, tenant, "UPLOADED", minutes_ago=600, unpublished=True)  # the relay is behind: not B5
    with sessionmaker(clean_db)() as session:
        stuck, requeued = reconcile(session, older_than_min=60)
    assert stuck == [] and requeued == 0


def test_a_stage_started_recently_is_not_stuck_even_if_the_document_row_is_old(clean_db, tenant):
    doc = seed(clean_db, tenant, "PARSING", minutes_ago=90, running="parse")
    with clean_db.begin() as conn:
        conn.execute(text("UPDATE document_stages SET started_at = NOW(6) - INTERVAL 2 MINUTE WHERE document_id = :d"), {"d": doc})
    with sessionmaker(clean_db)() as session:
        stuck, _ = reconcile(session, older_than_min=60)
    assert stuck == []


def test_reconciling_twice_within_the_window_requeues_once(clean_db, tenant):
    seed(clean_db, tenant, "PARSING", minutes_ago=61, running="parse")
    with sessionmaker(clean_db)() as session:
        assert reconcile(session, older_than_min=60)[1] == 1
    with sessionmaker(clean_db)() as session:
        stuck, requeued = reconcile(session, older_than_min=60)
    assert requeued == 0 and stuck == []
    assert len(requeue_events(clean_db)) == 1


def test_dry_run_writes_nothing(clean_db, tenant):
    seed(clean_db, tenant, "PARSING", minutes_ago=61, running="parse")
    with sessionmaker(clean_db)() as session:
        stuck, requeued = reconcile(session, older_than_min=60, dry_run=True)
    assert len(stuck) == 1 and requeued == 0 and requeue_events(clean_db) == []


def test_cli_prints_ids_only(app, clean_db, tenant):
    doc = seed(clean_db, tenant, "PARSING", minutes_ago=61, running="parse")
    result = app.test_cli_runner().invoke(args=["reconcile-stuck", "--older-than-min", "60"])
    assert result.exit_code == 0, result.output
    assert f"stuck=1 requeued=1 ids={doc}:parse:v1" in result.output


def test_stuck_after_must_exceed_the_visibility_timeout_plus_retry_backoff():
    with pytest.raises(ValueError, match="STUCK_AFTER_MIN"):
        Settings(database_url="x", s3_bucket="b", stuck_after_min=30)  # 1800 s < 1800 + 300 s
    assert Settings(database_url="x", s3_bucket="b").stuck_after_min == 60
