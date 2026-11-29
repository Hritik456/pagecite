import { useState } from "react";
import { Answer, QuestionForm } from "../answer/Answer";
import { useAsk } from "../answer/useAsk";
import { Link } from "../route";
import { Filed, SiteFooter, SiteHeader } from "../ui/Site";
import { AUDIENCES, BENEFITS, EXAMPLES, NO_DEMO, SAMPLE_NOTE, STATEMENT, WHO } from "./copy";
import { Measured, Pipeline, Stack } from "./HowBuilt";

const MAX_QUESTION = 500; // the demo key's limit (the API answers 422 above it)
/** Example tabs: three colours, and grey for the one the documents don't cover. */
const EXAMPLE_TABS = ["bg-sage", "bg-sky", "bg-lilac", "bg-mist"];

/** The public page: what PageCite is, a live demo near the top, who it's for, and how it's built. */
export default function PublicPage({ demoKey }: { demoKey: string | null }) {
  const asked = useAsk(demoKey ?? "");
  const [question, setQuestion] = useState("");
  const live = demoKey !== null;
  const pick = (q: string) => {
    setQuestion(q);
    void asked.ask(q);
  };

  return (
    <div className="mx-auto max-w-[84rem] px-5 sm:px-8 lg:px-12">
      <SiteHeader>
        <a href="#how" className="underline-offset-4 hover:underline">
          How it's built
        </a>
      </SiteHeader>

      <main>
        <section className="pt-4 sm:pt-10 lg:pt-14">
          <h1 className="max-w-[22ch] text-[1.75rem] font-[780] leading-[1.02] tracking-[-0.02em] font-stretch-[125%] sm:text-[3.25rem] lg:text-[4.25rem]">
            {STATEMENT}
          </h1>
          <p className="mt-4 max-w-[54ch] text-base leading-[1.55] text-muted sm:mt-6 sm:text-[1.1875rem]">{WHO}</p>
        </section>

        <section
          aria-labelledby="demo-title"
          className="mt-6 grid grid-cols-[minmax(0,1fr)] sm:mt-10 lg:mt-12 lg:grid-cols-[minmax(0,1fr)_18rem] lg:grid-rows-[auto_1fr]"
        >
          <div className="border-2 border-ink p-4 sm:p-7 lg:border-b-0">
            <h2 id="demo-title" className="text-[1.0625rem] font-bold">
              Try it on the sample set
            </h2>
            {live ? (
              <div className="mt-3 sm:mt-4">
                <QuestionForm
                  asked={asked}
                  question={question}
                  setQuestion={setQuestion}
                  maxLength={MAX_QUESTION}
                  placeholder="Ask a question about the sample documents"
                  id="question"
                />
                <p className="mt-3 text-[0.8125rem] leading-relaxed text-muted">{SAMPLE_NOTE}</p>
              </div>
            ) : (
              <p className="mt-3 text-[0.9375rem] leading-relaxed text-muted">
                {NO_DEMO}{" "}
                <Link href="/console" className="font-semibold text-ultra underline underline-offset-4">
                  Open the console
                </Link>
              </p>
            )}
          </div>

          {live && (
            <ul aria-label="Example questions" className="mt-3 flex flex-col gap-1.5 lg:row-span-2 lg:mt-6">
              {EXAMPLES.map((ex, i) => (
                <li key={ex.question}>
                  <button
                    type="button"
                    disabled={asked.busy}
                    onClick={() => pick(ex.question)}
                    className={`w-full border-2 border-ink px-4 py-3 text-left text-[0.9375rem] font-semibold leading-snug disabled:cursor-not-allowed disabled:border-off-line disabled:text-off-ink lg:-ml-[2px] lg:rounded-r-[3px] lg:border-l-0 motion-safe:transition-transform lg:enabled:hover:translate-x-1 ${EXAMPLE_TABS[i]}`}
                  >
                    {ex.question}
                    {ex.hint && <span className="mt-1 block text-[0.8125rem] font-normal">{ex.hint}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-3 border-2 border-ink p-4 sm:p-7 lg:mt-0 lg:border-t-0 lg:pt-0">
            {asked.question ? (
              <Answer asked={asked} />
            ) : (
              <p className="border-t-2 border-dashed border-off-line pt-5 text-[0.9375rem] text-muted">
                Pick a question or type your own. Each source appears as a numbered tab you can open at its page.
              </p>
            )}
          </div>
        </section>

        <Filed tab="Who it's for">
          <ul className="grid gap-6 md:grid-cols-3">
            {AUDIENCES.map((a) => (
              <li key={a.who}>
                <p className="font-bold leading-snug">{a.who}</p>
                <p className="mt-1.5 leading-relaxed text-muted">{a.why}</p>
              </li>
            ))}
          </ul>
        </Filed>

        <Filed tab="Why it helps">
          <dl className="grid gap-x-10 gap-y-6 md:grid-cols-2">
            {BENEFITS.map((b) => (
              <div key={b.name}>
                <dt className="font-bold">{b.name}</dt>
                <dd className="mt-1.5 leading-relaxed text-muted">{b.text}</dd>
              </div>
            ))}
          </dl>
        </Filed>

        <Filed id="how" tab="How it's built">
          <p className="max-w-[68ch] leading-relaxed">
            Uploads never wait on parsing: files go straight to storage, and staged workers process them in the
            background. Answers come from hybrid search over a derived index, and every number below was measured.
          </p>
          <div className="mt-6">
            <Pipeline />
          </div>
          <div className="mt-10 border-t-2 border-ink pt-8">
            <Measured />
          </div>
          <div className="mt-8">
            <Stack />
          </div>
        </Filed>
      </main>

      <SiteFooter />
    </div>
  );
}
