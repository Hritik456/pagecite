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

const CITED = sse([
  ["token", { text: "The Bank Rate is 5.75 per cent [1]. It applies with immediate effect [2]." }],
  ["citations", { abstained: false, citations: [
    { n: 1, document_id: 7, title: "Penal interest on CRR and SLR shortfall – Change in Bank Rate", page: 1, page_to: 1,
      quote: "…the Bank Rate is revised upwards by 25 basis points from 5.50 per cent to 5.75 per cent…" },
    { n: 2, document_id: 8, title: "Liquidity Adjustment Facility – Change in rates", page: 2, page_to: 3,
      quote: "…with immediate effect…" },
  ] }],
]);
const ABSTAINED = sse([["token", { text: "Not found in the documents." }], ["citations", { abstained: true, citations: [] }]]);

async function mockDemo(page: Page, ask?: (route: Route) => Promise<void>) {
  await page.route("**/config.json", (r) => r.fulfill({ json: { demoKey: "pca_e2e_demo_key_not_real_000000000000" } }));
  await page.route("**/api/health", (r) => r.fulfill({ json: { status: "ok", sha: "e2e", providers: "openai" } }));
  if (ask) await page.route("**/api/ask", ask);
}

const stream = (body: string) => (r: Route) => r.fulfill({ status: 200, contentType: "text/event-stream", body });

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

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "no horizontal overflow").toBeLessThanOrEqual(0);
}

const underline = (page: Page, nth = 0) =>
  page.locator("[data-claim]").filter({ has: page.locator("button") }).nth(nth)
    .evaluate((el) => getComputedStyle(el).textDecorationLine);

// --- @smoke: mocked API, no stack needed (CI) -------------------------------------------------------

test("@smoke demo mode shows Ask only: no key field, no upload, no replay", async ({ page }) => {
  await mockDemo(page);
  await page.goto("/");
  await expect(page.getByPlaceholder(/Ask a question/)).toBeVisible();
  await expect(page.getByText(/Tenant key/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Upload/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Replay|Dead letters/ })).toHaveCount(0);
  await expect(page.getByText("FAKE PROVIDERS")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /console/i })).toHaveCount(0);
});

test("@smoke demo mode hides the console at /console", async ({ page }) => {
  await mockDemo(page);
  await page.goto("/console");
  await expect(page.getByRole("heading", { name: /console isn't available/ })).toBeVisible();
  await expect(page.getByPlaceholder("pc_...")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to PageCite" }).click();
  await expect(page.getByPlaceholder(/Ask a question/)).toBeVisible();
});

test("@smoke without a demo key the public page points to the console", async ({ page }) => {
  await page.route("**/config.json", (r) => r.fulfill({ json: { demoKey: "" } }));
  await page.route("**/api/health", (r) => r.fulfill({ json: { status: "ok", providers: "openai" } }));
  await page.goto("/");
  await page.getByRole("link", { name: "Open the console" }).click();
  await expect(page.getByPlaceholder("pc_...")).toBeVisible();
});

for (const [status, code, message, title] of [
  [429, "RATE_LIMITED", "Too many questions from your network. Please wait 24 seconds and try again.", "Too many questions"],
  [429, "DEMO_LIMIT_REACHED", "The demo has reached today's question limit. Please try again tomorrow.", "today's questions"],
  [403, "FORBIDDEN_FOR_KEY", "this key can only ask questions", "can't do that"],
  [422, "QUESTION_TOO_LONG", "questions are limited to 500 characters", "too long"],
  [503, "INDEX_UNAVAILABLE", "the search index is unavailable; try again later", "busy"],
] as const) {
  test(`@smoke the ${status} ${code} message renders`, async ({ page }) => {
    await mockDemo(page, (r) =>
      r.fulfill({ status, json: { error: { code, message, request_id: "e2e" } }, headers: { "Retry-After": "24" } }),
    );
    await page.goto("/");
    await askQuestion(page, "What is the repo rate?");
    await expect(page.getByRole("alert")).toContainText(message);
    await expect(page.getByRole("alert")).toContainText(title);
  });
}

test("@smoke an example question asks in one click and the answer is cited", async ({ page }) => {
  let asked = "";
  await mockDemo(page, async (r) => {
    asked = (r.request().postDataJSON() as { question: string }).question;
    await stream(CITED)(r);
  });
  await page.goto("/");
  await page.getByRole("button", { name: /new Bank Rate/ }).click();
  await expect(page.getByRole("status")).toHaveText(/Answer ready, 2 sources/);
  expect(asked).toMatch(/new Bank Rate/);
  await expect(page.locator("[data-source='1']")).toContainText("5.50 per cent to 5.75 per cent");
  await expect(page.locator("[data-source='1']")).toContainText("Page 1");
  await expect(page.locator("[data-source='2']")).toContainText("Pages 2–3");
});

test("@smoke the refusal example shows the abstained state", async ({ page }) => {
  await mockDemo(page, stream(ABSTAINED));
  await page.goto("/");
  await page.getByRole("button", { name: /deposit insurance/ }).click();
  await expect(page.locator("[data-abstained]")).toContainText("No source in these documents");
  await expect(page.getByRole("status")).toHaveText("Not found in the documents.");
  await expect(page.getByRole("heading", { name: "Sources" })).toHaveCount(0);
});

test("@smoke a marker and its card highlight each other; the claim is underlined only while linked", async ({ page }) => {
  await mockDemo(page, stream(CITED));
  await page.goto("/");
  await askQuestion(page, "bank rate?");
  const marker = page.locator("main button", { hasText: /^1$/ });
  const card = page.locator("[data-source='1']");
  await expect(card).toBeVisible();
  expect(await underline(page)).toBe("none"); // at rest
  await marker.hover();
  await expect(card).toHaveAttribute("data-active", "true");
  expect(await underline(page)).toBe("underline");
  await page.mouse.move(0, 0);
  await expect(card).toHaveAttribute("data-active", "false");
  expect(await underline(page)).toBe("none");
  await card.getByRole("button", { name: /Open page 1/ }).focus(); // the reverse, by keyboard
  await expect(marker).toHaveAttribute("data-active", "true");
  expect(await underline(page)).toBe("underline");
});

test("@smoke while answering, Ask and the examples are disabled", async ({ page }) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  await mockDemo(page, async (r) => {
    await gate;
    await stream(CITED)(r);
  });
  await page.goto("/");
  await page.getByRole("button", { name: /new Bank Rate/ }).click();
  await expect(page.getByRole("button", { name: "Answering…" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /deposit insurance/ })).toBeDisabled();
  release();
  await expect(page.getByRole("status")).toHaveText(/Answer ready/);
});

test("@smoke a hostile answer, title and quote render as text (XSS)", async ({ page }) => {
  await mockDemo(page, stream(sse([
    ["token", { text: XSS_ANSWER }],
    ["citations", { abstained: false, citations: [
      { n: 1, document_id: 1, title: '<img src=x onerror="window.__pwned=4">', page: 2, page_to: 2,
        quote: '<script>window.__pwned=5</script><img src=x onerror="window.__pwned=6">' },
    ] }],
  ])));
  await page.goto("/");
  await askQuestion(page, "xss?");
  await expect(page.locator("main")).toContainText("<script>window.__pwned = 1</script>");
  await expect(page.locator("main")).toContainText('<img src=x onerror="window.__pwned=4">');
  await expect(page.locator("main")).toContainText("<script>window.__pwned=5</script>");
  await noInjection(page);
});

test("@smoke a very long answer on a phone has no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const long = Array.from({ length: 300 }, (_, i) => `word${i} ${i % 40 === 0 ? "supercalifragilisticexpialidocious".repeat(4) : ""}`).join(" ");
  await mockDemo(page, stream(sse([["token", { text: `${long} [1]` }], ["citations", { abstained: false, citations: [
    { n: 1, document_id: 1, title: "13726_NT28158529C66B538494B850E025B99189148", page: 1, page_to: 1, quote: "x".repeat(400) },
  ] }]])));
  await page.goto("/");
  await noOverflow(page);
  await askQuestion(page, "long?");
  await expect(page.locator("main")).toContainText("word299");
  await noOverflow(page);
});

test("@smoke on a 390x844 phone the question box is on the first screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockDemo(page);
  await page.goto("/");
  const box = await page.getByPlaceholder(/Ask a question/).boundingBox();
  expect(box && box.y + box.height).toBeLessThanOrEqual(844);
});

test("@smoke palette contrast: every text-on-colour pair meets WCAG AA (4.5:1)", async ({ page }) => {
  await mockDemo(page);
  await page.goto("/");
  const ratios = await page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const hex = (name: string) => css.getPropertyValue(`--color-${name}`).trim() || name;
    const lum = (h: string) => {
      const n = h.replace("#", "");
      const c = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
        .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(hex(a)), lum(hex(b))].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const pairs: [string, string][] = [];
    for (const bg of ["sage", "sky", "lilac", "straw", "mist", "#ffffff"]) {
      for (const fg of ["ink", "muted"]) pairs.push([fg, bg]);
    }
    pairs.push(["#ffffff", "ultra"], ["ultra", "#ffffff"], ["signal", "#ffffff"], ["off-ink", "#ffffff"], ["muted", "mist"]);
    return pairs.map(([fg, bg]) => ({ pair: `${fg} on ${bg}`, ratio: Math.round(ratio(fg, bg) * 100) / 100 }));
  });
  const failing = ratios.filter((r) => r.ratio < 4.5);
  expect(failing, JSON.stringify(ratios)).toEqual([]);
});

test("@smoke accessibility (mocked): no serious or critical axe violations on the public page and an answer", async ({ page }) => {
  await mockDemo(page, stream(CITED));
  await page.goto("/");
  await expectNoSeriousAxe(page);
  await askQuestion(page, "bank rate?");
  await expect(page.getByRole("status")).toHaveText(/Answer ready/);
  await expectNoSeriousAxe(page);
});

async function expectNoSeriousAxe(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  console.log(`axe ${page.url()}: ${results.violations.length} violations, serious/critical: ${serious.map((v) => v.id).join(", ") || "none"}`);
  expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

// --- full: the running FAKE stack through Caddy (CSP on) -----------------------------------------------

test.describe("fake stack", () => {
  test.skip(!state, "run scripts/e2e_fixture.py setup first (fake stack)");

  test("FAKE PROVIDERS banner, and the CSP header is served", async ({ page }) => {
    const resp = await page.goto("/");
    expect(resp?.headers()["content-security-policy"]).toContain("default-src 'self'");
    await expect(page.getByText("FAKE PROVIDERS")).toBeVisible();
  });

  test("upload -> live status -> INDEXED", async ({ page }) => {
    await page.goto("/console");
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
    await page.goto("/console");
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
    await page.goto("/console");
    await page.getByPlaceholder("pc_...").fill(state.key);
    await page.getByRole("navigation").getByRole("button", { name: "Ask" }).click();
    await askQuestion(page, "leave policy [xss-probe]");
    await expect(page.locator("main")).toContainText("<script>window.__pwned = 1</script>", { timeout: 20_000 });
    await noInjection(page);
  });

  test("accessibility: no serious or critical axe violations (public page and console)", async ({ page }) => {
    await page.goto("/");
    await expectNoSeriousAxe(page);
    await page.goto("/console");
    await expectNoSeriousAxe(page);
  });
});
