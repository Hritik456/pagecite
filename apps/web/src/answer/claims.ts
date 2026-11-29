/** Split an answer into claims: a run of text plus the [n] markers that end it, so a claim can be
 * highlighted together with its source. Everything stays plain text (rendered as React text nodes). */

const MARKER = /(\[\d+(?:\s*,\s*\d+)*\])/; // capture group: split() keeps the markers
const IS_MARKER = /^\[\d+(?:\s*,\s*\d+)*\]$/; // no /g: .test() must not keep lastIndex state
const TRAILING = /^[.,;:!?)\]]+/;

export type Piece = { kind: "text"; text: string } | { kind: "marker"; ns: number[] };
export type Claim = { pieces: Piece[]; cites: number[] };

export function claims(answer: string): Claim[] {
  const out: Claim[] = [];
  let cur: Claim = { pieces: [], cites: [] };
  const flush = () => {
    if (cur.pieces.length) out.push(cur);
    cur = { pieces: [], cites: [] };
  };
  for (const part of answer.split(MARKER)) {
    if (!part) continue;
    if (IS_MARKER.test(part)) {
      const ns = part
        .slice(1, -1)
        .split(",")
        .map((s) => Number(s.trim()));
      cur.pieces.push({ kind: "marker", ns });
      cur.cites.push(...ns);
      continue;
    }
    let text = part;
    if (cur.cites.length) {
      // "... [1]. Next claim": the full stop belongs to the cited claim; the rest starts a new one.
      const punct = TRAILING.exec(text)?.[0] ?? "";
      if (punct) cur.pieces.push({ kind: "text", text: punct });
      text = text.slice(punct.length);
      flush();
      const gap = /^\s+/.exec(text)?.[0] ?? "";
      if (gap) out.push({ pieces: [{ kind: "text", text: gap }], cites: [] });
      text = text.slice(gap.length);
    }
    if (text) cur.pieces.push({ kind: "text", text });
  }
  flush();
  return out;
}
