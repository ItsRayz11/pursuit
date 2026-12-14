import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { decryptSecret } from "@/lib/crypto";

/**
 * Paid data providers a workspace can connect with its own key (ported from Leads-Gen's optional connectors).
 * Keys live in provider_key next to the AI keys, encrypted the same way. There are no platform keys for these:
 * every lookup spends the workspace owner's own credits.
 */
export const DATA_PROVIDERS = {
  hunter: { label: "Hunter", use: "Find contacts", hint: "API key from hunter.io, under API.", url: "https://hunter.io" },
  prospeo: { label: "Prospeo", use: "Find contacts", hint: "API key from prospeo.io.", url: "https://prospeo.io" },
  pdl: { label: "People Data Labs", use: "Find contacts", hint: "API key from peopledatalabs.com.", url: "https://www.peopledatalabs.com" },
  apollo: { label: "Apollo", use: "Find contacts", hint: "API key from apollo.io. Each revealed email spends a credit.", url: "https://www.apollo.io" },
  serper: { label: "Serper", use: "Google Maps search", hint: "API key from serper.dev.", url: "https://serper.dev" },
  decodo: { label: "Decodo", use: "Google Maps search", hint: "Scraper API username and password, written as username:password.", url: "https://decodo.com" },
  firecrawl: { label: "Firecrawl", use: "Quora search", hint: "API key from firecrawl.dev.", url: "https://www.firecrawl.dev" },
} as const;
export type DataProvider = keyof typeof DATA_PROVIDERS;
export const DATA_PROVIDER_IDS = Object.keys(DATA_PROVIDERS) as DataProvider[];
export const ENRICH_PROVIDERS: DataProvider[] = ["hunter", "prospeo", "pdl", "apollo"];

/** The workspace's saved data keys, decrypted. A key this server cannot decrypt is left out. */
export async function dataKeys(workspaceId: string, only: readonly DataProvider[] = DATA_PROVIDER_IDS): Promise<Partial<Record<DataProvider, string>>> {
  const rows = await db.select({ provider: schema.providerKey.provider, enc: schema.providerKey.encryptedKey }).from(schema.providerKey)
    .where(and(eq(schema.providerKey.workspaceId, workspaceId), eq(schema.providerKey.enabled, true), inArray(schema.providerKey.provider, [...only])));
  const out: Partial<Record<DataProvider, string>> = {};
  for (const r of rows) {
    try { out[r.provider as DataProvider] = decryptSecret(r.enc); } catch { /* unreadable with this server's TOKEN_ENCRYPTION_KEY */ }
  }
  return out;
}

/** Which data providers this workspace has connected, without decrypting anything. */
export async function connectedDataProviders(workspaceId: string): Promise<Set<DataProvider>> {
  const rows = await db.select({ provider: schema.providerKey.provider }).from(schema.providerKey)
    .where(and(eq(schema.providerKey.workspaceId, workspaceId), eq(schema.providerKey.enabled, true), inArray(schema.providerKey.provider, DATA_PROVIDER_IDS)));
  return new Set(rows.map((r) => r.provider as DataProvider));
}
