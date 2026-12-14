/**
 * One line for the server log that says what went wrong without the data: a failed database query lists its values
 * after "params:", so that part is cut, and the database's own reason (code and message) is kept from the cause.
 */
export function errLine(e: unknown): string {
  if (!(e instanceof Error)) return "failed";
  const head = e.message.split(/\r?\nparams:/)[0].slice(0, 200);
  const cause = e.cause as { code?: unknown; message?: unknown } | undefined;
  const why = cause && typeof cause === "object"
    ? ` | ${typeof cause.code === "string" ? cause.code : ""} ${typeof cause.message === "string" ? cause.message.split(/\r?\n/)[0].slice(0, 160) : ""}`.trimEnd() : "";
  return head + why;
}
