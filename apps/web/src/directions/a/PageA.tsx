import { useId, useState, type FormEvent } from "react";
import type { Citation } from "../../api";
import { claims } from "../../answer/claims";
import { errorTitle, pages, statusText, useAsk, type AskError, type Asked } from "../../answer/useAsk";
import { REPO_URL } from "../../config";
import { ABSTAIN_HELP, EXAMPLES, NO_DEMO, SAMPLE_NOTE, STATEMENT, WHO } from "../../public/copy";
import { Link } from "../../route";
import { LogoMark } from "../../ui/Logo";

const MAX_QUESTION = 500;

/** Direction A, "Margin Notes": an answer set like an edited page, its sources as sidenotes. */
export default function PageA({ demoKey }: { demoKey: string | null }) {
  const asked = useAsk(demoKey ?? "");
  return (
    <div className="dir-a min-h-screen bg-paper text-ink">
      <div className="mx-auto max-w-[80rem] px-5 sm:px-8 lg:px-12">
        <header className="flex items-center justify-between gap-4 py-5">
          <Link href="/" className="flex items-center gap-2.5 font-serif text-[1.375rem] font-semibold tracking-[-0.01em]">
            <LogoMark className="size-7" markClass="fill-hl" />
            PageCite
          </Link>
          <nav aria-label="Site" className="flex gap-5 font-sans text-[0.9375rem] sm:gap-7">
            <a href="#how" className="underline-offset-4 hover:underline">
              How it's built
            </a>
            <a href={REPO_URL} className="underline-offset-4 hover:underline">
              GitHub
            </a>
          </nav>
        </header>

        <main>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-10 pb-14 pt-8 lg:grid-cols-12 lg:gap-12 lg:pb-16 lg:pt-16">
            <div className="lg:col-span-6">
              <h1 className="max-w-[15ch] font-serif text-[2.5rem] font-[430] leading-[1.06] tracking-[-0.018em] sm:text-[3.375rem] lg:text-[4rem]">
                {STATEMENT}
              </h1>
              <p className="mt-7 max-w-[44ch] font-sans text-[1.125rem] leading-[1.6] text-pencil">{WHO}</p>
            </div>
            <div className="lg:col-span-6 lg:pt-2">
              <Desk asked={asked} live={demoKey !== null} />
            </div>
          </section>

          {asked.question && <AnswerA asked={asked} />}
        </main>
      </div>
    </div>
  );
}

function Desk({ asked, live }: { asked: Asked; live: boolean }) {
  const [question, setQuestion] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void asked.ask(question);
  };
  const pick = (q: string) => {
    setQuestion(q);
    void asked.ask(q);
  };
  return (
    <div className="rounded-[2px] border border-rule bg-white p-5 sm:p-7">
      <h2 className="font-sans text-[1.0625rem] font-bold">Try it on the sample set</h2>
      {!live ? (
        <p className="mt-3 font-sans text-[0.9375rem] leading-relaxed text-pencil">
          {NO_DEMO}{" "}
          <Link href="/console" className="font-semibold text-ink underline underline-offset-4">
            Open the console
          </Link>
        </p>
      ) : (
        <>
          <form onSubmit={submit} className="mt-4 flex gap-2">
            <label className="sr-only" htmlFor="question-a">
              Your question
            </label>
            <input
              id="question-a"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={MAX_QUESTION}
              placeholder="Ask a question about the sample documents"
              className="min-w-0 flex-1 rounded-[2px] border-[1.5px] border-ink bg-white px-3.5 py-3 font-sans text-base placeholder:text-pencil"
            />
            <button
              type="submit"
              disabled={asked.busy || !question.trim()}
              className="rounded-[2px] bg-ink px-5 font-sans font-bold text-paper disabled:opacity-45"
            >
              {asked.busy ? "Answering…" : "Ask"}
            </button>
          </form>
          {question.length > MAX_QUESTION - 100 && (
            <p className="mt-1.5 font-sans text-sm tabular-nums text-pencil">
              {question.length} of {MAX_QUESTION} characters
            </p>
          )}
          <p className="mt-6 font-sans text-sm text-pencil">Or ask one of these:</p>
          <ul className="mt-1 divide-y divide-rule border-y border-rule">
            {EXAMPLES.map((ex) => (
              <li key={ex.question}>
                <button
                  type="button"
                  disabled={asked.busy}
                  onClick={() => pick(ex.question)}
                  className="w-full px-1 py-3 text-left font-serif text-[1.0625rem] leading-snug hover:bg-paper disabled:opacity-60"
                >
                  {ex.question}
                  {ex.hint && <span className="mt-0.5 block font-sans text-sm text-pencil">{ex.hint}</span>}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-5 font-sans text-[0.8125rem] leading-relaxed text-pencil">{SAMPLE_NOTE}</p>
        </>
      )}
      <p role="status" className="sr-only">
        {statusText(asked)}
      </p>
    </div>
  );
}

function AnswerA({ asked }: { asked: Asked }) {
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const byN = new Map((asked.citations ?? []).map((c) => [c.n, c]));
  const on = (n: number) => () => setActive(n);
  const off = (n: number) => () => setActive((cur) => (cur === n ? null : cur));
  const sources = asked.citations ?? [];

  return (
    <section aria-label="Answer" className="border-t border-ink pb-20 pt-8">
      <p className="font-serif text-[1.125rem] italic text-pencil">{asked.question}</p>
      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0">
          {asked.abstained && !asked.busy ? (
            <div className="max-w-[62ch] rounded-[2px] border border-ink px-5 py-4">
              <p className="font-serif text-[1.375rem] italic text-pencil">Not found in the documents.</p>
              <p className="mt-2 font-sans text-[0.9375rem] leading-relaxed text-pencil">{ABSTAIN_HELP}</p>
            </div>
          ) : (
            (asked.answer || asked.busy) && (
              <div
                aria-busy={asked.busy}
                className="max-w-[62ch] whitespace-pre-wrap wrap-anywhere font-serif text-[1.25rem] leading-[1.62]"
              >
                {claims(asked.answer).map((claim, i) => (
                  <span
                    key={i}
                    data-active={active !== null && claim.cites.includes(active)}
                    className="box-decoration-clone motion-safe:transition-colors data-[active=true]:bg-hl"
                  >
                    {claim.pieces.map((p, j) =>
                      p.kind === "text" ? (
                        <span key={j}>{p.text}</span>
                      ) : (
                        p.ns.map((n, k) => {
                          const c = byN.get(n);
                          return c ? (
                            <button
                              key={`${j}-${k}`}
                              type="button"
                              onClick={() => void asked.open(c)}
                              onMouseEnter={on(n)}
                              onMouseLeave={off(n)}
                              onFocus={on(n)}
                              onBlur={off(n)}
                              aria-label={`Source ${n}: ${c.title}, ${pages(c).toLowerCase()}. Opens the PDF.`}
                              data-active={active === n}
                              className="mx-px rounded-[2px] px-[3px] align-super font-sans text-[0.66em] font-bold leading-none underline decoration-1 underline-offset-2 hover:bg-hl data-[active=true]:bg-hl"
                            >
                              {n}
                            </button>
                          ) : (
                            <span key={`${j}-${k}`} className="mx-px align-super font-sans text-[0.66em] text-pencil">
                              {n}
                            </span>
                          );
                        })
                      ),
                    )}
                  </span>
                ))}
                {asked.busy && <span aria-hidden="true" className="caret-a ml-0.5 inline-block h-[1.05em] w-[0.5ch] bg-ink align-[-0.15em]" />}
              </div>
            )
          )}
          {asked.error && <ErrorA error={asked.error} />}
        </div>

        {sources.length > 0 && (
          <aside aria-labelledby={`${id}-sources`} className="border-t border-rule pt-5 lg:border-t-0 lg:pt-0">
            <h2 id={`${id}-sources`} className="font-sans text-sm font-bold text-pencil">
              Sources
            </h2>
            <ol className="mt-3 space-y-7">
              {sources.map((c) => (
                <Note key={c.n} c={c} active={active === c.n} onEnter={on(c.n)} onLeave={off(c.n)} open={asked.open} />
              ))}
            </ol>
          </aside>
        )}
      </div>
    </section>
  );
}

function Note({
  c,
  active,
  onEnter,
  onLeave,
  open,
}: {
  c: Citation;
  active: boolean;
  onEnter: () => void;
  onLeave: () => void;
  open: (c: Citation) => Promise<void>;
}) {
  return (
    <li data-active={active} onMouseEnter={onEnter} onMouseLeave={onLeave} className="flex gap-3">
      <span className="w-5 shrink-0 pt-px font-sans text-[0.9375rem] font-bold tabular-nums">{c.n}</span>
      <div className="min-w-0">
        <p className="wrap-anywhere font-sans text-[0.9375rem] font-semibold leading-snug">{c.title}</p>
        <p className="font-sans text-sm text-pencil">{pages(c)}</p>
        {c.quote && (
          <blockquote className="mt-2 wrap-anywhere font-serif text-[1rem] leading-[1.55]">
            <span
              data-active={active}
              className="box-decoration-clone motion-safe:transition-colors data-[active=true]:bg-hl"
            >
              &ldquo;{c.quote}&rdquo;
            </span>
          </blockquote>
        )}
        <button
          type="button"
          onClick={() => void open(c)}
          onFocus={onEnter}
          onBlur={onLeave}
          className="mt-2 font-sans text-sm font-semibold underline decoration-rule underline-offset-4 hover:decoration-ink"
        >
          Open page {c.page}
        </button>
      </div>
    </li>
  );
}

function ErrorA({ error }: { error: AskError }) {
  return (
    <div role="alert" className="mt-4 max-w-[62ch] rounded-[2px] border border-proof px-5 py-4">
      <p className="font-sans font-bold text-proof">{errorTitle(error)}</p>
      <p className="mt-1 font-sans text-[0.9375rem] leading-relaxed">{error.message}</p>
      {(error.code || error.requestId) && (
        <p className="mt-2 font-sans text-[0.8125rem] text-pencil">
          {error.code && <>Code {error.code}</>}
          {error.code && error.requestId && ", "}
          {error.requestId && <>request {error.requestId}</>}
        </p>
      )}
    </div>
  );
}
