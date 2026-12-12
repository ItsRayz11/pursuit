/** Whether two messages are nearly the same text. WhatsApp users report what reads like a mass message, so the person is warned before sending one. */
const words = (text: string, name: string) => {
  const own = new Set(name.toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean));
  return new Set(text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w && !own.has(w)));
};

/** Names do not count as a difference. Texts under four words ("Salam", "Ji zaroor") are never compared. */
export function nearlySame(a: { text: string; name: string }, b: { text: string; name: string }): boolean {
  const x = words(a.text, a.name), y = words(b.text, b.name);
  if (x.size < 4 || y.size < 4) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return (2 * both) / (x.size + y.size) >= 0.8;
}
