import { test, expect, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Screenshots for docs/screenshots (P5D), on the running FAKE stack through Caddy (CSP on):
//   uv run python scripts/shots_fixture.py setup && npx playwright test --grep @shots && ... teardown
// /config.json is routed to the shots tenant's ask-only key, so the public page runs its live demo
// against real retrieval with the fake answer model. Never run against prod.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.join(__dirname, ".shots.json");
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : null;
const OUT = path.join(__dirname, "..", "..", "..", "docs", "screenshots");
const SIZES = [
  { name: "1440", width: 1440, height: 900 },
  { name: "390", width: 390, height: 844 },
] as const;
const QUESTION = "What is the new Bank Rate after the October 2026 revision?";

async function demo(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route("**/config.json", (r) => r.fulfill({ json: { demoKey: state.askKey } }));
  return errors;
}

test.describe("@shots checkpoint directions", () => {
  test.skip(!state, "run scripts/shots_fixture.py setup first (fake stack)");

  for (const dir of ["a", "b"] as const) {
    for (const size of SIZES) {
      test(`direction ${dir} at ${size.name}`, async ({ page }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        const errors = await demo(page);
        await page.goto(`/?direction=${dir}`);
        await expect(page.getByPlaceholder(/Ask a question/)).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: path.join(OUT, `direction-${dir}`, `home-${size.name}.png`) });

        await page.getByRole("button", { name: QUESTION }).click();
        await expect(page.getByRole("status")).toHaveText(/Answer ready/, { timeout: 20_000 });
        const marker = page.locator("main button", { hasText: /^1$/ }).first();
        await marker.scrollIntoViewIfNeeded();
        await marker.hover(); // shows the claim and its source linked
        await page.screenshot({ path: path.join(OUT, `direction-${dir}`, `answered-${size.name}.png`), fullPage: true });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, "no horizontal overflow").toBeLessThanOrEqual(0);
        expect(errors).toEqual([]);
      });
    }
  }
});
