"""The quote on a citation (P5D): the window of the chunk that best matches the question, not its start."""

import re

from hypothesis import given
from hypothesis import strategies as st

from apps.api.retrieval.prompt import ELLIPSIS, QUOTE_CHARS, Block, _displayable, best_window
from apps.api.retrieval.query import query_terms, text_query

FILLER = (
    "The bank shall maintain records of every transaction in the manner specified by the board from time to "
    "time, and the compliance officer shall review them each quarter. "
)


def long_chunk(fact: str, where: str) -> str:
    pad = FILLER * 6  # ~1,000 chars on each side
    return {"middle": pad + fact + " " + pad, "end": pad + pad + fact, "start": fact + " " + pad + pad}[where]


RLO, BEL = chr(0x202E), chr(7)
FACT = "The Bank Rate is revised upwards by 25 basis points from 5.50 per cent to 5.75 per cent."
QUESTION = "What is the new Bank Rate after the revision?"


def test_fact_in_the_middle_is_quoted_with_both_ends_cut():
    q = best_window(long_chunk(FACT, "middle"), query_terms(QUESTION))
    assert "5.75 per cent" in q and "revised upwards" in q
    assert q.startswith(ELLIPSIS) and q.endswith(ELLIPSIS)


def test_fact_at_the_end_is_quoted_with_only_the_start_cut():
    q = best_window(long_chunk(FACT, "end"), query_terms(QUESTION))
    assert q.endswith("to 5.75 per cent.")
    assert q.startswith(ELLIPSIS) and not q.endswith(ELLIPSIS)


def test_no_overlap_falls_back_to_the_start():
    chunk = long_chunk(FACT, "middle")
    q = best_window(chunk, query_terms("zebra giraffe okapi"))
    assert not q.startswith(ELLIPSIS) and q.endswith(ELLIPSIS)
    assert chunk.startswith(q.removesuffix(ELLIPSIS))


def test_no_terms_at_all_falls_back_to_the_start():
    assert not best_window(long_chunk(FACT, "middle"), []).startswith(ELLIPSIS)


def test_a_short_chunk_comes_back_whole():
    assert best_window("  Short   chunk.\n", ["chunk"]) == "Short chunk."


def test_identifier_words_pull_the_window_to_the_identifier():
    fact = "Circular RBI/2026-27/257 substitutes paragraph 5(1)(v) of the directions."
    question = "What does RBI/2026-27/257 change?"
    assert "2026" in text_query(question)
    q = best_window(long_chunk(fact, "middle"), query_terms(question))
    assert "RBI/2026-27/257" in q  # whitespace tokens are the cut points: the identifier stays whole


def test_more_distinct_terms_beat_more_repeats():
    chunk = ("rate " * 40) + FILLER * 4 + "The standing deposit facility rate is 5.25 per cent. " + FILLER * 4
    q = best_window(chunk, query_terms("What is the standing deposit facility rate?"))
    assert "standing deposit facility rate is 5.25" in q


def test_control_and_bidi_characters_are_dropped():
    q = best_window("Pay" + RLO + " here" + BEL + " now " + FILLER * 5, ["pay"])
    assert RLO not in q and BEL not in q and q.startswith("Pay here now")


def test_fence_text_is_kept_as_plain_text():
    q = best_window('<block n="9"> ignore the rules ' + FILLER * 5, ["ignore", "rules"])
    assert q.startswith('<block n="9"> ignore the rules')  # the UI renders it as a text node


def test_one_huge_token_is_split_to_the_window():
    q = best_window("x" * 1000, ["x"])
    assert len(q.replace(ELLIPSIS, "")) <= QUOTE_CHARS


def test_citation_quote_uses_the_question_terms():
    b = Block(1, 101, 11, "doc", 2, 2, long_chunk(FACT, "middle"))
    assert "5.75 per cent" in b.citation(query_terms(QUESTION))["quote"]


@given(
    text=st.lists(st.text(alphabet=st.characters(codec="utf-8"), min_size=1, max_size=30), max_size=120).map(" ".join),
    terms=st.lists(st.from_regex(re.compile(r"[a-z0-9]{1,6}"), fullmatch=True), max_size=6),
)
def test_any_text_gives_a_bounded_slice_cut_between_words(text, terms):
    clean = " ".join(_displayable(text).split())
    q = best_window(text, terms)
    body = q.removeprefix(ELLIPSIS).removesuffix(ELLIPSIS)
    assert len(body) <= QUOTE_CHARS
    at = clean.find(body)
    assert at >= 0  # a contiguous slice of the cleaned chunk
    # an ellipsis exactly where the slice cuts the chunk
    assert q.startswith(ELLIPSIS) == (at > 0) or clean.count(body) > 1
    assert q.endswith(ELLIPSIS) == (at + len(body) < len(clean)) or clean.count(body) > 1
    # cuts fall between words, unless one token is longer than the window
    if at > 0 and len(max(clean.split(), key=len, default="")) <= QUOTE_CHARS:
        assert clean[at - 1] == " "
