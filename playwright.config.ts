import { defineConfig, devices } from "@playwright/test";
import { E2E_DB_URL } from "./e2e/db";

// Runs against a production build and the local test database (.env.staging, see scripts/dev-db.mts). Never production.
// E2E_PORT: another port when 3100 is taken by something else on this computer.
const PORT = process.env.E2E_PORT || "3100";
export const E2E = { base: `http://localhost:${PORT}`, owner: "owner@e2e.test", claim: "e2e-owner-claim-secret-0123456789abcdef", cron: "e2e-cron-secret-0123456789", ingest: "e2e-ingest-secret-0123456789" };

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: E2E.base, trace: "retain-on-failure", screenshot: "only-on-failure", ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
  webServer: {
    command: `npx next build && npx next start -p ${PORT}`,
    url: `${E2E.base}/welcome`,
    timeout: 600_000,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: E2E_DB_URL, BETTER_AUTH_URL: E2E.base, BETTER_AUTH_SECRET: "e2e-auth-secret-0123456789-0123456789",
      OWNER_EMAIL: E2E.owner, OWNER_CLAIM_SECRET: E2E.claim, CRON_SECRET: E2E.cron, INGEST_SECRET: E2E.ingest, TOKEN_ENCRYPTION_KEY: "e2e-token-key-0123456789abcdef",
      PLATFORM_AI_DAILY_LIMIT: "2", PURSUIT_DISABLE_FEED_REFRESH: "1", WHATSAPP_APP_SECRET: "e2e-wa-secret", WHATSAPP_VERIFY_TOKEN: "e2e-wa-verify", WHATSAPP_GRAPH_URL: "http://127.0.0.1:3199",
      ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", GOOGLE_AI_API_KEY: "", OPENROUTER_API_KEY: "", RESEND_API_KEY: "", GOOGLE_CLIENT_ID: "",
    },
  },
});
