"""Readable titles for the RBI sample corpus (P5D): corpus/titles.json, {filename: title}.

    uv run python scripts/corpus_titles.py --print           # propose and show (writes only if titles.json is absent)
    uv run python scripts/corpus_titles.py --print --force   # regenerate over a reviewed file (careful)

The RBI files are named like 13726_NT28158529C66B538494B850E025B99189148.PDF. The public demo shows
the filename as each source's title, so prod_ingest.py and the shots fixture upload with these titles
instead. The subject is read from page 1 with pdfplumber (the worker's own text layer): the line(s)
after the date line, or after the addressee and "Madam / Sir" of a letter. corpus/titles.json is the
reviewed source of truth: hand edits are kept, and the file is never overwritten without --force.

Titles must not contain "/" or "\\" (title_from_filename keeps only the last path segment), are at most
70 characters, and are unique (twins get their date). The local eval-rbi tenant keeps the original names.
"""

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TITLES = ROOT / "corpus" / "titles.json"
MAX_LEN = 70

MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December"
DATE = re.compile(rf"\b({MONTHS})\s+(\d{{1,2}}),\s*(\d{{4}})")
DEVANAGARI = re.compile(r"[ऀ-ॿ]")
SALUTATION = re.compile(r"^(Madam|Dear Sir|Sir)\b", re.I)
ADDRESSEE = re.compile(r"^(To,?$|All\b|The Chair|Lead Banks|Authorised\b|Small Finance Banks|Rural Co-op|Non-Banking|/)", re.I)
REF_LINE = re.compile(r"(Circular\.?\s*No|^RBI/|^Notification No)", re.I)
BODY_START = re.compile(
    r"^(Please refer|Reserve Bank (has|had)|The Reserve Bank|Table of Contents|In exercise|In pursuance|"
    r"As announced|Attention of|The scheduled banks|On a review|With a view|\d+\.\s)",
    re.I,
)

# Shortening, in order. The subjects are long official names; these keep the distinguishing part.
REWRITES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"^Implementation of Section 51A of UAPA, 1967: Updates to UNSC.s .*?Sanctions List: (.+)$"),
     r"UNSC sanctions list update: \1"),
    (re.compile(r"^Designation of terrorist organisation under .*Unlawful Activities.*$", re.I),
     "Designation of a terrorist organisation under the UAPA"),
    (re.compile(r"\bKnow Your Customer\b"), "KYC"),
    (re.compile(r"\bClassification, Valuation,? and Operation of Investment Portfolio\b"), "Investment Portfolio"),
    (re.compile(r"\bPrudential Norms on Capital Adequacy\b"), "Capital Adequacy"),
    (re.compile(r"\bAcquisition and Holding of Shares or Voting Rights\b"), "Shares and Voting Rights"),
    (re.compile(r"\bMinimum Capital Requirements for Market Risk\b"), "Market Risk Capital"),
    (re.compile(r"\bAll India Financial Institutions( \(AIFIs\))?"), "AIFIs"),
    (re.compile(r"\bNon-Banking Financial Companies\b"), "NBFCs"),
    (re.compile(r"\bPriority Sector Lending – Targets and Classification\b"), "Priority Sector Lending"),
    (re.compile(r"\bForeign Exchange Management Act, 1999 \(FEMA\)"), "FEMA, 1999"),
    (re.compile(r"^Foreign Exchange Management \(Export and Import of Goods and Services\) \((.*)\) Regulations"),
     r"FEMA (Export and Import) \1 Regulations"),
    (re.compile(r",? 2026$"), ""),  # every document is from 2026 (the demo note says so)
]


ENTRIES = re.compile(r"\b(Amendment|Removal|Addition) of 0*(\d+) Entr(?:y|ies)\b", re.I)

# Written by hand where the subject line is a long sentence that no rule shortens well (reviewed in P5D).
# Keyed by the file's numeric prefix; applied after the rules, so --force reproduces the reviewed list.
OVERRIDES: dict[str, str] = {
    "13712": "Exim Bank line of credit to the Government of Maldives",
    "13716": "Master Circular – Credit facilities to Scheduled Castes and Tribes",
    "13718": "Currency management – Consolidation and withdrawal of circulars",
    "13724": "Online Form A2 – Removal of limits on remittance amounts",
    "13725": "Non-Resident Deposits return (NRD-CSR) on the CIMS Sankalan portal",
    "13728": "Penal interest on CRR and SLR shortfall – Change in Bank Rate",
    "13736": "Change in daily minimum CRR maintenance – Section 42(1), RBI Act",
    "13738": "Inter-Bank Dealings – Foreign Exchange Risk Reserve",
    "13745": "Compounding of FEMA contraventions delegated to Regional Offices",
    "13746": "Re-organisation of Delhi districts – Lead Bank responsibility",
    "13751": "Cyber resilience and digital payment security for non-bank operators",
}


def subject(text: str) -> tuple[str, str]:
    """(subject, method) from page-1 text. method: "subject", "letter" or "fallback"."""
    lines = [" ".join(line.split()) for line in text.splitlines()]
    lines = [line for line in lines if line and not DEVANAGARI.search(line)]
    at = next((i for i, line in enumerate(lines) if DATE.search(line)), None)
    if at is None:
        return (lines[0] if lines else ""), "fallback"
    rest = lines[at + 1 :]
    method = "subject"
    salute = next((i for i, line in enumerate(rest[:10]) if SALUTATION.match(line)), None)
    if salute is not None:
        rest, method = rest[salute + 1 :], "letter"
    else:
        # "All Primary Dealers," or "A.P. (DIR Series) Circular No. 22" before the subject, no salutation.
        while rest and (ADDRESSEE.match(rest[0]) or REF_LINE.search(rest[0])):
            rest, method = rest[1:], "letter"
    picked: list[str] = []
    for line in rest:
        if BODY_START.match(line) or len(picked) == 3:
            break
        picked.append(line)
    if not picked:
        return (rest[0] if rest else lines[at]), "fallback"
    return " ".join(picked), method


def shorten(s: str, limit: int = MAX_LEN) -> str:
    s = " ".join(s.split()).rstrip(" ,.;:")
    s = re.sub(r"\s*[–-]\s+|\s+[–-]\s*|(?<=[a-z])–(?=\s)", " – ", s)  # one dash style: "Banks – KYC"
    m = re.match(r"^Reserve Bank of India \((.+)\)\s*(.*)$", s)
    if m:  # "Reserve Bank of India (Commercial Banks – KYC) Amendment Directions" -> without the wrapper
        s = f"{m.group(1)} {m.group(2)}".strip()
    for pattern, repl in REWRITES:
        s = pattern.sub(repl, s)
    # "Amendment of 03 Entries" -> "Amendment of 3 entries"
    s = ENTRIES.sub(lambda m: f"{m.group(1)} of {int(m.group(2))} {'entry' if int(m.group(2)) == 1 else 'entries'}", s)
    s = re.sub(r"\s*[/\\]\s*", " – ", s)  # a title is a filename: no path separators
    s = " ".join(s.split()).rstrip(" ,.;:")
    if len(s) > limit and s.endswith(" Amendment Directions"):
        s = s.removesuffix(" Directions")  # "... Second Amendment" still names it
    if len(s) > limit:
        s = s[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:–-") + "…"
    return s


def unique(titles: dict[str, str], dates: dict[str, str]) -> dict[str, str]:
    """Twins (same title) get " (October 7)" from their circular's date line, then a counter if needed."""
    out: dict[str, str] = {}
    counts: dict[str, int] = {}
    for t in titles.values():
        counts[t] = counts.get(t, 0) + 1
    seen: set[str] = set()
    for name, t in titles.items():
        if counts[t] > 1 and dates.get(name):
            t = f"{shorten(t, MAX_LEN - len(dates[name]) - 3)} ({dates[name]})"
        base, n = t, 2
        while t in seen:
            t, n = f"{base} {n}", n + 1
        seen.add(t)
        out[name] = t
    return out


def validate(titles: dict[str, str]) -> list[str]:
    """Problems that would make a title a bad filename or label. Empty list = fine."""
    problems = []
    for name, t in titles.items():
        if not t.strip():
            problems.append(f"{name}: empty title")
        if len(t) > MAX_LEN:
            problems.append(f"{name}: {len(t)} chars (max {MAX_LEN})")
        if "/" in t or "\\" in t:
            problems.append(f"{name}: path separator in {t!r}")
    seen: dict[str, str] = {}
    for name, t in titles.items():
        if t in seen:
            problems.append(f"{name}: same title as {seen[t]}: {t!r}")
        seen[t] = name
    return problems


def load_titles(files: list[str]) -> dict[str, str]:
    """corpus/titles.json for these files; raises SystemExit if any is missing or invalid (no silent hash names)."""
    if not TITLES.exists():
        raise SystemExit(f"{TITLES} is missing: run scripts/corpus_titles.py")
    titles = json.loads(TITLES.read_text(encoding="utf-8"))
    missing = [f for f in files if f not in titles]
    problems = validate({f: titles[f] for f in files if f in titles})
    if missing or problems:
        raise SystemExit(f"titles.json: missing {missing[:3]}; {problems[:3]}")
    return {f: titles[f] for f in files}


def date_of(text: str) -> str:
    m = DATE.search(text)
    return f"{m.group(1)} {int(m.group(2))}" if m else ""


def propose(pdf_dir: Path, files: list[str]) -> tuple[dict[str, str], dict[str, str]]:
    import pdfplumber  # the worker's parser (a project dependency)

    titles, methods, dates = {}, {}, {}
    for name in files:
        with pdfplumber.open(pdf_dir / name) as pdf:
            text = pdf.pages[0].extract_text() or ""
        raw, methods[name] = subject(text)
        titles[name], dates[name] = shorten(raw), date_of(text)
        if name[:5] in OVERRIDES:
            titles[name], methods[name] = OVERRIDES[name[:5]], "by hand"
    return unique(titles, dates), methods


def main() -> int:
    sys.path.insert(0, str(ROOT))
    from eval.build_corpus import PDF_DIR, load_manifest

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--print", action="store_true", help="print the table")
    parser.add_argument("--force", action="store_true", help="overwrite an existing (reviewed) titles.json")
    args = parser.parse_args()

    files = [f["file"] for f in load_manifest()["files"]]
    titles, methods = propose(PDF_DIR, files)
    problems = validate(titles)
    if problems:
        print("invalid titles:\n  " + "\n  ".join(problems))
        return 1
    if args.print:
        for name in files:
            flag = "" if methods[name] != "fallback" else "  <-- check"
            print(f"{name[:5]}  {len(titles[name]):>2}  {methods[name]:<8}  {titles[name]}{flag}")
    if TITLES.exists() and not args.force:
        print(f"\n{TITLES.relative_to(ROOT)} exists (reviewed): not overwritten. --force to regenerate.")
        return 0
    TITLES.write_text(json.dumps(dict(sorted(titles.items())), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"\nwrote {TITLES.relative_to(ROOT)} ({len(titles)} titles)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
