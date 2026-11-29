"""Reconcile documents stuck in flight (P5C B5): `flask --app apps.api reconcile-stuck`, every 10 min in prod.

The outbox guarantees a message reaches the broker, but not that the broker keeps it: if Redis loses a
message the relay already marked published (a crash between AOF syncs, an unclean stop), nothing would
re-send it and the document would stay UPLOADED/PARSING/... forever.

A document is stuck when ALL of these hold (every time comparison is done by MySQL, `NOW(6) - INTERVAL`,
so app/DB clock or timezone skew can't make it look stuck too early, or never):
- it is in flight (UPLOADED, PARSING, CHUNKING, EMBEDDING, RETRY_WAIT, CANCEL_REQUESTED), and its row
  hasn't changed for STUCK_AFTER_MIN (default 60; it must exceed the visibility timeout + max retry
  backoff, so a redelivery that is still coming is not mistaken for a loss);
- none of its outbox events is unpublished (if the relay is behind, that's not this problem);
- its current stage (the first of parse -> chunk -> embed -> index without a processed job) didn't start
  within the window, and wasn't already requeued within it (at most one requeue per window).

Requeue = one `stage.requeue` outbox event {document_id, version, stage}; the relay enqueues that stage's
task with the same document and version, so the same idempotency keys apply (begin_stage: SKIP if
terminal or superseded, DUPLICATE -> next stage for finished work, CANCEL if requested). Logs ids only.
"""

import json
import logging
from dataclasses import dataclass

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

log = logging.getLogger("pagecite.reconcile")

STAGE_REQUEUE = "stage.requeue"
STAGES = ("parse", "chunk", "embed", "index")
IN_FLIGHT = ("UPLOADED", "PARSING", "CHUNKING", "EMBEDDING", "RETRY_WAIT", "CANCEL_REQUESTED")
LOCK_NAME = "pagecite-reconcile"


@dataclass(frozen=True)
class Stuck:
    document_id: int
    version: int
    stage: str


def find_stuck(session: Session, older_than_min: int) -> list[Stuck]:
    n = {"n": int(older_than_min)}
    candidates = session.execute(text(
        "SELECT d.id, d.processing_version FROM documents d "
        "WHERE d.status IN :statuses AND d.updated_at < NOW(6) - INTERVAL :n MINUTE "
        "AND NOT EXISTS (SELECT 1 FROM outbox_events o WHERE o.aggregate_id = d.id AND o.published_at IS NULL) "
        "ORDER BY d.id").bindparams(bindparam("statuses", expanding=True)), {**n, "statuses": list(IN_FLIGHT)}).all()
    stuck = []
    for doc_id, version in candidates:
        keys = [f"doc:{doc_id}:{s}:v{version}" for s in STAGES]
        done = {k for (k,) in session.execute(
            text("SELECT job_key FROM processed_jobs WHERE job_key IN :keys").bindparams(bindparam("keys", expanding=True)),
            {"keys": keys})}
        stage = next((s for s, k in zip(STAGES, keys) if k not in done), None)
        if stage is None:
            continue  # every stage finished: the status update itself must be in flight, not lost
        recent = session.execute(text(
            "SELECT "
            " (SELECT COUNT(*) FROM document_stages WHERE document_id = :d AND stage = :s AND version = :v "
            "   AND started_at >= NOW(6) - INTERVAL :n MINUTE) "
            "+ (SELECT COUNT(*) FROM outbox_events WHERE aggregate_id = :d AND type = :t "
            "   AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.stage')) = :s AND JSON_EXTRACT(payload, '$.version') = :v "
            "   AND created_at >= NOW(6) - INTERVAL :n MINUTE)"),
            {**n, "d": doc_id, "s": stage, "v": version, "t": STAGE_REQUEUE}).scalar()
        if not recent:
            stuck.append(Stuck(doc_id, version, stage))
    return stuck


def reconcile(session: Session, older_than_min: int, dry_run: bool = False) -> tuple[list[Stuck], int]:
    """(stuck documents, events written). One run at a time (MySQL named lock); one transaction."""
    with session.begin():
        if not session.execute(text("SELECT GET_LOCK(:l, 0)"), {"l": LOCK_NAME}).scalar():
            log.info("reconcile_skipped reason=another_run_holds_the_lock")
            return [], 0
        try:
            stuck = find_stuck(session, older_than_min)
            if not dry_run:
                for s in stuck:
                    session.execute(text(
                        "INSERT INTO outbox_events (type, aggregate_id, payload) VALUES (:t, :d, :p)"),
                        {"t": STAGE_REQUEUE, "d": s.document_id,
                         "p": json.dumps({"document_id": s.document_id, "version": s.version, "stage": s.stage})})
                    log.info("reconcile_requeue document_id=%s stage=%s version=%s", s.document_id, s.stage, s.version)
        finally:
            session.execute(text("SELECT RELEASE_LOCK(:l)"), {"l": LOCK_NAME})
    return stuck, 0 if dry_run else len(stuck)

