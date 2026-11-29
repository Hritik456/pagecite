"""PROVIDERS=fake (P5C): dev-only fakes, refused in production; the fake LLM answers from its blocks."""

import pytest

from apps.api.config import Settings
from apps.api.retrieval.fake import XSS_ANSWER, XSS_MARKER, FakeStreamingLLM
from apps.api.retrieval.llm import Usage
from apps.api.retrieval.prompt import ABSTAIN, Block, answer_messages, extract_citations
from apps.api.retrieval.rerank import Candidate, user_prompt


def base(**kw):
    return Settings(database_url="x", s3_bucket="b", **kw)


def test_fake_providers_are_refused_in_production():
    with pytest.raises(ValueError, match="PROVIDERS=fake is not allowed with APP_ENV=production"):
        base(app_env="production", providers="fake")
    assert base(app_env="production").providers == "openai"
    assert base(providers="fake").providers == "fake"


def test_unknown_provider_is_refused():
    with pytest.raises(ValueError, match="PROVIDERS must be"):
        base(providers="anthropic")


def _stream(llm, question, blocks):
    system, user = answer_messages(question, blocks)
    out = list(llm.stream("gpt-5.4-mini", system, user, 900))
    assert isinstance(out[-1], Usage) and out[-1].prompt_tokens > 0
    return "".join(x for x in out if isinstance(x, str))


def test_answer_is_built_from_the_blocks_and_cites_them():
    blocks = [Block(1, 10, 1, "a", 2, 2, "The repo rate is 5.50 per cent. More text."),
              Block(2, 11, 1, "b", 3, 3, "The Bank Rate is 5.75 per cent today.")]
    answer = _stream(FakeStreamingLLM(), "rates?", blocks)
    assert "5.50 per cent" in answer and "5.75 per cent" in answer
    assert extract_citations(answer, 2) == ([1, 2], [])


def test_no_blocks_abstains_and_xss_marker_gives_the_hostile_answer():
    assert _stream(FakeStreamingLLM(), "anything", []) == ABSTAIN
    blocks = [Block(1, 10, 1, "a", 1, 1, "Some text here, long enough.")]
    assert _stream(FakeStreamingLLM(), f"what {XSS_MARKER}", blocks) == XSS_ANSWER


def test_rerank_keeps_the_given_order_and_decompose_returns_the_question():
    cands = [Candidate(i, 1, "t", 1, 1, f"text {i}", 0.0) for i in range(3)]
    obj, _ = FakeStreamingLLM().json("m", "s", user_prompt("q", cands, 50), "rerank", {}, 100)
    assert obj == {"ids": ["c1", "c2", "c3"]}
    obj, _ = FakeStreamingLLM().json("m", "s", "a long question", "decomposition", {}, 100)
    assert obj == {"sub_queries": ["a long question"]}
