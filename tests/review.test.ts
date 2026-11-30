import { describe, expect, it } from "vitest";
import { parseWatchtowerText } from "@/lib/import/parse";

// Selbst geschriebener Beispieltext im Aufbau der Online-Bibliothek
const text = `TESTARTIKEL ÜBER GEDULD

1. Warum ist Geduld wichtig?

Deine Antwort

Geduld hilft uns, ruhig zu bleiben, wenn etwas länger dauert, als wir es uns wünschen, und wir lernen viel dabei.

2. Wie zeigte Jehova Geduld? (Psalm 86:15)

Deine Antwort

2 Jehova wartet geduldig darauf, dass Menschen bereuen, und gibt ihnen dafür viel Zeit, wie die Bibel zeigt.

3. Wie können wir geduldiger werden?

Deine Antwort

3 Wir können um Hilfe beten und uns bewusst Zeit nehmen, bevor wir reagieren, wenn uns etwas ärgert.

WIE KANN UNS GEDULD HELFEN, WENN …

 wir warten müssen?

Deine Antwort

 andere Fehler machen?

Deine Antwort

 wir krank sind?

Deine Antwort

LIED 1 Beispiel

a Namen wurden geändert.`;

describe("Wiederholungskasten am Artikelende", () => {
  it("erkennt die drei Wiederholungsfragen und hängt nichts an den letzten Absatz", () => {
    const a = parseWatchtowerText(text);
    const review = a.paragraphs.filter((p) => p.number.startsWith("W"));
    expect(review.map((p) => p.question)).toEqual([
      "WIE KANN UNS GEDULD HELFEN, WENN … wir warten müssen?",
      "WIE KANN UNS GEDULD HELFEN, WENN … andere Fehler machen?",
      "WIE KANN UNS GEDULD HELFEN, WENN … wir krank sind?",
    ]);
    const last = a.paragraphs.find((p) => p.number === "3")!;
    expect(last.originalText).not.toMatch(/warten müssen|Fehler machen/);
    expect(a.paragraphs.filter((p) => !p.number.startsWith("W"))).toHaveLength(3);
  });
});
