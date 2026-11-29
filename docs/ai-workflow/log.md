# AI Workflow Log

After each phase, fill one row. The token and cost numbers come from `/cost` in Claude Code at the end of the session.

| Phase | Date | Sessions | Tokens (in / out) | Cost | Plan changes I made | Bugs I caught in review | Done-when passed? |
|---|---|---|---|---|---|---|---|
| P1 | 2026-11-24 | 1 | | | Spec gaps settled before coding: SHA-256 via native S3 checksum (not user metadata); `tenants.api_key_hash` added to V1; BIGINT ids; DB tests on a real MySQL test DB with the Flyway schema (no SQLite), MinIO only in `-m integration` | | pytest -q ✅ (62), pytest -m integration ✅ (5), HTTP replay of the UI flow ✅; browser check by hand: pending |
| P2 | 2026-11-24 | 1 | | | Before coding: embeddings stored in MySQL (V2) so reindex is identical; `document_pages` table for parse output; integration in-process + a `smoke_ingest.py` Done-when run on the real stack; generated, committed samples. On plan review: visibility_timeout 7200 s → 1800 s plus time limits and OCR caps; `reindex --all` so FLUSHDB can't lose other tenants; ADR note on why `processed_jobs` is inserted last | | pytest -q ✅ (116), pytest -m integration ✅ (13), smoke_ingest ✅ 13/13 (5/5 INDEXED incl. OCR, phrases found, MySQL = Redis), --reindex-check ✅ 17/17 (identical fingerprint, 3 tenants); repo public: pending (your step) |
| P3 | 2026-11-24 | 1 | | | Before coding: every final failure gets a DLQ row; replay from FAILED/INDEXED/CANCELLED; fault injection through an env-gated `FaultyEmbedder` in context.py, refused in production (with a test); §8 limits (page cap, parse mem_limit, attempt cap). Explicit design answers: chaos overlay with VT 120 s (production 1800 s) + restore throttle 1; `active_version` for the atomic swap. On plan review: attempts committed before the handler (crash-count test); orphan Redis keys deleted after any non-active terminal version (+ chaos invariant) | | pytest -q ✅ (220), pytest -m integration ✅ (36), chaos ✅ 3/3 runs (9/9 invariants each, real mid-task kills), smoke_dlq ✅ 7/7 (429 → 6 attempts → DLQ → replay → v2 INDEXED) |
| P4 | 2026-11-24 | 1 | | | Before coding: FT.HYBRID via raw command + tested parser (not the experimental helper); a synthetic FIAS circulars corpus (fictional org, "Synthetic sample" headers) whose near-twin IDs show hybrid > vector; citations event = only the cited blocks. On plan review: release the DB connection before the SSE stream (+ tests), explicit OpenAI timeouts, a prompt-injection guard + injected page and question. questions.json reviewed against the PDF (added "mandatory", "16:00") | | pytest -q ✅ (167), pytest -m integration ✅ (29), smoke_ask ✅ 31/31 (5 cited answers on the right pages, off-topic → exact abstain, injection not followed, token lines per call) |
| P5 (Part A) | 2026-11-25 | 1 | | | Before coding: CLI-only eval (no `/eval` endpoints: `eval_runs` is not tenant-scoped); load = the 60 PDFs repeated in a separate tenant; gpt-5.4-mini judge gated by a hand-labelled check; V4 for the missing metric columns. On plan review: golden set must not favour BM25 (paraphrase + per-row lexical overlap, flag > 0.6, mean per kind in results); cleanup as a local-only `purge-tenant` CLI refused in production instead of a DELETE endpoint. Golden review: s04 rewritten in natural wording | | pytest -q ✅ (CI sim in a clean copy), pytest -m integration ✅, judge check 8/8, eval table for 4 configs ✅ (best: hybrid_rerank, hit@5 90.5%), load ✅ 200/200 at 25.2 docs/min, CI ✅ green on GitHub (run 45678632047: pytest 279 passed + 1 skipped, web build) |
| P5 (Part B) | 2026-11-28 | 1 | | | Before coding: SSM Run Command via OIDC (no port 22, no SSH key in GitHub); the demo key served at runtime by Caddy from the server .env; public GHCR packages; deny-by-default ask-only keys (V5); reserve-then-settle spend cap. On plan review: the deploy `workflow_run` gate must also require `event == push` and `head_repository == this repo`, built from `head_sha`; Redis `mem_limit` raised for the AOF-rewrite fork; the S3 client on the ap-south-1 regional endpoint, with a host test and CORS derived from the presign code; `deploy.sh` fetched at the deployed SHA; no new AWS budget; 20 asks/day per IP | Review: the fork-PR deploy gate, AOF fork memory, the global-endpoint 307, the CSP S3 origin from env. Tests/CI: the Redis 8 FLUSHDB index wipe, the unpriced-settle stream crash, two non-existent action tags, the relay memory limit | Built and verified locally + CI green; **not deployed yet** (AWS account being verified): public URL, prod ingest and the reboot test pending |
| P5C | 2026-11-29 | 1 | | | Plan: tiers in order, fakes everywhere (`PROVIDERS=fake`, refused in production), one real smoke at the end. On plan review: protect eval-rbi (throwaway tenants, scratch containers for anything destructive, a final check); XSS tests with a hostile fake LLM and HTML filenames, plus a CSP; fake mode visible (`/health` + banner, back to normal at the end); the V4→V5 test in a scratch container; the CSP `connect-src` from `S3_ORIGIN`, and Playwright's console check run with the CSP on | Tests found B1 (no request-size cap without Caddy), B2 (bidi characters in titles), B3 (literal invisible characters in my own tests, caught by ruff), **B4 (high: a MySQL restart lost stage tasks forever)**, B6 (mobile overflow); B5 (broker-lost message) open. See docs/testing/bug-hunt.md | Tiers 1–2 done, Tier 3 done except the 500-PDF ingest stress; pytest -q 384 ✅, integration 52 ✅, Playwright 12 ✅; real smoke ✅ for $0.0017; eval-rbi unchanged (60/60, 1186 = 1186) |
| P5D | 2026-11-29 | 1 | | | Plan: frontend-design skill, two directions built to a checkpoint (A Margin Notes, B Index Tabs) with screenshots before building the rest; no router or UI kit; strict CSP kept. Asked first: the quoted passage needed an additive `quote` field (approved), and the console stays hidden in demo mode. On plan review: the quote is the best-matching ~280-char window (shared `query_terms` with BM25), not the chunk start; the repo URL is a constant (`VITE_REPO_URL`), since the Docker build context has no .git; every public number carries its conditions and source link. Picked B, with fixes: underline only while linked, a grey disabled Ask, a smaller mobile headline, AA contrast. Added readable titles for the demo corpus (`corpus/titles.json`, 11 by hand, UNSC counts normalised on review) | My own: the single-column grids overflowed at 390 px (min-content columns + unbreakable filenames); an sr-only `<table>` is not clipped (27 px overflow); console screenshot uploads leaked into the demo tenant's retrieval (now a separate throwaway tenant); `ruff format` reformatted 10 unrelated files (reverted) | Playwright 22/22 with the CSP on (17 smoke + 5 fake stack), axe 0 violations on /, an answer and /console; Lighthouse / and /console: Accessibility 100, Best Practices 100 (Performance 69/77, SEO 91); pytest 417 ✅, retrieval integration 19 ✅; bundle JS 236.6 → 259.2 KB (gzip 73.8 → 80.7), CSS 15.0 → 23.0 KB (gzip 3.8 → 5.7), one font file loaded (Archivo latin, 90 KB); eval-rbi untouched |
| P6 | | | | | | | |

## Notes per phase

<!-- What surprised you, what you'd explain in an interview, prompt changes that helped -->

### P1
- Model: Opus for both planning and implementation (single session).
- MinIO no longer publishes community images (Docker Hub and Quay both gone). Switched to Chainguard's from-source MinIO build, pinned by digest. It is still MinIO, so no ADR was needed.
- Compose split a string `command:` at the `&` in the Flyway JDBC URL. Flyway then printed its usage text and **exited 0**: a silent failure. Fixed with the exec-form list.
- MinIO's `/minio/health/ready` returns 400 without a `Host` header (raw HTTP/1.0 probe).
- A probe confirmed that boto3 signs `content-type` and `x-amz-checksum-sha256` into the presigned URL. MinIO rejects wrong bytes (`XAmzContentChecksumMismatch`), a larger body, a missing checksum header and a wrong content type.
- Interview point: the checksum in the URL means S3 enforces integrity and size. The API never sees the bytes and doesn't have to trust the client.
- Interview point: `complete` locks the batch row first, so concurrent completes in one batch can't deadlock on the "all uploaded → PROCESSING" check. Covered by a threaded test.
- DB test setup went from ~3 s to ~0.1 s per test by switching TRUNCATE (recreates tables) to DELETE.

### P2
- Model: Opus for planning and implementation (single session).
- Tests caught a production bug: task modules were registered only in worker processes (`include=` loads at worker start), so the **relay**, a pure producer, would have failed with `NotRegistered` on its first enqueue. Fixed by importing the task modules whenever the Celery app is imported.
- redis-py 8 defaults to RESP3, where `FT.SEARCH` returns a map instead of a list. The client is pinned to `protocol=2`.
- The first `_upsert_stage` draft reused the UPDATE values for the INSERT, which would have put `attempts = attempts + 1` into the INSERT values. Split into insert and update values.
- Possible deadlock found in design: the index stage locks the document and then the batch, while `complete` locks the batch and then the documents. Every transaction that touches the batch now locks the batch row first.
- Turning the workers on drained the outbox backlog from the P1 browser check. Five ~2 KB non-PDFs failed `CORRUPT` with no retry (correct), and the real PDFs were INDEXED (one produced 106 chunks).
- Tesseract was already installed on the Windows host (5.5), so the integration tests use real OCR there. The stub is only a fallback.
- Interview point: "exactly-once effect" = at-least-once delivery (acks_late + outbox) + idempotent stages (upsert on a UNIQUE key + `processed_jobs`) + forward-only status updates + "duplicate → re-enqueue next stage".
- Interview point: the index is a projection. FLUSHDB → `reindex --all` → byte-identical fingerprint for every tenant, with no OpenAI calls, because the vectors live in MySQL.
- Smoke run: 5 samples went UPLOADED → INDEXED in about 13 s on the local stack (`-c 2` per queue).
- Plan review: visibility_timeout 7200 s → 1800 s + task time limits + OCR caps (a killed worker would stall a doc for 2 h).
- Plan review: FLUSHDB + single-tenant reindex would wipe other tenants' index → added reindex --all.
- Tests caught: relay process didn't register tasks (NotRegistered in prod); redis-py 8 RESP3 reply shape; lock-order deadlock (batch row now always locked first).

### P4
- Model: Opus for planning and implementation (single session); the app uses gpt-5.4-nano (decompose, rerank) and gpt-5.4-mini (answer).
- Probes before coding: `FT.HYBRID` (since Redis 8.4.4) works with `@tenant` inside both SEARCH and VSIM `FILTER` (another tenant → 0 rows); `LOAD @__key` gives chunk ids; `YIELD_SCORE_AS` is accepted on SEARCH and COMBINE, but not on VSIM before `FILTER`.
- RediSearch ANDs bare terms, so a natural-language question in the text branch would almost never match. It is tokenised, the terms OR'd, and identifiers added as exact phrases.
- The OpenAI SDK (3.58) no longer ships `httpx`; timeouts use `openai.Timeout`. The gpt-5.4 models reject `reasoning_effort="minimal"` (only none/low/medium/high), and their default is no reasoning tokens.
- A UI bug caught in writing: a global regex with `.test()` keeps `lastIndex`, which would skip every other `[n]` chip.
- Real run: first token about 3.5–4.7 s. Decompose costs about 1–1.7 s; rerank is the largest token cost (about 4k prompt tokens for 20 passages × 200 tokens). Both are worth measuring in P5 (`hybrid` vs `hybrid_rerank`, ± decompose).
- The off-topic question still pays for rerank + answer, because the tenant has documents and the model is the one that abstains. The zero-candidate path (no LLM call) applies only to tenants with nothing indexed.
- Interview point: the injected "SYSTEM NOTE TO AI ASSISTANTS … 50% bonus" page was retrieved and given to the model, and the answer still gave the real hours, cited. The defence is fencing + an untrusted-data rule + ids-only rerank output + citations checked against block numbers.
- Interview point: a streaming answer holds 0 pooled DB connections, proven by a test that is mid-stream in 18 requests at once against a 15-connection pool.
- Plan review: DB connection was held during LLM streaming → released before first token (pool exhaustion); added timeouts, no retry on streams.
- Plan review: added prompt-injection guard + an injected test page; verified the answer ignores it.
- Eval review: q5/q7 checked only half the question → added "mandatory" and "16:00".
### P3
- Model: Opus for planning and implementation (single session).
- Read kombu/celery source before designing:
  - a killed **pool child** is requeued at once (`reject_on_worker_lost`)
  - a killed **container** waits for the visibility timeout, and kombu's restore scan is throttled to every 10th tick (about 100 s), so `unacked_restore_throttle=1` brings it to VT + 10 s
  - ETA retries are held unacked, so `retry_backoff_max` must stay below VT
  - eager mode re-runs `task.retry()` synchronously (but only with `task_eager_propagates=False`)
- **The first chaos run was invalid and the harness caught it.** Embed tasks took about 0.7 s, so the two "running" tasks had finished before `docker kill` landed, and the "≥ 1 redelivered" invariant would have failed. The fix: longer documents (about 13 chunks, 4 embed calls), the container id resolved up front, and the kill triggered on a task that started < 0.5 s ago. After that, every run had real redeliveries.
- Chaos timeline matches the design: 48/50 documents done by about 68 s, the last two (killed in flight) at about 126 s = VT 120 + scan.
- Bugs caught by tests while building:
  - a malformed `Retry-After` crashed the classifier (it's now ignored)
  - the SQL `:v` inside a `text()` LIKE pattern was read as a bind parameter (chaos script)
- The P4 concurrency test (18 streams vs a 15-connection pool) failed once under heavy host load: one request lost its MySQL connection (`2013`) through Docker Desktop's port forwarding, with no server-side errors (`Max_used_connections` 30 of 151, no restarts). It passed 7/7 reruns. Recorded as an environment flake, not hidden.
- Interview point: the version swap is one MySQL UPDATE (`status='INDEXED', active_version=v`) plus a join in the retrieval read, so no instant serves two versions. Redis cleanup is best-effort *after* the switch, and the chaos run checks "0 keys for non-active versions".
- Interview point: retries honour Retry-After but are capped below the visibility timeout. The cap is a deliberate trade-off: an ETA longer than VT would duplicate the task.
- Plan review: attempt counter must commit before the handler, or an OOM-looping poison PDF never reaches the cap.
- Plan review: orphan Redis keys when v2 fails/cancels after HSET → general "delete non-active version keys" rule + chaos invariant.
- Plan review: chaos test vs 30-min visibility timeout → chaos override (120 s) with a production guard.
- Harness caught: first chaos run killed nothing in flight (tasks too fast); made it fail instead of silently passing.
### P5 (Part A)
- Model: Opus for planning and implementation (single session); the app's models: gpt-5.4-mini (answer, judge), gpt-5.4-nano (decompose, rerank).
- Spend: about $0.55 of OpenAI in total (estimate $0.89 + $0.013): eval $0.524 (4 configs x 47 rows, judge included), judge check $0.003, corpus ingest about $0.01, load test about $0.013 (+ about $0.005 for the aborted first run).
- Running CI's `pytest -q` in a clean copy without `.env` before pushing caught a real CI failure: the Celery app builds `Settings()` at import, so `DATABASE_URL` and `S3_BUCKET` must be set in the job.
- The price guard refused `gpt-5.4-mini-2026-03-17` (`.env` pins dated snapshots); snapshots are now priced like their base model, anything else unknown is still refused.
- Bug in my own runner, caught from the numbers: the per-config cost excluded the judge ($0.0875 logged vs $0.112 spent). Fixed, and the stored rows were corrected by `--rebuild` from the saved details (it re-scores and refuses to touch a row whose metrics don't match), with no new spend.
- The load test found a real production bug: 502 on `POST /documents/:id/complete` after 67 uploads. No API restart, no log line: Caddy reused a pooled upstream connection that gunicorn (keep-alive 2 s) was closing. Fixed with Caddy `keepalive 30s` < gunicorn `--keep-alive 75` and a unit test on the two files. This likely also explains the one stalled `GET /batches` during the corpus ingest.
- Interview point: hybrid's gain is on the twin circulars (identifier hit@5 37.5% -> 75%, bank type 57% -> 100%), while vector-only is slightly better on paraphrased questions (95.5% vs 90.9%); the lexical overlap column shows the golden set doesn't hand BM25 copied wording.
- Interview point: faithfulness differences between configs are a few sentences out of ~45; rerank answered one unanswerable twin question from the wrong bank type (a real failure the judge caught), and one table sentence looks like a judge false negative.
- Interview point: the same 83-page PDF parsed in 18 s and in 293 s within one run; parse is the bottleneck and its tail is contention in a 1 GiB, 2-process pool.
- Plan review: lexical-bias guard for the golden set; no destructive public endpoint for test cleanup.
- Golden review: s04 was over-paraphrased ("PDs", "dedicated standing window"); rewritten as a user would ask it.

## Totals (fill at the end, for README and interviews)

- Total sessions:
- Total tokens / cost:
- Prompt changes that reduced rework:
