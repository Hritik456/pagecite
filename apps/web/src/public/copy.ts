/** Public page copy. Plain and specific; no marketing words. RBI is named only where the demo explains
 * its sample data. */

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
  "Loaded with 60 public RBI circulars (September to November 2026) as sample data. Up to 10 questions a minute and 20 a day per visitor.";

export const NO_DEMO =
  "The live demo isn't set up on this server. Open the console and ask with your own workspace key.";

export const AUDIENCES = [
  {
    who: "Teams that work from policies, contracts or manuals",
    why: "Compliance, legal, support and HR answer from the current document and show the page that says so.",
  },
  {
    who: "Students",
    why: "Ask across lecture notes and papers, then go straight to the page a point comes from.",
  },
  {
    who: "Analysts",
    why: "Find a figure in a stack of reports and check it in context before you use it.",
  },
];

export const BENEFITS = [
  {
    name: "Verifiable",
    text: "Every claim carries a numbered source. One click opens the PDF at that page.",
  },
  {
    name: "Honest",
    text: "When the documents don't support an answer, it says “Not found in the documents” instead of guessing.",
  },
  {
    name: "Built for volume",
    text: "Upload hundreds of PDFs at once. They are processed in the background, scanned pages included (OCR).",
  },
  {
    name: "Private per workspace",
    text: "Each workspace's documents are kept apart, and every search is filtered to its workspace inside the index.",
  },
];

export const STACK = ["Flask", "Celery", "MySQL", "Redis", "S3", "React", "Caddy", "AWS"];
