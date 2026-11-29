import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Demo from "./Demo";
import "./index.css";

// /config.json comes from Caddy (DEMO_ASK_KEY in the server's .env). With a key: the ask-only public demo.
// Without one (dev, or a server not configured yet): the full console, where you paste your own key.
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
    <div role="alert" className="bg-amber-400 px-4 py-2 text-center text-sm font-bold text-black">
      FAKE PROVIDERS: answers and embeddings are test fakes, not OpenAI
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
Promise.all([demoKey(), providers()]).then(([key, provider]) =>
  root.render(
    <StrictMode>
      {provider === "fake" && <FakeBanner />}
      {key ? <Demo demoKey={key} /> : <App />}
    </StrictMode>,
  ),
);
