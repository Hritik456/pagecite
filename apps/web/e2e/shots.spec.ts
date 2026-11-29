import { test, expect, type Page, type Route } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Screenshots for docs/screenshots and the README (P5D), on the running FAKE stack through Caddy (CSP on):
//   uv run python scripts/shots_fixture.py setup
//   SHOTS=1 npx playwright test --grep @shots
//   uv run python scripts/shots_fixture.py teardown
// The public page runs its live demo with the shots tenant's ask-only key (routed into /config.json):
// real retrieval over 12 sample circulars under their readable titles, with the FAKE answer model.
// "abstained" and "error" use mocked /ask responses (the fake model rarely abstains). These get replaced
// with real answers from the live site after deploy. Never run against prod.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.join(__dirname, ".shots.json");
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : null;
const OUT = path.join(__dirname, "..", "..", "..", "docs", "screenshots");
const SAMPLES = path.join(__dirname, "..", "..", "..", "samples");
const SIZES = [
  { name: "1440", width: 1440, height: 900 },
  { name: "390", width: 390, height: 844 },
] as const;
const QUESTION = "What minimum share of the required CRR must banks hold each day?"; // cites the right circular even with fake embeddings

function watch(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().startsWith("Failed to load resource: the server responded")) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

async function demo(page: Page, ask?: (r: Route) => Promise<void>) {
  await page.route("**/config.json", (r) => r.fulfill({ json: { demoKey: state.askKey } }));
  if (ask) await page.route("**/api/ask", ask);
}

const shot = (name: string, size: string) => path.join(OUT, `${name}-${size}.png`);
const binder = (page: Page) => page.locator("section[aria-labelledby='demo-title']");

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "no horizontal overflow").toBeLessThanOrEqual(0);
}

test.describe("@shots final screenshots", () => {
  test.skip(!state, "run scripts/shots_fixture.py setup first (fake stack)");

  for (const size of SIZES) {
    test(`public page and answer at ${size.name}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      const errors = watch(page);
      await demo(page);
      await page.goto("/");
      const input = page.getByPlaceholder(/Ask a question/);
      await expect(input).toBeVisible();
      const box = await input.boundingBox();
      expect(box && box.y + box.height, "question box on the first screen, banner included").toBeLessThanOrEqual(size.height);
      await settle(page);
      await page.screenshot({ path: shot("home", size.name) });
      if (size.name === "1440") await page.screenshot({ path: shot("page", size.name), fullPage: true });

      await page.getByRole("button", { name: QUESTION }).click();
      await expect(page.getByRole("status")).toHaveText(/Answer ready/, { timeout: 20_000 });
      await settle(page);
      await binder(page).screenshot({ path: shot("answered", size.name) }); // at rest: no underline
      if (size.name === "1440") {
        await page.locator("main button", { hasText: /^1$/ }).first().hover();
        await binder(page).screenshot({ path: shot("answered-linked", size.name) });
      }
      await noOverflow(page);
      expect(errors).toEqual([]);
    });

    test(`abstained and error states at ${size.name}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      const errors = watch(page);
      let mode: "abstain" | "error" = "abstain";
      await demo(page, (r) =>
        mode === "abstain"
          ? r.fulfill({
              status: 200,
              contentType: "text/event-stream",
              body:
                'event: token\ndata: {"text": "Not found in the documents."}\n\n' +
                'event: citations\ndata: {"citations": [], "abstained": true}\n\n',
            })
          : r.fulfill({
              status: 429,
              json: {
                error: {
                  code: "DEMO_LIMIT_REACHED",
                  message: "The demo has reached today's question limit. Please try again tomorrow.",
                  request_id: "3f9c2a7e1b",
                },
              },
            }),
      );
      await page.goto("/");
      await page.getByRole("button", { name: /deposit insurance/ }).click();
      await expect(page.locator("[data-abstained]")).toBeVisible();
      await settle(page);
      await binder(page).screenshot({ path: shot("abstained", size.name) });

      mode = "error";
      await page.getByRole("button", { name: /new Bank Rate/ }).click();
      await expect(binder(page).getByRole("alert")).toContainText("today's question limit"); // the FAKE banner is an alert too
      await settle(page);
      await binder(page).screenshot({ path: shot("error", size.name) });
      expect(errors).toEqual([]);
    });

    test(`console at ${size.name}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      const errors = watch(page);
      await page.goto("/console"); // the fake stack serves no demo key: the full console
      await page.getByPlaceholder("pc_...").fill(state.consoleKey); // its own empty tenant
      // Different files per size: a tenant may skip a file it already holds.
      const files = size.name === "1440"
        ? ["02-procurement-manual.pdf", "04-travel-rules.pdf", "05-scanned-notice.pdf"]
        : ["01-leave-policy.pdf", "03-data-retention.pdf", "06-circulars.pdf"];
      await page.locator("input[type=file]").setInputFiles(files.map((f) => path.join(SAMPLES, f)));
      await page.getByRole("button", { name: /^Upload 3 files/ }).click();
      await expect(page.getByText(/3 of 3 indexed/)).toBeVisible({ timeout: 120_000 });
      await settle(page);
      await page.screenshot({ path: shot("console", size.name), fullPage: true });
      await noOverflow(page);
      expect(errors).toEqual([]);
    });
  }
});
