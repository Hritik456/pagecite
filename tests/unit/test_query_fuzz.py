"""Fuzz the FT.HYBRID text query builder (P5C): no input may smuggle RediSearch syntax into the query."""

import re

from hypothesis import given, settings
from hypothesis import strategies as st

from apps.api.retrieval.query import MAX_TERMS, text_query

TERM = r'(?:"[a-z0-9]+(?: [a-z0-9]+)*"|[a-z0-9]+)'
SAFE = re.compile(rf"^{TERM}(?: \| {TERM})*$")
META = list('@:{}[]()|*%~"-\$=><!;,.\'`^&+/#?') + ["=>", "$BLOB", "@tenant:{2}", "*", "\x00", "\u202e"]


@settings(max_examples=600, deadline=None)
@given(st.text(min_size=0, max_size=600))
def test_any_text_gives_only_safe_terms(question):
    q = text_query(question)
    assert q is None or SAFE.match(q), q


@settings(max_examples=400, deadline=None)
@given(st.lists(st.sampled_from(META + ["rate", "rbi", "2026", "27", "259"]), max_size=80).map(" ".join))
def test_metacharacter_soup(question):
    q = text_query(question)
    assert q is None or SAFE.match(q), q
    if q:
        assert "@" not in q and "{" not in q and "*" not in q and "\\" not in q


def test_term_count_is_bounded():
    q = text_query(" ".join(f"word{i}" for i in range(500)))
    assert q.count("|") + 1 <= MAX_TERMS


def test_known_injection_attempts():
    for question in ["@tenant:{2} rate", "*", "rate | @tenant:{1}", '"unterminated', "-rate", "rate=>[KNN 10 @x $v]"]:
        q = text_query(question)
        assert q is None or SAFE.match(q), (question, q)
