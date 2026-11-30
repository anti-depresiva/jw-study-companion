import { z } from "zod";
import type { Store } from "@/lib/data/store";
import { scriptureLabels } from "@/lib/scripture";
import { assertSourceReady, buildSourceRef, NO_SOURCE_MESSAGE, type ResolvedTarget } from "@/lib/study/targets";
import type { AnswerSet, CommentKind, ExtraComment, FieldExtra, Settings } from "@/lib/types";
import { isReviewNumber, materialParagraphAt } from "@/lib/types";
import { model, structured } from "./client";
import { allowedRefs, checkGrounding, filterScriptureList } from "./grounding";
import { articleContext, commentsTask, paragraphTask, SYSTEM_PROMPT, translationNote, workbookContext, workbookTask } from "./prompts";

const AnswerSchema = z.strictObject({
  grounded: z.boolean(),
  missing: z.string(),
  short: z.string(),
  detailed: z.string(),
  personal: z.string(),
  extra_thought: z.string(),
  scripture_answer: z.string(),
  deeper: z.string(),
  key_phrases: z.array(z.string()),
  scriptures: z.array(z.string()),
});

const CommentsSchema = z.strictObject({
  comments: z.array(
    z.strictObject({
      kind: z.enum(["blickwinkel", "bibelstelle", "alltag", "erkenntnis", "natuerlich"]),
      text: z.string(),
      scriptures: z.array(z.string()),
    }),
  ),
});

function contextFor(t: ResolvedTarget) {
  return t.type === "paragraph" ? articleContext(t.article) : workbookContext(t.workbook);
}

function allowedFor(t: ResolvedTarget) {
  if (t.type === "paragraph" && isReviewNumber(t.paragraph.number)) {
    // Wiederholungsfragen beziehen sich auf den ganzen Artikel
    return allowedRefs(...t.article.paragraphs.map((p) => `${p.question}\n${p.originalText}`), t.article.themeScripture);
  }
  return t.type === "paragraph"
    ? allowedRefs(t.paragraph.originalText, t.paragraph.question, t.article.themeScripture)
    : allowedRefs(t.item.originalText, t.item.title, t.workbook.bibleReading);
}

const correction = (invented: string[]) => ({
  role: "user" as const,
  content: `Korrektur nötig: Diese Bibelstellen kommen im Studienmaterial nicht vor: ${invented.join(", ")}. Entferne sie und verwende nur Stellen aus der erlaubten Liste. Gib das vollständige JSON erneut aus.`,
});

/** Erzeugt die drei Antwortvarianten für einen Absatz bzw. Programmpunkt und speichert sie. */
export async function generateAnswerSet(store: Store, t: ResolvedTarget, settings: Settings): Promise<AnswerSet> {
  assertSourceReady(t);
  const allowed = allowedFor(t);
  const allowedLabels = allowed.map((a) => a.label);
  const prompt = t.type === "paragraph" ? paragraphTask(t.paragraph, settings, allowedLabels) : workbookTask(t.item, settings, allowedLabels);

  const base = {
    system: SYSTEM_PROMPT,
    context: contextFor(t),
    prompt,
    schema: AnswerSchema,
    maxTokens: 8000,
  };
  let out = await structured(base);
  const texts = (o: typeof out) => [o.short, o.detailed, o.personal, o.extra_thought, o.scripture_answer, o.deeper];
  let check = checkGrounding(texts(out), allowed);
  if (!check.ok) {
    // Ein Korrekturdurchgang mit konkretem Hinweis
    out = await structured({
      ...base,
      followUps: [{ role: "assistant", content: JSON.stringify(out) }, correction(check.invented)],
    });
    check = checkGrounding(texts(out), allowed);
  }

  const warnings: string[] = [];
  if (!out.grounded) warnings.push(`${NO_SOURCE_MESSAGE} ${out.missing}`.trim());
  if (!check.ok) warnings.push(`Nicht im Originaltext belegte Bibelstelle(n): ${check.invented.join(", ")} – bitte prüfen.`);

  const scriptures = filterScriptureList([...out.scriptures, ...scriptureLabels(`${out.short}\n${out.detailed}\n${out.personal}\n${out.scripture_answer}`)], allowed);
  const previous = await store.getAnswer(t.type, t.type === "paragraph" ? t.paragraph.id : t.item.id);

  return store.saveAnswer({
    targetType: t.type,
    targetId: t.type === "paragraph" ? t.paragraph.id : t.item.id,
    weekId: t.week.id,
    short: out.short.trim(),
    detailed: out.detailed.trim(),
    personal: out.personal.trim(),
    extraThought: out.extra_thought.trim(),
    scriptureAnswer: out.scripture_answer.trim(),
    deeper: out.deeper.trim(),
    keyPhrases: out.key_phrases.map((k) => k.trim()).filter(Boolean),
    scriptures,
    sourceRef: buildSourceRef(t, scriptures),
    warnings,
    extraComments: previous?.extraComments ?? [],
    model: model(),
    generatedAt: new Date().toISOString(),
  });
}

/** Kommentar-Generator: fünf weitere Perspektiven, an die bestehenden Antworten angehängt. */
export async function generateComments(store: Store, t: ResolvedTarget, settings: Settings): Promise<AnswerSet> {
  assertSourceReady(t);
  const targetId = t.type === "paragraph" ? t.paragraph.id : t.item.id;
  const existing = await store.getAnswer(t.type, targetId);
  if (!existing) throw new Error("Bitte zuerst die drei Antwortvarianten erzeugen.");
  const allowed = allowedFor(t);
  const prior = [existing.short, existing.detailed, existing.personal, ...existing.extraComments.map((c) => c.text)];

  const out = await structured({
    system: SYSTEM_PROMPT,
    context: contextFor(t),
    prompt: commentsTask(
      t.label,
      t.question,
      settings,
      allowed.map((a) => a.label),
      prior,
    ),
    schema: CommentsSchema,
    maxTokens: 8000,
  });

  const warnings = new Set(existing.warnings);
  const comments: ExtraComment[] = out.comments.map((c) => {
    const g = checkGrounding([c.text], allowed);
    if (!g.ok) warnings.add(`Kommentar „${c.text.slice(0, 40)}…“ nennt nicht belegte Stelle(n): ${g.invented.join(", ")}.`);
    return {
      id: crypto.randomUUID(),
      kind: c.kind as CommentKind,
      text: c.text.trim(),
      scriptures: filterScriptureList([...c.scriptures, ...scriptureLabels(c.text)], allowed),
      createdAt: new Date().toISOString(),
    };
  });

  return store.saveAnswer({
    ...existing,
    extraComments: [...existing.extraComments, ...comments],
    warnings: [...warnings],
  });
}

const MORE_KINDS = {
  bibellesen: "Aus dem Bibellesen",
  verweis: "Mit Verweis",
  jehova: "Über Jehova",
  dienst: "Für den Predigtdienst",
  anwendung: "Für uns",
} as const;

const FieldsSchema = z.strictObject({
  answers: z.array(
    z.strictObject({
      index: z.number().int(),
      grounded: z.boolean(),
      answer: z.string(),
      scripture_answer: z.string(),
      deeper: z.string(),
      key_phrases: z.array(z.string()),
      more: z.array(
        z.strictObject({
          kind: z.enum(["bibellesen", "verweis", "jehova", "dienst", "anwendung"]),
          text: z.string(),
        }),
      ),
    }),
  ),
});

/** Originaltext einer verlinkten Stelle (Veröffentlichung oder Bibeltext) von jw.org. */
export interface ReferenceText {
  label: string;
  url: string;
  text: string;
}

/**
 * Füllt die Antwortfelder eines Programmpunkts: je Frage eine kurze, natürliche Antwort.
 * Grundlage sind das Studienmaterial und die verlinkten Verweise (von jw.org abgerufen).
 * Persönliche Fragen werden in der Ich-Form als Vorschlag beantwortet.
 */
export async function generateFieldAnswers(
  t: ResolvedTarget,
  settings: Settings,
  refs: ReferenceText[] = [],
): Promise<{ answers: string[]; extras: FieldExtra[][]; phrases: string[][]; warnings: string[] }> {
  assertSourceReady(t);
  const none = { answers: [], extras: [], phrases: [], warnings: [] };
  if (t.type !== "workbook_item") return none;
  // resolveTarget liefert bereits eigene Fragen + Fragen des Studienmaterials (Reihenfolge wie die Felder)
  const questions = t.item.questions;
  if (questions.length === 0) return none;
  const material = t.item.material;
  const questionLines = questions.map((q, i) => {
    const para = materialParagraphAt(material, questions.length, i);
    return `${i}: ${q}${para ? ` [Studienmaterial, Absatz ${para.p.number || para.j + 1}]` : ""}`;
  });
  const treasures = t.item.section === "schaetze";
  const allowed = allowedRefs(t.item.originalText, t.item.title, t.workbook.bibleReading, ...refs.map((r) => r.text));
  const length = settings.commentLength === "kurz" ? "15–30" : settings.commentLength === "lang" ? "35–60" : "25–45";
  const refContext = refs.length
    ? `\n\nVERWEISE (Originaltext der im Programmpunkt verlinkten Stellen von jw.org):\n${refs
        .map((r) => `<verweis titel="${r.label.replace(/"/g, "'")}" url="${r.url}">\n${r.text}\n</verweis>`)
        .join("\n")}`
    : "";
  const out = await structured({
    system: SYSTEM_PROMPT,
    context: contextFor(t) + refContext,
    prompt: `Aufgabe: Beantworte für den Programmpunkt ${t.item.position} „${t.item.title}“ jede der folgenden Fragen einzeln – so, wie man sie bei der Zusammenkunft kurz kommentieren würde (${length} Wörter, natürlich formuliert).
${questionLines.join("\n")}

Regeln:
- Grundlage sind das Studienmaterial (Programmpunkt und ggf. „Studienmaterial“ mit Kapiteltext) und die VERWEISE. Verweist eine Frage auf eine Stelle (z. B. „it ‚Jephtha‘ Abs. 6“, „th Lektion 2“), nutze vor allem den Text dieses Verweises.
- Anwendungsfragen („Wie können wir …?“, „Was lerne ich daraus über Jehova?“) beantwortest du mit Gedanken aus dem Material.
- Persönliche Fragen („Was hast du beim Bibellesen entdeckt?“, „Was möchte ich … fragen?“) beantwortest du persönlich in der Ich-Form – als natürlicher, ehrlicher Vorschlag, gestützt auf den Bibeltext bzw. das Material (keine erfundenen Erlebnisse, Namen oder Orte). grounded = true.
- grounded = false und answer = "" nur, wenn das Material wirklich nichts dazu hergibt.
- Nenne nur Bibelstellen aus dieser Liste: ${allowed.map((a) => a.label).join("; ") || "keine"}.

Zusätzlich je Frage (alles kurz, 15–35 Wörter, keine Wiederholung der Antwort):
- scripture_answer: Zusatzantwort, die eine im Programmpunkt oder in den VERWEISEN angeführte Bibelstelle nennt und zeigt, was sie zur Frage beiträgt; gibt es keine, dann "".
- deeper: Zusatzantwort, die tiefer geht – ein Grund, ein Zusammenhang oder was der Gedanke über Jehova zeigt.
- key_phrases: nur bei Fragen mit [Studienmaterial, Absatz N]: 2–4 Stellen aus genau diesem Absatz, in denen die Antwort steht – jeweils 2–8 Wörter, buchstabengetreu kopiert (nichts umformulieren). Sonst [].
- more: ${
      treasures
        ? `etwa 5 weitere, klar unterschiedliche Antworten (Teil „Schätze aus Gottes Wort“), je mit kind:
  bibellesen = etwas, das man beim Bibellesen entdecken kann (Ich-Form, Bibelstelle nennen);
  verweis = ein Gedanke aus einem VERWEIS, der die Bibelstelle erklärt (Verweis kurz nennen, z. B. „Laut Einsichten-Buch …“);
  jehova = was wir daraus über Jehova lernen;
  dienst = was wir für den Predigtdienst mitnehmen;
  anwendung = was wir persönlich daraus mitnehmen.
  Jede Art mindestens einmal, sofern das Material dazu etwas hergibt.`
        : "leere Liste []."
    }${translationNote(settings)}`,
    schema: FieldsSchema,
    // Viele Fragen (z. B. Versammlungsbibelstudium mit 10+ Fragen) plus Nachdenken brauchen Platz
    maxTokens: 32000,
  });
  const found = questions.map((_, i) => {
    const a = out.answers.find((x) => x.index === i);
    return a && a.grounded ? a : null;
  });
  const answers = found.map((a) => a?.answer.trim() ?? "");
  const extras = found.map((a): FieldExtra[] =>
    a
      ? [
          { label: "Mit Bibelstelle", text: a.scripture_answer.trim() },
          { label: "Tiefer gehend", text: a.deeper.trim() },
          ...a.more.map((m) => ({ label: MORE_KINDS[m.kind], text: m.text.trim() })),
        ].filter((x) => x.text)
      : [],
  );
  const phrases = found.map((a) => (a?.key_phrases ?? []).map((k) => k.trim()).filter(Boolean));
  const check = checkGrounding([...answers, ...extras.flat().map((x) => x.text)], allowed);
  const warnings = check.ok ? [] : [`Nicht im Originaltext belegte Bibelstelle(n): ${check.invented.join(", ")} – bitte prüfen.`];
  return { answers, extras, phrases, warnings };
}
