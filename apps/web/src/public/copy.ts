/** Public page copy, shared by both directions. Plain, specific, no marketing words. */

export const STATEMENT = "Ask questions across hundreds of PDFs. Every answer shows the exact page it came from.";

export const WHO =
  "For teams that work from policies, contracts and manuals, students with lecture notes and papers, and analysts with reports.";

export type Example = { question: string; hint?: string };

/** From the eval golden set (eval/golden.jsonl): s02, s05, s03, and u04, which the documents don't cover. */
export const EXAMPLES: Example[] = [
  { question: "What is the new Bank Rate after the October 2026 revision?" },
  { question: "What share of the contract value must come from India under the Exim Bank credit line to the Maldives?" },
  { question: "What minimum share of the required CRR must banks hold each day?" },
  {
    question: "How much of a depositor's money is covered by deposit insurance?",
    hint: "The sample set doesn't cover this. Watch it say so.",
  },
];

export const SAMPLE_NOTE =
  "Loaded with 60 public RBI circulars as sample data. Up to 10 questions a minute and 20 a day per visitor.";

export const NO_DEMO =
  "The live demo isn't set up on this server. Open the console and ask with your own workspace key.";

export const ABSTAIN_HELP =
  "None of the documents loaded here support an answer, so PageCite doesn't guess. Try different wording, or ask about something the documents cover.";
