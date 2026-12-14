/** Columns of the leads table the person can show or hide. Name always shows. `on` is the default before they choose. */
export const LEAD_COLUMNS = [
  { key: "owner", label: "Owner", on: true },
  { key: "stage", label: "Stage", on: true },
  { key: "due", label: "Next follow-up", on: true },
  { key: "score", label: "Score", on: true },
  { key: "source", label: "Source", on: true },
  { key: "tab", label: "Sheet tab", on: true },
  { key: "phone", label: "Phone", on: false },
  { key: "email", label: "Email", on: false },
  { key: "company", label: "Company", on: false },
  { key: "added", label: "Date added", on: false },
] as const;
export type LeadColumn = (typeof LEAD_COLUMNS)[number]["key"];

/** Cookie holding {column: 1|0}, written by the browser and read by the server so the first paint has the right columns. */
export const LEAD_COLUMNS_COOKIE = "pursuit_lead_cols";

export const defaultColumns = (): LeadColumn[] => LEAD_COLUMNS.filter((c) => c.on).map((c) => c.key);

/** The columns to show: the saved on/off for each known column, the default for any column not saved (added later, or no cookie). */
export function shownColumns(cookie: string | undefined): LeadColumn[] {
  let saved: Record<string, unknown> = {};
  try {
    const v = cookie ? JSON.parse(decodeURIComponent(cookie)) : {};
    if (v && typeof v === "object" && !Array.isArray(v)) saved = v as Record<string, unknown>;
  } catch { /* a broken cookie means the defaults */ }
  return LEAD_COLUMNS.filter((c) => (c.key in saved ? saved[c.key] === 1 : c.on)).map((c) => c.key);
}
