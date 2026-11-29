import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page, type Route } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url)); // the web package is an ES module

// Every test fails on any console error (CSP violations included), page error or dialog (XSS).
const test = base.extend<{ watch: { errors: string[]; dialogs: string[] } }>({
  watch: [
    async ({ page }, use) => {
      const w = { errors: [] as string[], dialogs: [] as string[] };
      // Chrome logs every non-2xx response as "Failed to load resource"; the error-message tests mock
      // those on purpose. Everything else counts, CSP violations ("Refused to ...") included.
      page.on("console", (m) => {
        if (m.type() === "error" && !m.text().startsWith("Failed to load resource: the server responded")) {
          w.errors.push(m.text());
        }
      });
      page.on("pageerror", (e) => w.errors.push(String(e)));
      page.on("dialog", (d) => {
        w.dialogs.push(d.message());
        void d.dismiss();
      });
      await use(w);
      expect(w.dialogs, "no dialog may open (XSS)").toEqual([]);
      expect(w.errors, "no console errors, CSP violations included").toEqual([]);
    },
    { auto: true },
  ],
});

const STATE_FILE = path.join(__dirname, ".state.json");
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : null;
const XSS_ANSWER =
  '<script>window.__pwned = 1</script> <img src=x onerror="window.__pwned = 2"> ' +
  "See [this link](javascript:window.__pwned=3) [1].";

function sse(events: [string, unknown][]): string {
  return events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
}

async function mockDemo(page: Page, ask?: (route: Route) => Promise<void>) {
  await page.route("**/config.json", (r) => r.fulfill({ json: { demoKey: "pca_e2e_demo_key_not_real_000000000000" } }));
  await page.route("**/api/health", (r) => r.fulfill({ json: { status: "ok", sha: "e2e", providers: "openai" } }));
  if (ask) await page.route("**/api/ask", ask);
}

async function askQuestion(page: Page, question: string) {
  await page.getByPlaceholder(/Ask a question/).fill(question);
  await page.locator("form").getByRole("button", { name: "Ask", exact: true }).click();
}

async function noInjection(page: Page) {
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(page.locator("main img")).toHaveCount(0);
  await expect(page.locator("main script")).toHaveCount(0);
  await expect(page.locator("main a[href^='javascript']")).toHaveCount(0);
}

// --- @smoke: mocked API, no stack needed (CI) -------------------------------------------------------

test("@smoke demo mode shows Ask only: no key field, no upload, no replay", async ({ page }) => {
  await mockDemo(page);
  await page.goto("/");
  await expect(page.getByPlaceholder(/Ask a question/)).toBeVisible();
  await expect(page.getByText(/Tenant key/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Upload/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Replay|Dead letters/ })).toHaveCount(0);
  await expect(page.getByText("FAKE PROVIDERS")).toHaveCount(0);
});

for (const [status, code, message] of [
  [429, "RATE_LIMITED", "Too many questions from your network. Please wait 24 seconds and try again."],
  [429, "DEMO_LIMIT_REACHED", "The demo has reached today's question limit. Please try again tomorrow."],
  [403, "FORBIDDEN_FOR_KEY", "this key can only ask questions"],
  [422, "QUESTION_TOO_LONG", "questions are limited to 500 characters"],
] as const) {
  test(`@smoke the ${status} ${code} message renders`, async ({ page }) => {
    await mockDemo(page, (r) =>
      r.fulfill({ status, json: { error: { code, message, request_id: "e2e" } }, headers: { "Retry-After": "24" } }),
    );
    await page.goto("/");
    await askQuestion(page, "What is the repo rate?");
    await expect(page.getByRole("alert")).toContainText(message);
  });
}

test("@smoke a hostile answer and an HTML title render as text (XSS)", async ({ page }) => {
  await mockDemo(page, (r) =>
    r.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: sse([
        ["token", { text: XSS_ANSWER }],
        ["citations", { abstained: false, citations: [
          { n: 1, document_id: 1, title: '<img src=x onerror="window.__pwned=4">', page: 2, page_to: 2 },
        ] }],
      ]),
    }),
  );
  await page.goto("/");
  await askQuestion(page, "xss?");
  await expect(page.locator("main")).toContainText("<script>window.__pwned = 1</script>");
  await expect(page.locator("main")).toContainText('<img src=x onerror="window.__pwned=4">');
  await noInjection(page);
});

test("@smoke a very long answer on a phone has no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const long = Array.from({ length: 300 }, (_, i) => `word${i} ${i % 40 === 0 ? "supercalifragilisticexpialidocious".repeat(4) : ""}`).join(" ");
  await mockDemo(page, (r) =>
    r.fulfill({ status: 200, contentType: "text/event-stream",
      body: sse([["token", { text: `${long} [1]` }], ["citations", { abstained: false, citations: [] }]]) }),
  );
  await page.goto("/");
  await askQuestion(page, "long?");
  await expect(page.locator("main")).toContainText("word299");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

// --- full: the running FAKE stack through Caddy (CSP on) -----------------------------------------------

test.describe("fake stack", () => {
  test.skip(!state, "run scripts/e2e_fixture.py setup first (fake stack)");

  test("FAKE PROVIDERS banner, and the CSP header is served", async ({ page }) => {
    const resp = await page.goto("/");
    expect(resp?.headers()["content-security-policy"]).toContain("default-src 'self'");
    await expect(page.getByText("FAKE PROVIDERS")).toBeVisible();
  });

  test("upload -> live status -> INDEXED", async ({ page }) => {
    await page.goto("/");
    await page.getByPlaceholder("pc_...").fill(state.key);
    await page.locator("input[type=file]").setInputFiles(path.join(__dirname, "..", "..", "..", "samples", "01-leave-policy.pdf"));
    await page.getByRole("button", { name: /^Upload 1 file/ }).click();
    await expect(page.getByText("INDEXED").first()).toBeVisible({ timeout: 60_000 });
  });

  test("ask streams a cited answer; the chip opens the cited page", async ({ page }) => {
    // Headless Chromium has no PDF viewer (the PDF would download), so record where the app sends the tab.
    await page.addInitScript(() => {
      const w = window as unknown as { __opened: string[] };
      w.__opened = [];
      window.open = () =>
        ({ set opener(_v: unknown) {}, close() {}, location: { set href(u: string) { w.__opened.push(u); } } }) as unknown as Window;
    });
    await page.goto("/");
    await page.getByPlaceholder("pc_...").fill(state.key);
    await page.getByRole("navigation").getByRole("button", { name: "Ask" }).click(); // the Ask tab
    await askQuestion(page, "How many days of annual leave do employees get?");
    const chip = page.locator("main button", { hasText: /^\[?1\]?$/ }).first();
    await expect(chip).toBeVisible({ timeout: 20_000 });
    await chip.click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length)).toBe(1);
    const url = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened[0]);
    expect(url).toMatch(new RegExp(`^http://localhost:9000/.+/tenant/${state.tenantId}/batch/.+#page=[0-9]+$`));
  });

  test("XSS through the real backend: hostile answer + HTML filename title", async ({ page }) => {
    await page.goto("/");
    await page.getByPlaceholder("pc_...").fill(state.key);
    await page.getByRole("navigation").getByRole("button", { name: "Ask" }).click();
    await askQuestion(page, "leave policy [xss-probe]");
    await expect(page.locator("main")).toContainText("<script>window.__pwned = 1</script>", { timeout: 20_000 });
    await noInjection(page);
  });

  test("accessibility: no serious or critical axe violations", async ({ page }) => {
    await page.goto("/");
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    console.log(`axe: ${results.violations.length} violations, serious/critical: ${serious.map((v) => v.id).join(", ") || "none"}`);
    expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
