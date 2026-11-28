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

## Remaining (not done in this pass)
- **eslint** for the web app (tsc covers types; new dependencies and config deferred).
