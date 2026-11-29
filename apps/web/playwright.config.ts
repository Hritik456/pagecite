import { defineConfig, devices } from "@playwright/test";

// E2E against the running FAKE stack through Caddy (CSP and every security header on):
//   docker compose -f docker-compose.yml -f docker-compose.fake.yml up -d
//   uv run python scripts/e2e_fixture.py setup && npx playwright test && uv run python scripts/e2e_fixture.py teardown
// `npm run e2e:smoke` (CI) runs only the specs tagged @smoke: they mock the API and need no stack.
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: 0,
  // @shots (docs/screenshots, P5D) only when asked: SHOTS=1 npx playwright test --grep @shots
  grepInvert: process.env.SHOTS ? undefined : /@shots/,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8000",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
