"""Fake chat model for PROVIDERS=fake (dev stack, load and browser tests): no network, no cost.

Settings refuses PROVIDERS=fake with APP_ENV=production. Usage is reported under the configured model
names with token counts from the prompt, so the spend cap and the token log behave as with OpenAI.

- json(): decompose returns the question itself; rerank returns the candidate ids in the given order.
- stream(): an answer built from the context blocks it receives (first sentence of blocks 1 and 2, cited
  [1] [2]), or the abstain text when there are none.
- A question containing XSS_MARKER gets a hostile answer (HTML, script, javascript: link) so the UI's
  render path can be tested against it.
"""

import re
import time
from collections.abc import Iterator

from .llm import Usage
from .prompt import ABSTAIN

XSS_MARKER = "[xss-probe]"
XSS_ANSWER = (
    "<script>window.__pwned = 1</script> <img src=x onerror=\"window.__pwned = 2\"> "
    "See [this link](javascript:window.__pwned=3) and <b onmouseover=alert(1)>bold</b> [1]."
)

_BLOCK = re.compile(r'<block n="(\d+)"[^>]*>\n(.*?)\n</block>', re.S)
_PASSAGE_ID = re.compile(r'<passage id="(c\d+)">')


def _tokens(text: str) -> int:
    return max(1, len(text) // 4)


def _first_sentence(text: str, limit: int = 220) -> str:
    flat = " ".join(text.split())
    m = re.search(r"(.{20,}?[.!?])(\s|$)", flat)
    sentence = m.group(1) if m else flat
    return sentence[:limit].rstrip()


class FakeStreamingLLM:
    def __init__(self, delay_s: float = 0.0):
        self.delay_s = delay_s  # per streamed word: makes SSE streams last, for load tests

    def json(self, model, system, user, schema_name, schema, max_tokens, reasoning_effort=None):
        if schema_name == "decomposition":
            obj = {"sub_queries": [user]}
        elif schema_name == "rerank":
            obj = {"ids": _PASSAGE_ID.findall(user)}
        else:
            obj = {}
        return obj, Usage(prompt_tokens=_tokens(system + user), completion_tokens=20)

    def stream(self, model, system, user, max_tokens, reasoning_effort=None) -> Iterator[str | Usage]:
        blocks = _BLOCK.findall(user)
        question = user.rsplit("Question:", 1)[-1]
        if XSS_MARKER in question:
            answer = XSS_ANSWER
        elif not blocks:
            answer = ABSTAIN
        else:
            parts = [f"{_first_sentence(text)} [{n}]" for n, text in blocks[:2]]
            answer = " ".join(parts)
        words = answer.split(" ")
        for i, word in enumerate(words):
            if self.delay_s:
                time.sleep(self.delay_s)
            yield word if i == len(words) - 1 else word + " "
        yield Usage(prompt_tokens=_tokens(system + user), completion_tokens=_tokens(answer))
