/** Fetches every job source once and stores the results: npm run signals:refresh (uses .env.local). */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
const { refreshSignals } = await import("../src/lib/signals/refresh");
const r = await refreshSignals({ trigger: "cli", force: true });
if (r.skipped) console.log("Skipped: another refresh is running.");
else {
  console.log(`status=${r.status} stored=${r.stored}`);
  for (const x of r.results) console.log(`${x.source.padEnd(20)} found=${String(x.found).padStart(4)} stored=${String(x.stored).padStart(4)} ${x.ms}ms ${x.error ?? x.skipped ?? ""}`);
}
process.exit(0);
