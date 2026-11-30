import { describe, expect, it } from "vitest";
import { findPhrase } from "@/lib/study/phrases";

const text = "Jehova ist „geduldig“ mit uns – er möchte,  dass alle zur Reue gelangen.";

describe("findPhrase", () => {
  it("findet eine exakte Stelle", () => {
    expect(findPhrase(text, "er möchte")).toMatchObject({ start: text.indexOf("er möchte"), text: "er möchte" });
  });
  it("toleriert Anführungszeichen, Leerzeichen und Satzzeichen am Rand", () => {
    const r = findPhrase(text, '"Geduldig" mit uns - er möchte, dass alle.');
    expect(r).not.toBeNull();
    expect(text.slice(r!.start, r!.end)).toBe("„geduldig“ mit uns – er möchte,  dass alle");
  });
  it("liefert null für Stellen, die nicht im Text stehen", () => {
    expect(findPhrase(text, "Jehova ist streng")).toBeNull();
    expect(findPhrase(text, "a")).toBeNull();
  });
});
