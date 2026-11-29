"""B5 drill on the running FAKE stack (P5C): delete a real broker message, then reconcile.

    docker compose -f docker-compose.yml -f docker-compose.fake.yml up -d
    uv run python scripts/lost_message_drill.py

1. Stop the parse worker, upload one document to a throwaway tenant, and wait for the relay to put its
   parse message in the broker queue.
2. Delete exactly that message (LREM, matched by the document id in the kombu headers).
3. Start the parse worker: the document stays UPLOADED (nothing will ever re-send it).
4. `flask reconcile-stuck --older-than-min 0` -> the document is INDEXED, and its chunks are in Redis.
The tenant is purged at the end. Exit code 0 only if every check passes.
"""

import json
import subprocess
import sys
import time
from pathlib import Path

import redis
import requests
from sqlalchemy import create_engine, text

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import smoke_ingest  # noqa: E402
from failure_drill import API, compose, new_batch  # noqa: E402

from apps.api.config import Settings  # noqa: E402
from apps.api.search_index import count_tenant, index_config, make_redis  # noqa: E402


def main() -> int:
    if requests.get(f"{API}/health", timeout=5).json().get("providers") != "fake":
        print("refusing: the stack is not running with PROVIDERS=fake")
        return 2
    checks = smoke_ingest.Checks()
    settings = Settings()
    engine = create_engine(settings.database_url, pool_pre_ping=True)
    name = f"drill-b5-{time.strftime('%H%M%S')}"
    key = smoke_ingest.seed_tenant(name, max_batch_files=5)
    headers = {"X-Tenant-Key": key}
    with engine.connect() as conn:
        tenant_id = conn.execute(text("SELECT id FROM tenants WHERE name = :n"), {"n": name}).scalar()
    pdf = ROOT / "samples" / "01-leave-policy.pdf"
    broker = redis.Redis.from_url(settings.celery_broker_url, protocol=2)
    try:
        compose("stop", "worker-parse")
        body = new_batch(key, [pdf])
        up = body["uploads"][0]
        doc_id = up["documentId"]
        requests.put(up["presignedUrl"], data=pdf.read_bytes(), headers=up["headers"], timeout=30).raise_for_status()
        requests.post(f"{API}/documents/{doc_id}/complete", headers=headers, timeout=30).raise_for_status()
        removed = 0
        wanted = f"({doc_id}, 1)"
        for _ in range(30):
            for raw in broker.lrange("parse", 0, -1):
                if json.loads(raw).get("headers", {}).get("argsrepr") == wanted:
                    removed += broker.lrem("parse", 1, raw)
            if removed:
                break
            time.sleep(1)
        checks.add("the test document's parse message was deleted from the broker", removed == 1, f"removed={removed}")
        compose("start", "worker-parse")
        time.sleep(10)
        status = requests.get(f"{API}/documents/{doc_id}", headers=headers, timeout=30).json()["document"]["status"]
        checks.add("without reconcile the document stays stuck", status == "UPLOADED", status)

        out = subprocess.run(["docker", "compose", "exec", "-T", "api", "flask", "--app", "apps.api", "reconcile-stuck",
                              "--older-than-min", "0"], cwd=ROOT, capture_output=True, text=True)
        print(f"  reconcile: {out.stdout.strip()}")
        checks.add("reconcile-stuck requeued the document", f"{doc_id}:parse:v1" in out.stdout, out.stdout.strip())
        for _ in range(60):
            status = requests.get(f"{API}/documents/{doc_id}", headers=headers, timeout=30).json()["document"]["status"]
            if status in ("INDEXED", "FAILED"):
                break
            time.sleep(2)
        checks.add("after reconcile the document is INDEXED", status == "INDEXED", status)
        with engine.connect() as conn:
            mysql_chunks = conn.execute(text("SELECT COUNT(*) FROM chunks WHERE document_id = :d"), {"d": doc_id}).scalar()
        redis_chunks = count_tenant(make_redis(settings.redis_url), index_config(settings), tenant_id)
        checks.add("chunks in MySQL == in Redis (no duplicates)", mysql_chunks == redis_chunks and mysql_chunks > 0,
                   f"mysql={mysql_chunks} redis={redis_chunks}")
    finally:
        compose("start", "worker-parse")
        out = subprocess.run(["docker", "compose", "exec", "-T", "api", "flask", "--app", "apps.api", "purge-tenant",
                              "--tenant", str(tenant_id), "--yes"], cwd=ROOT, capture_output=True, text=True)
        print(f"cleanup: {out.stdout.strip() or out.stderr.strip()[-200:]}")
    passed = sum(ok for _, ok, _ in checks.results)
    print(f"{'PASS' if checks.ok else 'FAIL'}: {passed}/{len(checks.results)} checks")
    return 0 if checks.ok else 1


if __name__ == "__main__":
    sys.exit(main())
