"""B5 end to end (P5C): a broker-lost message leaves a document stuck; reconcile brings it to INDEXED, and
requeueing again creates no duplicate chunks. Real MinIO, MySQL test DB, Redis test index, eager Celery."""

import json

import pytest
from sqlalchemy import text

from apps.api.reconcile import STAGE_REQUEUE, reconcile
from apps.api.search_index import count_tenant
from apps.worker.relay import relay_once
from tests.integration.conftest import upload_samples

pytestmark = pytest.mark.integration


def _status(engine, doc_id):
    with engine.connect() as conn:
        return conn.execute(text("SELECT status FROM documents WHERE id = :d"), {"d": doc_id}).scalar()


def _chunks(engine, doc_id):
    with engine.connect() as conn:
        return conn.execute(text("SELECT COUNT(*) FROM chunks WHERE document_id = :d"), {"d": doc_id}).scalar()


def test_lost_broker_message_is_reconciled_to_indexed_without_duplicates(s3_app, make_tenant, worker_ctx, clean_db,
                                                                          redis_index):
    r, cfg = redis_index
    tenant_id, key = make_tenant(max_file_mb=5, max_batch_files=5)
    (doc_id,) = upload_samples(s3_app.test_client(), key, only=["01-leave-policy.pdf"]).values()
    with clean_db.begin() as conn:  # the relay "published" it, then the broker lost the message
        conn.execute(text("UPDATE outbox_events SET published_at = NOW(6) WHERE aggregate_id = :d"), {"d": doc_id})
        conn.execute(text("UPDATE documents SET updated_at = NOW(6) - INTERVAL 61 MINUTE WHERE id = :d"), {"d": doc_id})
    with worker_ctx.sessions() as session:
        assert relay_once(session, worker_ctx.enqueue) == 0  # nothing left to send: stuck for good without B5's fix
    assert _status(clean_db, doc_id) == "UPLOADED"

    with worker_ctx.sessions() as session:
        stuck, requeued = reconcile(session, older_than_min=60)
    assert [(s.document_id, s.stage) for s in stuck] == [(doc_id, "parse")] and requeued == 1
    with worker_ctx.sessions() as session:
        assert relay_once(session, worker_ctx.enqueue) == 1  # eager Celery runs parse -> chunk -> embed -> index
    assert _status(clean_db, doc_id) == "INDEXED"
    chunks = _chunks(clean_db, doc_id)
    assert chunks > 0 and count_tenant(r, cfg, tenant_id) == chunks

    with worker_ctx.sessions() as session:  # healthy now: a no-op
        assert reconcile(session, older_than_min=0) == ([], 0)

    with clean_db.begin() as conn:  # requeue every stage again, as an over-eager reconcile would
        for stage in ("parse", "chunk", "embed", "index"):
            conn.execute(text("INSERT INTO outbox_events (type, aggregate_id, payload) VALUES (:t, :d, :p)"),
                         {"t": STAGE_REQUEUE, "d": doc_id, "p": json.dumps({"document_id": doc_id, "version": 1, "stage": stage})})
    with worker_ctx.sessions() as session:
        assert relay_once(session, worker_ctx.enqueue) == 4
    assert _status(clean_db, doc_id) == "INDEXED"
    assert _chunks(clean_db, doc_id) == chunks and count_tenant(r, cfg, tenant_id) == chunks  # no duplicates
