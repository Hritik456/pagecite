"""Failure-injection drills on the running FAKE stack (P5C). No OpenAI calls.

    docker compose -f docker-compose.yml -f docker-compose.fake.yml up -d
    uv run python scripts/failure_drill.py

A throwaway tenant is seeded and purged at the end (eval-rbi is never touched). Drills:
1. MinIO stopped during `complete`  -> 503 STORAGE_UNAVAILABLE envelope, no traceback; works again after start.
2. Redis stopped during /ask        -> 503 INDEX_UNAVAILABLE envelope; the API answers again after start
                                       without being restarted.
3. MySQL restarted mid-ingest       -> every document ends INDEXED or FAILED (none stuck), MySQL = Redis.
Exit code 0 only if every check passes.
"""

import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

import requests
from sqlalchemy import create_engine, text

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import smoke_ingest  # noqa: E402

from apps.api.config import Settings  # noqa: E402
from apps.api.search_index import count_tenant, index_config, make_redis  # noqa: E402

API = "http://localhost:8000/api"
SAMPLES = ROOT / "samples"
checks = smoke_ingest.Checks()


def compose(*args: str) -> None:
    subprocess.run(["docker", "compose", *args], cwd=ROOT, check=True, capture_output=True)


def wait_http(url: str, timeout: float = 120) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        try:
            if requests.get(url, timeout=3).status_code == 200:
                return True
        except requests.RequestException:
            pass
        time.sleep(1)
    return False


def envelope_ok(resp, status: int, code: str) -> bool:
    try:
        err = resp.json()["error"]
    except (ValueError, KeyError):
        return False
    return resp.status_code == status and err.get("code") == code and "Traceback" not in resp.text


def new_batch(key: str, files: list[Path]) -> dict:
    spec = [{"name": f.name, "size": f.stat().st_size, "sha256": hashlib.sha256(f.read_bytes()).hexdigest(),
             "mime": "application/pdf"} for f in files]
    resp = requests.post(f"{API}/batches", json={"files": spec}, headers={"X-Tenant-Key": key}, timeout=30)
    resp.raise_for_status()
    return resp.json()


def main() -> int:
    if requests.get(f"{API}/health", timeout=5).json().get("providers") != "fake":
        print("refusing: the stack is not running with PROVIDERS=fake")
        return 2
    settings = Settings()
    engine = create_engine(settings.database_url, pool_pre_ping=True)
    key = smoke_ingest.seed_tenant(f"drill-{time.strftime('%H%M%S')}", max_batch_files=20)
    headers = {"X-Tenant-Key": key}
    with engine.connect() as conn:
        tenant_id = conn.execute(text("SELECT id FROM tenants WHERE name LIKE 'drill-%' ORDER BY id DESC LIMIT 1")).scalar()
    manifest = json.loads((SAMPLES / "manifest.json").read_text())
    pdfs = [SAMPLES / m["file"] for m in manifest if not m["scanned"]]

    try:
        print("\n== 1. MinIO down during complete")
        body = new_batch(key, pdfs[:1])
        up = body["uploads"][0]
        requests.put(up["presignedUrl"], data=pdfs[0].read_bytes(), headers=up["headers"], timeout=30).raise_for_status()
        compose("stop", "minio")
        resp = requests.post(f"{API}/documents/{up['documentId']}/complete", headers=headers, timeout=60)
        checks.add("complete with MinIO down -> 503 STORAGE_UNAVAILABLE envelope", envelope_ok(resp, 503, "STORAGE_UNAVAILABLE"),
                   f"HTTP {resp.status_code} {resp.text[:120]}")
        compose("start", "minio")
        wait_http("http://localhost:9000/minio/health/live", 60)
        resp = requests.post(f"{API}/documents/{up['documentId']}/complete", headers=headers, timeout=60)
        checks.add("complete after MinIO is back -> 200", resp.status_code == 200, f"HTTP {resp.status_code}")

        print("\n== 2. Redis down during /ask")
        smoke_ingest.wait(API, key, body["batchId"], 120)
        compose("stop", "redis")
        resp = requests.post(f"{API}/ask", json={"question": "What is the leave policy?", "stream": False},
                             headers=headers, timeout=60)
        checks.add("/ask with Redis down -> 503 INDEX_UNAVAILABLE envelope", envelope_ok(resp, 503, "INDEX_UNAVAILABLE"),
                   f"HTTP {resp.status_code} {resp.text[:120]}")
        compose("start", "redis")
        ok = False
        for _ in range(30):
            time.sleep(2)
            try:
                resp = requests.post(f"{API}/ask", json={"question": "What is the leave policy?", "stream": False},
                                     headers=headers, timeout=60)
                if resp.status_code == 200:
                    ok = True
                    break
            except requests.RequestException:
                pass
        checks.add("/ask answers again after Redis restarts (no API restart)", ok, f"HTTP {resp.status_code}")

        print("\n== 3. MySQL restarted mid-ingest")
        body = new_batch(key, pdfs)
        for up, f in zip(body["uploads"], pdfs):
            requests.put(up["presignedUrl"], data=f.read_bytes(), headers=up["headers"], timeout=30).raise_for_status()
            requests.post(f"{API}/documents/{up['documentId']}/complete", headers=headers, timeout=30).raise_for_status()
        compose("restart", "mysql")
        wait_http(f"{API}/health", 120)
        end = time.monotonic() + 600
        statuses: list[str] = []
        while time.monotonic() < end:
            try:
                view = requests.get(f"{API}/batches/{body['batchId']}", headers=headers, timeout=30).json()
                statuses = [d["status"] for d in view["documents"]]
                if all(s in ("INDEXED", "FAILED", "CANCELLED") for s in statuses):
                    break
            except (requests.RequestException, ValueError, KeyError):
                pass
            time.sleep(3)
        checks.add("every document terminal after the MySQL restart (none stuck)",
                   statuses and all(s in ("INDEXED", "FAILED") for s in statuses), str(statuses))
        with engine.connect() as conn:
            mysql_chunks = conn.execute(text(
                "SELECT COUNT(*) FROM chunks c JOIN documents d ON d.id = c.document_id "
                "WHERE c.tenant_id = :t AND c.version = d.active_version"), {"t": tenant_id}).scalar()
        redis_chunks = count_tenant(make_redis(settings.redis_url), index_config(settings), tenant_id)
        checks.add("chunk count MySQL == Redis after the drills", mysql_chunks == redis_chunks,
                   f"mysql={mysql_chunks} redis={redis_chunks}")
    finally:
        compose("start", "minio", "redis", "mysql")
        wait_http(f"{API}/health", 120)
        out = subprocess.run(["docker", "compose", "exec", "-T", "api", "flask", "--app", "apps.api", "purge-tenant",
                              "--tenant", str(tenant_id), "--yes"], cwd=ROOT, capture_output=True, text=True)
        print(f"\ncleanup: {out.stdout.strip() or out.stderr.strip()[-200:]}")

    passed = sum(ok for _, ok, _ in checks.results)
    print(f"\n{'PASS' if checks.ok else 'FAIL'}: {passed}/{len(checks.results)} checks")
    return 0 if checks.ok else 1


if __name__ == "__main__":
    sys.exit(main())
