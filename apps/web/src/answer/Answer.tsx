import { useId, useState, type FormEvent } from "react";
import type { Citation } from "../api";
import { PRIMARY, tabColour } from "../ui/tabs";
import { claims } from "./claims";
import { errorTitle, pages, statusText, type AskError, type Asked } from "./useAsk";

export const ABSTAIN_HELP =
  "None of the documents loaded here support an answer, so PageCite doesn't guess. Try different wording, or ask about something the documents cover.";

/** The question box. The placeholder starts "Ask a question" (the e2e suite finds it by that). */
export function QuestionForm({
  asked,
  question,
  setQuestion,
  maxLength,
  placeholder,
  id,
}: {
  asked: Asked;
  question: string;
  setQuestion: (q: string) => void;
  maxLength: number;
  placeholder: string;
  id: string;
}) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void asked.ask(question);
  };
  return (
    <>
      <form onSubmit={submit} className="flex gap-2">
        <label className="sr-only" htmlFor={id}>
          Your question
        </label>
        <input
          id={id}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={maxLength}
          placeholder={placeholder}
          className="min-w-0 flex-1 border-2 border-ink bg-white px-3.5 py-3 text-base placeholder:text-muted"
        />
        <button type="submit" disabled={asked.busy || !question.trim()} className={PRIMARY}>
          {asked.busy ? "Answering…" : "Ask"}
        </button>
      </form>
      {question.length > maxLength - 100 && (
        <p className="mt-1.5 text-sm tabular-nums text-muted">
          {question.length} of {maxLength} characters
        </p>
      )}
      <p role="status" className="sr-only">
        {statusText(asked)}
      </p>
    </>
  );
}

/** The answer, its numbered source dividers, and the abstained and error states. All text nodes. */
export function Answer({ asked }: { asked: Asked }) {
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const byN = new Map((asked.citations ?? []).map((c) => [c.n, c]));
  const on = (n: number) => () => setActive(n);
  const off = (n: number) => () => setActive((cur) => (cur === n ? null : cur));
  const sources = asked.citations ?? [];
  const abstained = asked.abstained && !asked.busy;

  return (
    <section aria-label="Answer" className="border-t-2 border-ink pt-5">
      <p className="text-[0.9375rem] font-semibold text-muted">{asked.question}</p>
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          {abstained ? (
            <Abstained />
          ) : (
            (asked.answer || asked.busy) && (
              <div
                aria-busy={asked.busy}
                className="max-w-[64ch] whitespace-pre-wrap wrap-anywhere text-[1.1875rem] leading-[1.65]"
              >
                {claims(asked.answer).map((claim, i) => (
                  <span
                    key={i}
                    data-claim=""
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
                              className={`mx-0.5 inline-grid h-[1.4em] min-w-[1.5em] place-items-center rounded-t-[3px] border-b-2 border-ink px-1 align-[0.1em] text-[0.72em] font-bold leading-none no-underline data-[active=true]:bg-ultra data-[active=true]:text-white ${tabColour(n)}`}
                            >
                              {n}
                            </button>
                          ) : (
                            <span key={`${j}-${k}`} className="mx-0.5 text-[0.72em] text-muted">
                              {n}
                            </span>
                          );
                        })
                      ),
                    )}
                  </span>
                ))}
                {asked.busy && (
                  <span aria-hidden="true" className="caret ml-1 inline-block h-[1em] w-[0.55ch] bg-ultra align-[-0.12em]" />
                )}
              </div>
            )
          )}
          {asked.error && <ErrorNote error={asked.error} />}
        </div>

        {sources.length > 0 && !abstained && (
          <div>
            <h2 id={`${id}-sources`} className="text-sm font-bold text-muted">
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
    </section>
  );
}

function Abstained() {
  return (
    <div className="max-w-[60ch]" data-abstained="">
      <p className="text-[1.375rem] font-bold font-stretch-[112%]">Not found in the documents.</p>
      <div className="relative mt-5 ml-9 border-2 border-mist bg-mist px-4 py-3">
        <span
          aria-hidden="true"
          className="absolute -left-[38px] -top-[2px] grid h-10 w-9 place-items-center rounded-l-[3px] border-2 border-r-0 border-mist bg-mist font-bold text-muted"
        >
          0
        </span>
        <p className="font-bold">No source in these documents</p>
        <p className="mt-1 text-[0.9375rem] leading-relaxed text-muted">{ABSTAIN_HELP}</p>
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
      data-source={c.n}
      data-active={active}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      className="group relative ml-9 border-2 border-ink bg-white px-4 py-3 motion-safe:transition-transform data-[active=true]:border-ultra motion-safe:data-[active=true]:-translate-x-1"
    >
      <span
        aria-hidden="true"
        className={`absolute -left-[38px] -top-[2px] grid h-10 w-9 place-items-center rounded-l-[3px] border-2 border-r-0 border-ink font-bold group-data-[active=true]:border-ultra group-data-[active=true]:bg-ultra group-data-[active=true]:text-white ${tabColour(c.n)}`}
      >
        {c.n}
      </span>
      <p className="wrap-anywhere text-[0.9375rem] font-bold leading-snug">{c.title}</p>
      <p className="text-sm text-muted">{pages(c)}</p>
      {c.quote && (
        <blockquote className="mt-2 wrap-anywhere border-l-2 border-mist pl-3 text-[0.9375rem] leading-[1.55]">
          {c.quote}
        </blockquote>
      )}
      <button
        type="button"
        onClick={() => void open(c)}
        onFocus={onEnter}
        onBlur={onLeave}
        aria-label={`Open page ${c.page} of ${c.title}`}
        className="mt-2 text-sm font-bold text-ultra underline underline-offset-4"
      >
        Open page {c.page}
      </button>
    </li>
  );
}

export function ErrorNote({ error }: { error: AskError }) {
  return (
    <div role="alert" className="mt-4 max-w-[64ch] border-l-4 border-signal py-2 pl-4">
      <p className="font-bold text-signal">{errorTitle(error)}</p>
      <p className="mt-1 text-[0.9375rem] leading-relaxed">{error.message}</p>
      {(error.code || error.requestId) && (
        <p className="mt-2 text-[0.8125rem] text-muted">
          {error.code && <>Code {error.code}</>}
          {error.code && error.requestId && ", "}
          {error.requestId && <>request {error.requestId}</>}
        </p>
      )}
    </div>
  );
}
