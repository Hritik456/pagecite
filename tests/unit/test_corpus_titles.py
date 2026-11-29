"""Readable titles for the sample corpus (P5D): scripts/corpus_titles.py, on extracted page-1 text."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from corpus_titles import MAX_LEN, shorten, subject, unique, validate  # noqa: E402

DIRECTIONS = """भारतीय रिज़र्व बैंक
RESERVE BANK OF INDIA
www.rbi.org.in
RBI/2026-27/257
DOR.AML.REC.226/14.01.002/2026-27 September 18, 2026
Reserve Bank of India (Commercial Banks – Know Your Customer) Amendment
Directions, 2026
Reserve Bank has issued Reserve Bank of India (Commercial Banks – Know Your
Customer) Directions, 2025 dated November 28, 2025"""

LETTER = """RBI/2026-27/283
DoR.RET.REC.239/12.01.001/2026-27 October 07, 2026
All banks,
Madam / Sir,
Penal Interest on shortfall in CRR and SLR requirements - Change in Bank Rate
Please refer to our circular DoR.RET.REC.341/12.01.001/2025-26 dated December 05, 2025"""

ADDRESSEE_ONLY = """REF.No.MPD.BC.402/07.01.279/2026-27 October 7, 2026
All Primary Dealers,
Standing Liquidity Facility for Primary Dealers
As announced in the bi-monthly Monetary Policy Statement, 2026-27, today"""


def test_subject_after_the_date_line_skipping_the_letterhead():
    s, method = subject(DIRECTIONS)
    assert method == "subject"
    assert s == "Reserve Bank of India (Commercial Banks – Know Your Customer) Amendment Directions, 2026"
    assert shorten(s) == "Commercial Banks – KYC Amendment Directions"


def test_letter_subject_after_the_salutation():
    s, method = subject(LETTER)
    assert (s, method) == ("Penal Interest on shortfall in CRR and SLR requirements - Change in Bank Rate", "letter")


def test_addressee_without_salutation_is_skipped():
    assert subject(ADDRESSEE_ONLY) == ("Standing Liquidity Facility for Primary Dealers", "letter")


def test_no_date_line_falls_back_to_the_first_line():
    assert subject("Some heading\nbody") == ("Some heading", "fallback")


def test_long_subjects_are_cut_at_a_word_with_an_ellipsis():
    t = shorten("Re-organisation of districts in the NCT of Delhi - Assignment and Review of Lead Bank Responsibility")
    assert len(t) <= MAX_LEN and t.endswith("…") and not t[:-1].endswith(" ")
    assert t[:-1] in "Re-organisation of districts in the NCT of Delhi – Assignment and Review of Lead Bank"


def test_amendment_directions_drop_directions_before_cutting():
    t = shorten("Reserve Bank of India (Commercial Banks – Forthcoming Instructions) Second Amendment Directions, 2026")
    assert t == "Commercial Banks – Forthcoming Instructions Second Amendment"


def test_sanctions_list_entry_counts_are_normalised():
    head = "Implementation of Section 51A of UAPA, 1967: Updates to UNSC’s 1267/ 1989 ISIL (Da'esh) & Al-Qaida Sanctions List: "
    assert shorten(head + "Amendment of 03 Entries") == "UNSC sanctions list update: Amendment of 3 entries"
    assert shorten(head + "Amendment of 1 Entry") == "UNSC sanctions list update: Amendment of 1 entry"
    assert shorten(head + "Removal of 03 Entries") == "UNSC sanctions list update: Removal of 3 entries"


def test_path_separators_never_survive():
    t = shorten("Consolidation/ Review of instructions\\matters")
    assert "/" not in t and "\\" not in t and t.startswith("Consolidation – Review")


def test_twins_get_their_date_then_a_counter():
    titles = {"a.pdf": "Risk Management", "b.pdf": "Risk Management", "c.pdf": "Other"}
    out = unique(titles, {"a.pdf": "October 10", "b.pdf": "October 12", "c.pdf": "October 1"})
    assert out == {"a.pdf": "Risk Management (October 10)", "b.pdf": "Risk Management (October 12)", "c.pdf": "Other"}
    same_day = unique({"a": "X", "b": "X"}, {"a": "May 1", "b": "May 1"})
    assert same_day == {"a": "X (May 1)", "b": "X (May 1) 2"}


def test_validate_catches_bad_titles():
    problems = validate({"a": "ok", "b": "x" * (MAX_LEN + 1), "c": "a/b", "d": "ok", "e": " "})
    assert len(problems) == 4  # too long, separator, duplicate, empty


def test_the_committed_titles_are_valid():
    import json

    titles = json.loads((Path(__file__).resolve().parents[2] / "corpus" / "titles.json").read_text(encoding="utf-8"))
    assert len(titles) == 60 and validate(titles) == []
