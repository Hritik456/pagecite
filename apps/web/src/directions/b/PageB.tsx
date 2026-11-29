import { useId, useState, type FormEvent } from "react";
import type { Citation } from "../../api";
import { claims } from "../../answer/claims";
import { errorTitle, pages, statusText, useAsk, type AskError, type Asked } from "../../answer/useAsk";
import { REPO_URL } from "../../config";
import { ABSTAIN_HELP, EXAMPLES, NO_DEMO, SAMPLE_NOTE, STATEMENT, WHO } from "../../public/copy";
import { Link } from "../../route";
import { LogoMark } from "../../ui/Logo";

const MAX_QUESTION = 500;
/** Citation n gets divider colour TABS[(n - 1) % 4]; the number is always shown too. */
const TABS = ["bg-sage", "bg-sky", "bg-lilac", "bg-straw"];
const tab = (n: number) => TABS[(n - 1) % TABS.length];
const EXAMPLE_TABS = ["bg-sage", "bg-sky", "bg-lilac", "bg-b-grey"];

/** Direction B, "Index Tabs": a binder of documents; each source is a coloured, numbered divider. */
export default function PageB({ demoKey }: { demoKey: string | null }) {
  const asked = useAsk(demoKey ?? "");
  const [question, setQuestion] = useState("");
  const live = demoKey !== null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void asked.ask(question);
  };
  const pick = (q: string) => {
    setQuestion(q);
    void asked.ask(q);
  };

  return (
    <div className="dir-b min-h-screen bg-white text-b-ink">
      <div className="mx-auto max-w-[84rem] px-5 sm:px-8 lg:px-12">
        <header className="flex items-center justify-between gap-4 py-5">
          <Link href="/" className="flex items-center gap-2.5 text-[1.25rem] font-bold font-stretch-[112%]">
            <LogoMark className="size-7" markClass="fill-ultra" />
            PageCite
          </Link>
          <nav aria-label="Site" className="flex gap-5 text-[0.9375rem] font-medium sm:gap-7">
            <a href="#how" className="underline-offset-4 hover:underline">
              How it's built
            </a>
            <a href={REPO_URL} className="underline-offset-4 hover:underline">
              GitHub
            </a>
          </nav>
        </header>

        <main className="pb-20">
          <section className="pt-10 lg:pt-16">
            <h1 className="max-w-[22ch] text-[2.125rem] font-[780] leading-[1.0] tracking-[-0.02em] font-stretch-[125%] sm:text-[3.25rem] lg:text-[4.25rem]">
              {STATEMENT}
            </h1>
            <p className="mt-6 max-w-[54ch] text-[1.1875rem] leading-[1.55] text-b-muted">{WHO}</p>
          </section>

          <section
            aria-label="Live demo"
            className="mt-12 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_18rem] lg:grid-rows-[auto_1fr]"
          >
            <div className="border-2 border-b-ink p-5 sm:p-7 lg:border-b-0">
              <h2 className="text-[1.0625rem] font-bold">Try it on the sample set</h2>
              {!live ? (
                <p className="mt-3 text-[0.9375rem] leading-relaxed text-b-muted">
                  {NO_DEMO}{" "}
                  <Link href="/console" className="font-semibold text-ultra underline underline-offset-4">
                    Open the console
                  </Link>
                </p>
              ) : (
                <>
                  <form onSubmit={submit} className="mt-4 flex gap-2">
                    <label className="sr-only" htmlFor="question-b">
                      Your question
                    </label>
                    <input
                      id="question-b"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      maxLength={MAX_QUESTION}
                      placeholder="Ask a question about the sample documents"
                      className="min-w-0 flex-1 border-2 border-b-ink bg-white px-3.5 py-3 text-base placeholder:text-b-muted"
                    />
                    <button
                      type="submit"
                      disabled={asked.busy || !question.trim()}
                      className="bg-ultra px-6 font-bold text-white disabled:opacity-45"
                    >
                      {asked.busy ? "Answering…" : "Ask"}
                    </button>
                  </form>
                  {question.length > MAX_QUESTION - 100 && (
                    <p className="mt-1.5 text-sm tabular-nums text-b-muted">
                      {question.length} of {MAX_QUESTION} characters
                    </p>
                  )}
                  <p className="mt-4 text-[0.8125rem] leading-relaxed text-b-muted">{SAMPLE_NOTE}</p>
                </>
              )}
              <p role="status" className="sr-only">
                {statusText(asked)}
              </p>
            </div>

            {live && (
              <ul
                aria-label="Example questions"
                className="mt-4 flex flex-col gap-1.5 lg:row-span-2 lg:mt-6"
              >
                {EXAMPLES.map((ex, i) => (
                  <li key={ex.question}>
                    <button
                      type="button"
                      disabled={asked.busy}
                      onClick={() => pick(ex.question)}
                      className={`w-full border-2 border-b-ink px-4 py-3 text-left text-[0.9375rem] font-semibold leading-snug disabled:opacity-60 lg:-ml-[2px] lg:rounded-r-[3px] lg:border-l-0 motion-safe:transition-transform lg:hover:translate-x-1 ${EXAMPLE_TABS[i]}`}
                    >
                      {ex.question}
                      {ex.hint && <span className="mt-1 block text-[0.8125rem] font-normal">{ex.hint}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-4 border-2 border-b-ink p-5 sm:p-7 lg:mt-0 lg:border-t-0 lg:pt-0">
              {asked.question ? (
                <AnswerB asked={asked} />
              ) : (
                <p className="border-t-2 border-dashed border-b-grey pt-5 text-[0.9375rem] text-b-muted">
                  Pick a question or type your own. Each source appears as a numbered tab you can open at its page.
                </p>
              )}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

function AnswerB({ asked }: { asked: Asked }) {
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const byN = new Map((asked.citations ?? []).map((c) => [c.n, c]));
  const on = (n: number) => () => setActive(n);
  const off = (n: number) => () => setActive((cur) => (cur === n ? null : cur));
  const sources = asked.citations ?? [];

  return (
    <div aria-label="Answer" role="region" className="border-t-2 border-b-ink pt-5">
      <p className="text-[0.9375rem] font-semibold text-b-muted">{asked.question}</p>
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          {asked.abstained && !asked.busy ? (
            <div className="max-w-[60ch]">
              <p className="text-[1.375rem] font-bold font-stretch-[112%]">Not found in the documents.</p>
              <div className="relative mt-5 ml-9 bg-b-grey px-4 py-3">
                <span aria-hidden="true" className="absolute -left-9 top-0 grid h-10 w-9 place-items-center rounded-l-[3px] bg-b-grey font-bold text-b-muted">
                  0
                </span>
                <p className="font-bold">No source in these documents</p>
                <p className="mt-1 text-[0.9375rem] leading-relaxed text-b-muted">{ABSTAIN_HELP}</p>
              </div>
            </div>
          ) : (
            (asked.answer || asked.busy) && (
              <div aria-busy={asked.busy} className="max-w-[64ch] whitespace-pre-wrap wrap-anywhere text-[1.1875rem] leading-[1.65]">
                {claims(asked.answer).map((claim, i) => (
                  <span
                    key={i}
                    data-active={active !== null && claim.cites.includes(active)}
                    className="decoration-ultra decoration-2 underline-offset-[5px] data-[active=true]:underline"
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
                              className={`mx-0.5 inline-grid h-[1.4em] min-w-[1.5em] place-items-center rounded-t-[3px] border-b-2 border-b-ink px-1 align-[0.1em] text-[0.72em] font-bold leading-none data-[active=true]:bg-ultra data-[active=true]:text-white ${tab(n)}`}
                            >
                              {n}
                            </button>
                          ) : (
                            <span key={`${j}-${k}`} className="mx-0.5 text-[0.72em] text-b-muted">
                              {n}
                            </span>
                          );
                        })
                      ),
                    )}
                  </span>
                ))}
                {asked.busy && <span aria-hidden="true" className="caret-b ml-1 inline-block h-[1em] w-[0.55ch] bg-ultra align-[-0.12em]" />}
              </div>
            )
          )}
          {asked.error && <ErrorB error={asked.error} />}
        </div>

        {sources.length > 0 && (
          <div>
            <h2 id={`${id}-sources`} className="text-sm font-bold text-b-muted">
              Sources
            </h2>
            <ol aria-labelledby={`${id}-sources`} className="mt-3 space-y-3">
              {sources.map((c) => (
                <Divider key={c.n} c={c} active={active === c.n} onEnter={on(c.n)} onLeave={off(c.n)} open={asked.open} />
              ))}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}

function Divider({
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
    <li
      data-active={active}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      className="group relative ml-9 border-2 border-b-ink bg-white px-4 py-3 motion-safe:transition-transform data-[active=true]:border-ultra motion-safe:data-[active=true]:-translate-x-1"
    >
      <span
        aria-hidden="true"
        className={`absolute -left-[38px] -top-[2px] grid h-10 w-9 place-items-center rounded-l-[3px] border-2 border-r-0 border-b-ink font-bold group-data-[active=true]:border-ultra group-data-[active=true]:bg-ultra group-data-[active=true]:text-white ${tab(c.n)}`}
      >
        {c.n}
      </span>
      <p className="wrap-anywhere text-[0.9375rem] font-bold leading-snug">{c.title}</p>
      <p className="text-sm text-b-muted">{pages(c)}</p>
      {c.quote && (
        <blockquote className="mt-2 wrap-anywhere border-l-2 border-b-grey pl-3 text-[0.9375rem] leading-[1.55] text-b-ink">
          {c.quote}
        </blockquote>
      )}
      <button
        type="button"
        onClick={() => void open(c)}
        onFocus={onEnter}
        onBlur={onLeave}
        className="mt-2 text-sm font-bold text-ultra underline underline-offset-4"
      >
        Open page {c.page}
      </button>
    </li>
  );
}

function ErrorB({ error }: { error: AskError }) {
  return (
    <div role="alert" className="mt-4 max-w-[64ch] border-l-4 border-signal py-2 pl-4">
      <p className="font-bold text-signal">{errorTitle(error)}</p>
      <p className="mt-1 text-[0.9375rem] leading-relaxed">{error.message}</p>
      {(error.code || error.requestId) && (
        <p className="mt-2 text-[0.8125rem] text-b-muted">
          {error.code && <>Code {error.code}</>}
          {error.code && error.requestId && ", "}
          {error.requestId && <>request {error.requestId}</>}
        </p>
      )}
    </div>
  );
}
