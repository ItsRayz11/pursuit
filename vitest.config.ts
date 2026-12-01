import { defineConfig } from "vitest/config";
import { config } from "dotenv";
import path from "node:path";

// INTEGRATION=1 runs the *.int.test.ts suites against the local test database from .env.staging (see scripts/dev-db.mts).
if (process.env.INTEGRATION === "1") config({ path: ".env.staging", override: true, quiet: true });

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    globalSetup: ["./src/test/int-setup.ts"],
    fileParallelism: process.env.INTEGRATION !== "1",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": path.resolve(__dirname, "src/test/server-only-stub.ts"),
    },
  },
});
