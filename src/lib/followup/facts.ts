/** The offer fact sheet. Only a confirmed fact inside its dates may reach a message. */
export const ACCOUNTS = ["everyone", "ad_spender", "normal"] as const;
export type Account = (typeof ACCOUNTS)[number];
export const ACCOUNT_LABEL: Record<Account, string> = { everyone: "Everyone", ad_spender: "Ad spender account", normal: "Normal account" };

export type Fact = { id: string; account: string; text: string; source: string | null; /** Last valid day, "2026-12-31". Null = no end date. */ endsOn: string | null; confirmedAt: Date | null };
export type FactState = "live" | "expired" | "unconfirmed";

/** `today`: the calendar day in the workspace time zone. The end date itself still counts. */
export const factState = (f: Pick<Fact, "endsOn" | "confirmedAt">, today: string): FactState =>
  !f.confirmedAt ? "unconfirmed" : f.endsOn && f.endsOn < today ? "expired" : "live";

/** The facts a message to this kind of account may use. While the account type is unknown, only facts that hold for everyone. */
export const factsFor = <F extends Fact>(all: F[], account: string | null, today: string): F[] =>
  all.filter((f) => factState(f, today) === "live" && (f.account === "everyone" || f.account === account));

export const factLine = (f: Pick<Fact, "text" | "endsOn">) => `${f.text}${f.endsOn ? ` (valid until ${f.endsOn})` : ""}`;

export type FactInput = { account: Account; text: string; source: string | null; endsOn: string | null; confirmed: boolean };
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

/**
 * One fact per line: account | fact | source | end date. The account is "everyone", "ad spender" or "normal". The end date is
 * 2026-12-31 or "none". With the source or the end date missing, the fact is saved as "to confirm" and stays out of messages.
 */
export function parseFactLines(text: string): { facts: FactInput[]; errors: string[] } {
  const facts: FactInput[] = [], errors: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.trim().startsWith("#")) return;
    const [who = "", fact = "", source = "", ends = ""] = line.split("|").map((x) => x.trim());
    const account = ({ everyone: "everyone", all: "everyone", "ad spender": "ad_spender", normal: "normal" } as Record<string, Account>)[who.toLowerCase().replace(/_/g, " ").replace(/ accounts?$/, "")];
    if (!account || !fact) { errors.push(`Line ${i + 1}: start with everyone, ad spender or normal, then | and the fact.`); return; }
    const none = /^(none|no end( date)?)$/i.test(ends);
    if (ends && !none && !isDay(ends)) { errors.push(`Line ${i + 1}: write the end date like 2026-12-31, or none.`); return; }
    facts.push({ account, text: fact.slice(0, 300), source: source.slice(0, 200) || null, endsOn: none || !ends ? null : ends, confirmed: Boolean(source && ends) });
  });
  return { facts, errors };
}
