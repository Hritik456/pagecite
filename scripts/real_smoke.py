"""The ONE real-provider smoke (P5C): 1 query embedding + 1 answer on the eval-rbi tenant, with the real key.

    uv run python scripts/real_smoke.py

In-process (the /ask path: retrieve() then answer_events()), hybrid retrieval without rerank or decomposition,
so exactly two OpenAI calls. Prints only the outcome, token counts and cost: never the key, the question's
answer or any document text. Cost is about $0.003.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from apps.api.config import Settings  # noqa: E402
from apps.api.retrieval.pipeline import RetrievalConfig, answer_events, retrieve  # noqa: E402
from apps.api.retrieval.pricing import cost_of_calls  # noqa: E402
from apps.api.retrieval.usage import UsageLog  # noqa: E402
from eval.run import build_deps, eval_tenant  # noqa: E402


def main() -> int:
    settings = Settings()
    if settings.providers != "openai":
        print("refusing: PROVIDERS is not openai")
        return 2
    tenant_id, _ = eval_tenant(settings)  # pre-flight: 60 INDEXED, MySQL = Redis
    deps = build_deps(settings)
    usage = UsageLog("real-smoke", tenant_id)
    question = "What is the revised Bank Rate after the October 2026 policy?"
    retrieved = retrieve(deps, tenant_id, question, RetrievalConfig(strategy="hybrid", decompose=False), usage)
    outcome = {"blocks": len(retrieved.blocks), "abstained": None, "cited": 0, "error": None}
    for name, data in answer_events(deps, question, retrieved.blocks, usage):
        if name == "citations":
            outcome["abstained"], outcome["cited"] = data["abstained"], len(data["citations"])
        elif name == "error":
            outcome["error"] = data["code"]
    for c in usage.calls:
        print(f"call={c.call} model={c.model} prompt_tokens={c.usage.prompt_tokens} "
              f"completion_tokens={c.usage.completion_tokens} ms={c.ms:.0f}")
    cost = cost_of_calls(usage.calls)
    print(f"outcome blocks={outcome['blocks']} abstained={outcome['abstained']} cited={outcome['cited']} "
          f"error={outcome['error']} calls={len(usage.calls)} cost_usd={cost:.5f}")
    ok = outcome["error"] is None and outcome["abstained"] is False and outcome["cited"] > 0 and len(usage.calls) == 2
    print("PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
