import { docUrl } from "../config";
import { STACK } from "./copy";

type Step = { name: string; detail: string };

const INGEST: Step[] = [
  { name: "Upload", detail: "Presigned PUT straight to S3. The API never handles the file." },
  { name: "Parse", detail: "PDF and DOCX text, with OCR only for scanned pages." },
  { name: "Chunk", detail: "Page-aware chunks, so every answer can point to a page." },
  { name: "Embed", detail: "Vectors for each chunk, rate-limited." },
  { name: "Index", detail: "Into Redis: BM25 text plus vectors." },
];

const ASK: Step[] = [
  { name: "Search", detail: "Hybrid BM25 + vector search, filtered by workspace inside the index." },
  { name: "Rerank", detail: "The best passages become numbered context blocks." },
  { name: "Answer", detail: "Streamed, citing blocks as [n], or “Not found in the documents”." },
];

function Arrow() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="mx-auto my-1 size-5 shrink-0 rotate-90 text-ink lg:mx-1 lg:my-0 lg:rotate-0 lg:self-center"
    >
      <path d="M3 10h12M10 4.5 15.5 10 10 15.5" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

/** A real sequence, so its steps are numbered. Plain HTML, so it reads well to screen readers too. */
function Lane({ title, steps, tab }: { title: string; steps: Step[]; tab: string }) {
  return (
    <div>
      <h3 className="font-bold">{title}</h3>
      <ol className="mt-3 flex flex-col lg:flex-row">
        {steps.map((s, i) => (
          <li key={s.name} className="flex flex-col lg:flex-1 lg:flex-row">
            {i > 0 && <Arrow />}
            <div className="flex-1 border-2 border-ink bg-white px-3 py-2.5">
              <p className="flex items-center gap-2 font-bold">
                <span aria-hidden="true" className={`grid size-6 place-items-center rounded-t-[3px] text-sm ${tab}`}>
                  {i + 1}
                </span>
                {s.name}
              </p>
              <p className="mt-1 text-sm leading-snug text-muted">{s.detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Pipeline() {
  return (
    <div className="space-y-6">
      <Lane title="When you upload" steps={INGEST} tab="bg-sky" />
      <div className="grid gap-3 sm:grid-cols-2">
        <p className="border-2 border-ink bg-mist px-3 py-2.5 text-sm leading-snug">
          <span className="font-bold">MySQL holds the truth.</span> Chunk text and every processing version live
          here; the Redis index is derived and can always be rebuilt from it.
        </p>
        <p className="border-2 border-ink bg-mist px-3 py-2.5 text-sm leading-snug">
          <span className="font-bold">Each stage is its own queue.</span> Idempotent tasks, retries with backoff, a
          dead-letter queue, and replay as a new version. Chaos-tested by killing workers mid-run.
        </p>
      </div>
      <Lane title="When you ask" steps={ASK} tab="bg-lilac" />
    </div>
  );
}

const RESULTS = "docs/results.md";
const anchor = (slug: string) => `${docUrl(RESULTS)}#${slug}`;

/** hit@5 over the 42 answerable rows of the golden set, from docs/results.md (2026-11-25). */
const HIT_AT_5: { config: string; value: number; width: string; shipped?: boolean }[] = [
  { config: "Vector only", value: 76.2, width: "w-[76.2%]" },
  { config: "Hybrid (BM25 + vectors)", value: 85.7, width: "w-[85.7%]" },
  { config: "Hybrid + rerank", value: 90.5, width: "w-[90.5%]", shipped: true },
  { config: "Hybrid + rerank + query decomposition", value: 88.1, width: "w-[88.1%]" },
];

function HitChart() {
  return (
    <figure>
      <figcaption className="font-bold">
        Retrieval: the right page in the top 5 (hit@5)
        <span className="mt-0.5 block text-sm font-normal text-muted">
          47-question golden set over the 60 sample circulars. Highlighted: the configuration that ships.
        </span>
      </figcaption>
      <div aria-hidden="true" className="mt-4 space-y-3">
        {HIT_AT_5.map((r) => (
          <div key={r.config} title={`${r.config}: ${r.value}% hit@5`}>
            <p className={`text-sm ${r.shipped ? "font-bold" : ""}`}>{r.config}</p>
            <div className="mt-1 flex items-center gap-2">
              <div className="h-5 flex-1">
                <div className={`h-5 rounded-r-[4px] ${r.width} ${r.shipped ? "bg-ultra" : "bg-[#8a90a0]"}`} />
              </div>
              <span className={`w-14 text-right text-sm tabular-nums ${r.shipped ? "font-bold" : ""}`}>{r.value}%</span>
            </div>
          </div>
        ))}
        <div className="flex justify-between border-t border-[#c9ccd3] pr-16 pt-1 text-xs tabular-nums text-muted">
          <span>0%</span>
          <span>50%</span>
          <span>100%</span>
        </div>
      </div>
      {/* sr-only on a <table> does not clip it (table layout ignores the 1px box): wrap it. */}
      <div className="sr-only">
      <table>
        <caption>hit@5 by retrieval configuration</caption>
        <thead>
          <tr>
            <th scope="col">Configuration</th>
            <th scope="col">hit@5</th>
          </tr>
        </thead>
        <tbody>
          {HIT_AT_5.map((r) => (
            <tr key={r.config}>
              <th scope="row">{r.config}</th>
              <td>{r.value}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <a
        href={anchor("eval-4-retrieval-configs-on-the-rbi-golden-set-2026-11-25-1751-utc")}
        className="mt-3 inline-block text-sm font-semibold text-ultra underline underline-offset-4"
      >
        Eval method and all metrics
      </a>
    </figure>
  );
}

const FACTS = [
  {
    value: "25.2 docs/min",
    what: "200 PDFs (1,278 pages) ingested in one batch, 0 failures",
    how: "On a 4-CPU laptop (Docker Desktop).",
    href: anchor("ingestion-load-200-documents-in-one-batch-2026-11-25-1823-utc"),
    link: "Load test",
  },
  {
    value: "0 of 3,995 failed",
    what: "Requests to the answer endpoint, 50 then 100 concurrent clients",
    how: "API under load, LLM stubbed, with production memory limits.",
    href: anchor("stress-ask-under-the-prod-memory-limits-fake-providers-p5c-2026-11-29"),
    link: "Stress test",
  },
  {
    value: "3 of 3 passed",
    what: "Chaos runs: the embed worker killed mid-batch, every document still indexed once",
    how: "50 PDFs per run; no duplicate chunks; index matches MySQL.",
    href: anchor("chaos-embed-worker-killed-mid-run-2026-11-24-1754-utc"),
    link: "Chaos runs",
  },
];

export function Measured() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-2">
      <HitChart />
      <div>
        <dl className="space-y-6">
          {FACTS.map((f) => (
            <div key={f.link}>
              <dt className="text-[1.625rem] font-bold leading-tight font-stretch-[118%]">{f.value}</dt>
              <dd className="mt-1">{f.what}</dd>
              <dd className="text-sm text-muted">
                {f.how}{" "}
                <a href={f.href} className="font-semibold text-ultra underline underline-offset-4">
                  {f.link}
                </a>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 text-sm">
          Bugs found and fixed before launch are written up in the{" "}
          <a href={docUrl("docs/testing/bug-hunt.md")} className="font-semibold text-ultra underline underline-offset-4">
            bug-hunt report
          </a>
          .
        </p>
      </div>
    </div>
  );
}

export function Stack() {
  return (
    <p className="text-[0.9375rem]">
      <span className="font-bold">Stack:</span> {STACK.join(", ")}.
    </p>
  );
}
