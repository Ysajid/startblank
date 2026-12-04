// Where `text` occurs in `doc`, matching runs of whitespace loosely (the
// assistant may have re-wrapped a quote).
export function findQuote(doc: string, text: string): { from: number; to: number } | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const match = new RegExp(escaped.join("\\s+")).exec(doc);
  return match ? { from: match.index, to: match.index + match[0].length } : null;
}
