/** A claim secret shorter than this is ignored, so a weak value can never open the claim page. */
export const MIN_CLAIM_SECRET = 32;

export function claimSecretFrom(v: string | undefined): string | null {
  const s = v?.trim() ?? "";
  return s.length >= MIN_CLAIM_SECRET ? s : null;
}
