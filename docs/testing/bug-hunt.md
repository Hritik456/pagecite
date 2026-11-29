# Bug hunt and hardening (P5C, 2026-11-29)

Branch `p5c-hardening` (from `p5b-deploy`).
- Fakes everywhere: `PROVIDERS=fake`, through `docker-compose.fake.yml`. It is refused with `APP_ENV=production`, `/health` reports it, and the UI shows a FAKE PROVIDERS banner.
- **eval-rbi baseline:** 60/60 INDEXED, MySQL = Redis = 1186. Destructive drills run only in scratch containers.
- Every bug got a failing test first, then the fix.

## Bugs found

| ID | Area | Test type | Severity | How found | Fix | Test |
|---|---|---|---|---|---|---|
| B1 | API | input abuse | medium | No `MAX_CONTENT_LENGTH`: the API buffered a 2 MB JSON body if reached without Caddy (Caddy caps at 1 MB). It relied on the proxy for a memory bound. | `MAX_CONTENT_LENGTH = 1 MiB` in the app factory; 413 `REQUEST_ENTITY_TOO_LARGE` envelope | `tests/db/test_input_abuse.py::test_body_over_1_mib_is_413_even_without_the_proxy` |
| B2 | API / UI | input abuse | low (spoofing) | Citation titles kept bidi controls (U+202E RLO, U+2066–2069, U+200E/F) and control characters from upload filenames, so a title could *display* as something else on the public demo. | `title_from_filename` drops Unicode Cc/Cf characters | `tests/db/test_input_abuse.py::test_titles_strip_bidi_and_control_characters` |
| B3 | tests (source) | static (ruff PLE2502) | low | My new abuse/fuzz tests contained *literal* invisible bidi and NUL characters ("Trojan Source" style): the code reads differently from what runs. | rewritten as `\uXXXX` escapes; the CI `lint` job now fails on any such character | `ruff check` (PLE2502) in CI |
| B4 | worker (all stages) | failure injection (`scripts/failure_drill.py`) | **high** | MySQL restarted mid-ingest: the DB error was raised *outside* the handler's retry classification (in `begin_stage`, or while recording the failure on a dead connection), escaped the task raw, and Celery **acked the failed task** (acks_late acks failures by default). The message was lost; documents stayed `UPLOADED` / stage `RUNNING` forever, with no retry and no DLQ. | `run_stage` turns a transient infrastructure error raised anywhere outside the handler into `task.retry(countdown)`; backstop `task_acks_on_failure_or_timeout=False` (redelivery; the attempt limit still ends a poison document in the DLQ) | `tests/db/test_failures.py::test_db_down_at_begin_stage_is_retried_not_lost`, `…while_recording_a_failure…`, `…retries_exhausted_is_not_acked_away` |
| B5 | relay / broker | failure injection (the host suspended mid-drill) | medium | When the broker lost a message the relay had already marked published (dev Redis has no AOF; prod's AOF `everysec` narrows the window to about 1 s), nothing re-sent it: the document stayed in flight forever. | **Fixed:** `flask reconcile-stuck` (cron every 10 min in prod) requeues the current stage of an in-flight document unchanged for `STUCK_AFTER_MIN` (60, above the visibility timeout + max backoff). It writes a `stage.requeue` outbox event (same document and version, so the same idempotency keys), computes every cutoff in MySQL, requeues at most once per window, and holds a named lock. Proven live: a deleted broker message → stuck → reconcile → INDEXED (`scripts/lost_message_drill.py`, 5/5) | `tests/db/test_reconcile.py` (10), `tests/integration/test_reconcile.py::test_lost_broker_message_is_reconciled_to_indexed_without_duplicates` |
| B6 | web UI | browser E2E (Playwright, 375 px viewport) | low | A long unbroken word in an answer overflowed a phone screen by 486 px (the answer box had no word breaking). | `break-words min-w-0` on the answer box | `apps/web/e2e/app.spec.ts` "@smoke a very long answer on a phone has no horizontal overflow" |
| P5B-1 | tests / Redis | failure (found in P5B) | high | `FLUSHDB` on any Redis DB drops **every** search index (Redis 8). A fixture flushing DB 15 wiped the chunk index in DB 0. | delete by key pattern; a guard test forbids flushes | `tests/unit/test_no_flushdb.py` |
| P5B-2 | API (spend cap) | integration (P5B) | medium | The settle step crashed the end of an SSE stream when a call's model had no price. | an unpriced call keeps the reservation | `tests/integration/test_limits.py::test_an_unpriced_call_keeps_the_reservation_and_never_breaks_the_stream` |
| P5B-3 | CI / deploy | CI (P5B) | high | `setup-uv@v10` and `configure-aws-credentials@v6` don't exist as moving tags, so CI broke and the first deploy would have failed. | pinned exact tags, all 7 refs verified | CI |
| P5B-4 | deploy | local prod run (P5B) | medium | The relay used 137 of its 160 MiB at idle. | 224M (rebalanced from measured headroom) | `tests/unit/test_prod_compose.py` |

## Checked, no bug (coverage)

| Area | Check | Result |
|---|---|---|
| Python static | `ruff check --select F,B,S,BLE,ASYNC,PLE` on apps, eval, load, scripts, tests (35 findings) | **0 real bugs.** B023 in `parsing.py` is a closure called within the same iteration. B905 `zip` pairs lists whose lengths are checked first (the embed task fails `EMBEDDING_SHAPE` on a count mismatch). S311 is used only for fakes/samples. S603/S607/S608 are local scripts calling docker/git or building SQL from constants. Triage is in `pyproject.toml`; 3 test-only fixes. Now a CI `lint` job. |
| Python types | `mypy apps` (non-strict): 52 errors | **0 reachable bugs.** SQLAlchemy `Result.rowcount` typing, pydantic-settings constructor typing, `Document | None` after a locked re-read. `replay` could only see `None` if the document were deleted mid-request, and no endpoint deletes. Not added to CI (noise). |
| Web types | `tsc --noEmit` | clean |
| Dependencies | `pip-audit` on the locked runtime set, `npm audit --omit=dev` | 0 known vulnerabilities |
| Secrets | `gitleaks detect` over all 12 commits on every branch, with a custom `pca?_` key rule (`.gitleaks.toml`); `git log` for `.env*` | no leaks; only `.env.example` was ever committed |
| Authorization | matrix from `url_map`: 10 routes × {no key, bad key, A full, A ask, B full on A's ids} | all as expected. 401/403/404 exact (another tenant's id is 404, not 403), every failure is the envelope, and an unclassified route fails (`tests/db/test_authz_matrix.py`) |
| JSON abuse | malformed, array, null, string, wrong field types, form content type, on `/batches` and `/ask` | 400/415/422 envelopes, never 500 |
| Sizes and checksums | size −1, 0, 2^63; sha256 of 63 characters, non-hex, trailing newline | 422 / 413 |
| Filenames | `../`, `..\`, NUL, `CON`, RTL/bidi marks, 60 emoji, 250 characters, HTML, a leading dot | the object key always stays under `tenant/{id}/batch/…`, and the safe name is ASCII `[A-Za-z0-9._-]` |
| Search query injection | hypothesis fuzz of `text_query()` (1,000 cases, including metacharacter soup) + 10 hostile questions × 3 strategies on the real index, as the owner and as another tenant | only `[a-z0-9]` terms, quoted phrases and `|` reach Redis; no errors, no cross-tenant hit |
| Rate-limit spoofing | a spoofed first hop, repeated `X-Forwarded-For` headers, junk values | only the last hop (Caddy's) counts |

| Races | 20 parallel `complete` on one document; replay racing cancel (6 rounds); two relays in threads over 30 events; 30 concurrent asks against a $0.05 cap with a live sampler | exactly 1 outbox row; one consistent state (v1 stays active, outbox and version agree), no 500; each event enqueued once; peak spend never above the cap (`tests/db/test_races.py`, `tests/db/test_pipeline.py::test_two_relays_in_parallel…`, `tests/integration/test_limits.py::test_thirty_concurrent…`) |
| Failure injection (fake stack) | MinIO stopped during `complete`; Redis stopped during `/ask`; MySQL restarted mid-ingest (`scripts/failure_drill.py`) | 503 `STORAGE_UNAVAILABLE` / `INDEX_UNAVAILABLE` envelopes, no traceback, recovery without an API restart; after the B4 fix, every document INDEXED and MySQL = Redis (6/6). **Caveat:** in that passing run the restart didn't land on a running task (0 infra retries logged), so the fix's evidence is the 3 deterministic DB tests; the first run showed the bug live. |
| Migrations | V1→V5 on an empty DB + `flyway validate`; V4→V5 on a restored copy of the dev data (scratch container) | V5 applied, 4,000 chunk rows intact |
| Backup / restore | mysqldump → restore into a scratch MySQL → `reindex --all` into a scratch Redis (`scripts/restore_drill.sh`) | chunk counts per tenant equal across the dev DB, the restored DB and the rebuilt Redis (eval-rbi: 1186); the dev DB and dev Redis untouched |

| Browser E2E | Playwright (Chromium) through Caddy with the CSP on, 12 tests (`apps/web/e2e/app.spec.ts`): FAKE PROVIDERS banner + CSP header; upload → INDEXED in the UI; a streamed cited answer whose chip opens the presigned URL of the right tenant at `#page=N`; demo mode (Ask only, no key field, no upload/replay); the 429 rate-limit, 429 demo-limit, 403 and 422 messages; a long answer on a phone | all pass; **every test fails on any console error, CSP violation, page error or dialog**: none occurred |
| XSS | a hostile answer (`<script>`, `<img onerror>`, `[x](javascript:…)`) from the fake LLM through the real backend, plus a document with an HTML filename as citation title; and a mocked SSE with an HTML title | rendered as text: no dialog, no injected `img`/`script`/`javascript:` link, `window.__pwned` never set. The render path uses React text nodes only (no `dangerouslySetInnerHTML`, no markdown, `window.open` only to the server's presigned URL with `opener = null`) |
| Security headers | Caddy: CSP (`default-src 'self'`, `script-src`/`style-src 'self'`, `connect-src 'self' {$S3_ORIGIN}`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri`, `form-action`), Permissions-Policy, nosniff, Referrer-Policy, X-Frame-Options, HSTS | added the CSP and Permissions-Policy (they were missing); the S3 origin comes from `S3_ORIGIN` (prod: the bucket's regional host); no CSP violations in the E2E run |
| Accessibility | axe-core on the console | 0 violations |
| Stress (prod memory limits, fake) | k6: 50 concurrent SSE `/ask` for 60 s + a spike 0→100 (docs/results.md) | 3,995 requests, 0 failed, p95 2.93 s; API peak 199/288 MiB; 0 OOM kills, 0 restarts, no pool exhaustion or worker timeout |

## Remaining (not done in this pass)
- **500-PDF ingest stress** under the prod limits (the P5A load test covers 200 documents; the breaking point is not measured).
- **eslint** for the web app (see above).
- `scripts/chaos_embed.py` re-run with `PROVIDERS=fake` (the P3 redelivery path is covered by the drill + P3's own runs).
