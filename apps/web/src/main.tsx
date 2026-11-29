import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Console from "./console/Console";
import PublicPage from "./public/PublicPage";
import { Link, usePath } from "./route";
import { SiteHeader } from "./ui/Site";
import "./index.css";

// /config.json comes from Caddy (DEMO_ASK_KEY in the server's .env). With a key: the public page's live
// demo works and the console is hidden. Without one (dev, or a server not configured yet): the public
// page says the demo is not set up, and /console is the full console where you paste your own key.
async function demoKey(): Promise<string | null> {
  try {
    const res = await fetch("/config.json", { cache: "no-store" });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("application/json")) return null;
    const body = (await res.json()) as { demoKey?: unknown };
    return typeof body.demoKey === "string" && body.demoKey.trim() ? body.demoKey.trim() : null;
  } catch {
    return null;
  }
}

// PROVIDERS=fake (dev stack for tests, docker-compose.fake.yml): answers are not real, so say so loudly.
async function providers(): Promise<string | null> {
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    const body = (await res.json()) as { providers?: unknown };
    return typeof body.providers === "string" ? body.providers : null;
  } catch {
    return null;
  }
}

function FakeBanner() {
  return (
    <div role="alert" className="border-b-4 border-ink bg-amber-400 px-4 py-2.5 text-center text-sm font-bold text-black">
      FAKE PROVIDERS: answers and embeddings are test fakes, not OpenAI
    </div>
  );
}

function ConsoleUnavailable() {
  return (
    <div className="mx-auto max-w-[84rem] px-5 sm:px-8 lg:px-12">
      <SiteHeader />
      <main className="max-w-2xl py-12">
        <h1 className="text-[1.75rem] font-[780] leading-tight font-stretch-[125%]">
          The console isn't available on the public demo
        </h1>
        <p className="mt-3 leading-relaxed text-muted">
          It needs a workspace key, and this server only runs the ask-only demo.{" "}
          <Link href="/" className="font-semibold text-ultra underline underline-offset-4">
            Back to PageCite
          </Link>
        </p>
      </main>
    </div>
  );
}

function Shell({ demo, fake }: { demo: string | null; fake: boolean }) {
  const path = usePath();
  const onConsole = path.replace(/\/+$/, "") === "/console";
  return (
    <>
      {fake && <FakeBanner />}
      {onConsole ? demo ? <ConsoleUnavailable /> : <Console /> : <PublicPage demoKey={demo} />}
    </>
  );
}

const root = createRoot(document.getElementById("root")!);
Promise.all([demoKey(), providers()]).then(([key, provider]) =>
  root.render(
    <StrictMode>
      <Shell demo={key} fake={provider === "fake"} />
    </StrictMode>,
  ),
);
