"""Races through the API (P5C): many duplicate completes; replay racing cancel."""

import threading

from sqlalchemy import text

from tests.db.test_api import create_batch, run_concurrently, upload
from tests.helpers import auth, file_spec, pdf_bytes


def test_twenty_parallel_completes_write_exactly_one_outbox_row(app, make_tenant, fake_storage, db_scalar):
    _, key = make_tenant()
    data = pdf_bytes()
    up = create_batch(app.test_client(), key, [file_spec("a.pdf", data)]).get_json()["uploads"][0]
    upload(fake_storage, up, data)
    statuses = run_concurrently(app, key, [up["documentId"]] * 20)
    assert statuses == [200] * 20  # a duplicate complete is a no-op success, never an error
    assert db_scalar("SELECT COUNT(*) FROM outbox_events") == 1
    assert db_scalar("SELECT status FROM documents WHERE id = :d", d=up["documentId"]) == "UPLOADED"


def test_replay_racing_cancel_leaves_one_consistent_state(app, make_tenant, fake_storage, clean_db):
    _, key = make_tenant()
    for round_ in range(6):
        data = pdf_bytes(f"r{round_}")
        body = create_batch(app.test_client(), key, [file_spec(f"r{round_}.pdf", data)]).get_json()
        doc_id, batch_id = body["uploads"][0]["documentId"], body["batchId"]
        with clean_db.begin() as conn:  # an INDEXED v1, so it can be replayed
            conn.execute(text("UPDATE documents SET status='INDEXED', active_version=1 WHERE id=:d"), {"d": doc_id})
            conn.execute(text("UPDATE batches SET status='DONE', succeeded=1 WHERE id=:b"), {"b": batch_id})
        barrier = threading.Barrier(2)
        codes = {}

        def call(name, url, barrier=barrier, codes=codes):  # bound now: no late binding
            client = app.test_client()
            barrier.wait()
            codes[name] = client.post(url, headers=auth(key)).status_code

        threads = [threading.Thread(target=call, args=("replay", f"/documents/{doc_id}/replay")),
                   threading.Thread(target=call, args=("cancel", f"/batches/{batch_id}/cancel"))]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert codes["replay"] in (202, 409) and codes["cancel"] == 202, codes  # never 500
        with clean_db.connect() as conn:
            status, pv, av = conn.execute(
                text("SELECT status, processing_version, active_version FROM documents WHERE id=:d"), {"d": doc_id}
            ).one()
            outbox = conn.execute(text("SELECT COUNT(*) FROM outbox_events WHERE aggregate_id=:d"), {"d": doc_id}).scalar()
        assert av == 1  # the served version never changes until a new version is INDEXED
        if codes["replay"] == 202:
            # cancel after replay -> CANCEL_REQUESTED; cancel before -> the replay re-opened it (UPLOADED)
            assert pv == 2 and status in ("UPLOADED", "CANCEL_REQUESTED") and outbox == 1, (status, pv, outbox)
        else:
            assert pv == 1 and status == "INDEXED" and outbox == 0
