"""Screenshot fixture for the web UI (P5D), on the running FAKE stack. No OpenAI calls.

    uv run python scripts/shots_fixture.py setup      # shots-<time> with 12 titled RBI PDFs + an ask-only key,
                                                      # and an empty shots-<time>-console tenant for console shots
    uv run python scripts/shots_fixture.py teardown   # purge exactly those tenants, delete the state file

Refuses unless /health reports providers=fake. The keys are written only to apps/web/e2e/.shots.json
(gitignored), never printed. Teardown deletes only the tenants whose id AND name match the state file,
whose name starts with "shots-", and never a protected tenant (eval-rbi, demo).
"""

import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / "apps" / "web" / "e2e" / ".shots.json"
PDF_DIR = ROOT / "corpus" / "rbi-pdfs"
API = "http://localhost:8000/api"
PROTECTED = {"eval-rbi", "demo"}
PREFIX = "shots-"
sys.path.insert(0, str(ROOT / "scripts"))
import smoke_ingest  # noqa: E402
from corpus_titles import load_titles  # noqa: E402


def sample_files() -> list[str]:
    """The documents behind the demo's example questions first, then others, 12 in all."""
    golden = [json.loads(line) for line in (ROOT / "eval" / "golden.jsonl").read_text(encoding="utf-8").splitlines()]
    wanted = {"s02", "s05", "s03", "s01", "s04", "s06", "i01", "b01"}
    files: list[str] = []
    for row in golden:
        if row["id"] in wanted:
            for exp in row["expected"]:
                if exp["document"] not in files:
                    files.append(exp["document"])
    corpus = json.loads((ROOT / "eval" / "corpus.json").read_text(encoding="utf-8"))["files"]
    for entry in corpus:
        if len(files) >= 12:
            break
        if entry["file"] not in files and entry["pages"] <= 6:
            files.append(entry["file"])
    missing = [f for f in files if not (PDF_DIR / f).is_file()]
    if missing:
        raise SystemExit(f"missing in {PDF_DIR}: {missing[:3]} (run corpus/download-rbi-pdfs.ps1)")
    return files


def upload_titled(key: str, files: list[str]) -> int:
    """Like smoke_ingest.upload, but each file is named by its reviewed title (corpus/titles.json), as in prod."""
    titles = load_titles(files)
    data = {f: (PDF_DIR / f).read_bytes() for f in files}
    headers = {"X-Tenant-Key": key}
    spec = [
        {"name": f"{titles[f]}.pdf", "size": len(data[f]), "sha256": hashlib.sha256(data[f]).hexdigest(),
         "mime": "application/pdf"}
        for f in files
    ]
    resp = requests.post(f"{API}/batches", json={"files": spec}, headers=headers, timeout=30)
    resp.raise_for_status()
    body = resp.json()
    for up, f in zip(body["uploads"], files):
        requests.put(up["presignedUrl"], data=data[f], headers=up["headers"], timeout=60).raise_for_status()
        requests.post(f"{API}/documents/{up['documentId']}/complete", headers=headers, timeout=30).raise_for_status()
    print(f"uploaded {len(files)} titled files -> batch {body['batchId']}")
    return body["batchId"]


def mysql(sql: str) -> str:
    return subprocess.run(
        ["docker", "compose", "exec", "-T", "mysql", "sh", "-c", f"mysql -N -upagecite -p\"$MYSQL_PASSWORD\" pagecite -e \"{sql}\""],
        cwd=ROOT, capture_output=True, text=True, check=True,
    ).stdout.strip()


def flask(*args: str) -> str:
    return subprocess.run(
        ["docker", "compose", "exec", "-T", "api", "flask", "--app", "apps.api", *args],
        cwd=ROOT, capture_output=True, text=True, check=True,
    ).stdout


def setup() -> int:
    if requests.get(f"{API}/health", timeout=5).json().get("providers") != "fake":
        print("refusing: the stack is not running with PROVIDERS=fake")
        return 2
    if STATE.exists():
        print(f"refusing: {STATE.name} exists; run teardown first")
        return 2
    files = sample_files()
    name = f"{PREFIX}{time.strftime('%Y%m%d-%H%M%S')}"
    key = smoke_ingest.seed_tenant(name, max_batch_files=20)
    tenant_id = int(mysql(f"SELECT id FROM tenants WHERE name='{name}'"))
    # The console screenshots upload files: into their own empty tenant, so the demo tenant's
    # retrieval only ever sees the sample circulars.
    console_name = f"{name}-console"
    console_key = smoke_ingest.seed_tenant(console_name, max_batch_files=20)
    console_id = int(mysql(f"SELECT id FROM tenants WHERE name='{console_name}'"))
    batch_id = upload_titled(key, files)
    view = smoke_ingest.wait(API, key, batch_id, 600)
    ask_key = next(
        line.split("=", 1)[1].strip() for line in flask("create-ask-key", "--tenant", str(tenant_id)).splitlines()
        if line.startswith("ask_key=")
    )
    STATE.write_text(
        json.dumps({
            "tenants": [{"id": tenant_id, "name": name}, {"id": console_id, "name": console_name}],
            "askKey": ask_key, "consoleKey": console_key, "batchId": batch_id,
        }),
        encoding="utf-8",
    )
    statuses = {d["status"] for d in view["documents"]}
    print(f"tenant {name} (id {tenant_id}) ready: {statuses}; console tenant {console_name} (id {console_id})")
    return 0 if statuses == {"INDEXED"} else 1


def purge(tenant_id: int, name: str) -> int:
    """Purge one tenant, only if its id AND name match a shots- tenant in MySQL. Never a protected one."""
    actual = mysql(f"SELECT name FROM tenants WHERE id={tenant_id}")
    print(f"purge target: tenant id={tenant_id} name={name!r} (in MySQL: {actual!r})")
    if not name.startswith(PREFIX) or name in PROTECTED or actual != name:
        print("refusing: the id and name do not both match a shots- tenant")
        return 2
    out = subprocess.run(
        ["docker", "compose", "exec", "-T", "api", "flask", "--app", "apps.api", "purge-tenant",
         "--tenant", str(tenant_id), "--yes"],
        cwd=ROOT, capture_output=True, text=True,
    )
    print(out.stdout.strip() or out.stderr.strip()[-300:])
    if out.returncode == 0:
        flask("revoke-ask-keys", "--tenant", str(tenant_id))
    return out.returncode


def teardown() -> int:
    if not STATE.exists():
        return 0
    state = json.loads(STATE.read_text(encoding="utf-8"))
    tenants = state.get("tenants") or [{"id": state["tenantId"], "name": state["name"]}]  # older state files
    codes = [purge(int(t["id"]), str(t["name"])) for t in tenants]
    if not any(codes):
        STATE.unlink()
    return max(codes)


if __name__ == "__main__":
    sys.exit({"setup": setup, "teardown": teardown}[sys.argv[1]]())
