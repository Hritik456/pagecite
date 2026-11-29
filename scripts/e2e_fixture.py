"""Tenant fixture for the Playwright suite (P5C), on the running FAKE stack. No OpenAI calls.

    uv run python scripts/e2e_fixture.py setup      # seed e2e-<time>, upload samples + an HTML-named copy, wait INDEXED
    uv run python scripts/e2e_fixture.py teardown   # purge that tenant, delete the state file

The key is written only to apps/web/e2e/.state.json (gitignored), never printed. Refuses to run unless
/health reports providers=fake.
"""

import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / "apps" / "web" / "e2e" / ".state.json"
API = "http://localhost:8000/api"
sys.path.insert(0, str(ROOT / "scripts"))
import smoke_ingest  # noqa: E402

XSS_NAME = '<img src=x onerror="window.__pwned=9">.pdf'


def setup() -> int:
    if requests.get(f"{API}/health", timeout=5).json().get("providers") != "fake":
        print("refusing: the stack is not running with PROVIDERS=fake")
        return 2
    name = f"e2e-{time.strftime('%H%M%S')}"
    key = smoke_ingest.seed_tenant(name, max_batch_files=20)
    manifest = json.loads((ROOT / "samples" / "manifest.json").read_text())
    files = [(m["file"], (ROOT / "samples" / m["file"]).read_bytes()) for m in manifest if not m["scanned"]]
    files.append((XSS_NAME, files[0][1]))  # an HTML filename: its citation title must render as text
    spec = [{"name": n, "size": len(d), "sha256": hashlib.sha256(d).hexdigest(), "mime": "application/pdf"} for n, d in files]
    headers = {"X-Tenant-Key": key}
    body = requests.post(f"{API}/batches", json={"files": spec}, headers=headers, timeout=30)
    body.raise_for_status()
    body = body.json()
    for up, (_, data) in zip(body["uploads"], files):
        requests.put(up["presignedUrl"], data=data, headers=up["headers"], timeout=60).raise_for_status()
        requests.post(f"{API}/documents/{up['documentId']}/complete", headers=headers, timeout=30).raise_for_status()
    view = smoke_ingest.wait(API, key, body["batchId"], 300)
    statuses = {d["status"] for d in view["documents"]}
    tenant_id = subprocess.run(
        ["docker", "compose", "exec", "-T", "mysql", "sh", "-c",
         f"mysql -N -upagecite -p\"$MYSQL_PASSWORD\" pagecite -e \"SELECT id FROM tenants WHERE name='{name}'\""],
        cwd=ROOT, capture_output=True, text=True).stdout.strip()
    STATE.write_text(json.dumps({"key": key, "tenantId": int(tenant_id), "xssName": XSS_NAME}), encoding="utf-8")
    print(f"tenant {name} (id {tenant_id}) ready: {statuses}")
    return 0 if statuses == {"INDEXED"} else 1


def teardown() -> int:
    if not STATE.exists():
        return 0
    tenant_id = json.loads(STATE.read_text(encoding="utf-8"))["tenantId"]
    out = subprocess.run(["docker", "compose", "exec", "-T", "api", "flask", "--app", "apps.api", "purge-tenant",
                          "--tenant", str(tenant_id), "--yes"], cwd=ROOT, capture_output=True, text=True)
    print(out.stdout.strip() or out.stderr.strip()[-300:])
    STATE.unlink()
    return out.returncode


if __name__ == "__main__":
    sys.exit({"setup": setup, "teardown": teardown}[sys.argv[1]]())
