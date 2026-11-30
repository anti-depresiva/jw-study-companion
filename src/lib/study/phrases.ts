/** Anführungszeichen und Bindestriche, die die KI oft anders schreibt als der Originaltext */
const LOOSE: Record<string, string> = {
  "„": "[„“\"”]",
  "“": "[„“\"”]",
  "”": "[„“\"”]",
  '"': "[„“\"”]",
  "‚": "[‚‘'’]",
  "‘": "[‚‘'’]",
  "’": "[‚‘'’]",
  "'": "[‚‘'’]",
  "-": "[-–—]",
  "–": "[-–—]",
  "—": "[-–—]",
};

const escape = (c: string) => LOOSE[c] ?? c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Findet eine wörtliche Stelle im Text – zuerst exakt, dann tolerant gegenüber
 * Leerzeichen, Groß-/Kleinschreibung, Anführungszeichen und Satzzeichen am Rand.
 */
export function findPhrase(text: string, phrase: string): { start: number; end: number; text: string } | null {
  const p = phrase.trim().replace(/^[\s.,;:!?…]+|[\s.,;:!?…]+$/g, "");
  if (p.length < 3) return null;
  const at = text.indexOf(p);
  if (at >= 0) return { start: at, end: at + p.length, text: p };
  const pattern = p
    .split(/\s+/)
    .map((w) => [...w].map(escape).join(""))
    .join("\\s+");
  const m = new RegExp(pattern, "i").exec(text);
  return m ? { start: m.index, end: m.index + m[0].length, text: m[0] } : null;
}
