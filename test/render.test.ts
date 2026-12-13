import assert from "node:assert/strict";
import { test } from "node:test";
import { Result, Schema } from "effect";
import * as S from "../src/schema.ts";
import { marked } from "marked";
import { attachedMarkdown, renderQuestionRecord as recordOf, clarificationSays, recordHeading, renderTerms, termItem, renderDecision, renderResponse, renderReview, renderFeedback, renderQuestions, renderRound, subjectHeading } from "../src/render.ts";
import { issue, para, plain, questionEntry, readTerms, respond, senseRead, shownOf, term } from "./helpers.ts";
import { blocksMarkdown, piecesText } from "../src/pieces.ts";
import { attachedOf, type PresentedQuestion } from "../src/question.ts";
import type { LogEntry } from "../src/schema.ts";
import * as prompts from "../src/prompts.ts";
import { ROLE_DISPLAY } from "../src/agents.ts";

// Finding 27 / recommendation D: the Store writes; the text of the records is composed here.
test("subject headings", () => {
  assert.deepEqual([subjectHeading("questions"), subjectHeading("requirements"), subjectHeading({ plan: 3 })], ["Question review", "Requirements review", "Planning phase 3"]);
});

test("renderRound lists the issues, the dispositions with their references, the self-corrections and the feedback (role names)", () => {
  // As a subject without the statement of issue #183 decodes them: its schemas drop work_effect.
  const review = Schema.decodeUnknownSync(S.Review)({ issues: [issue("A"), issue("B")] });
  const base = Schema.decodeUnknownSync(S.PlannerResponse)(respond([["A", "accepted"], ["B", "rejected"]]));
  const response = {
    ...base,
    dispositions: base.dispositions.map((d) => (d.id === "B" ? { ...d, duplicate_of: "A" } : d)),
    self_corrections: [{ id: "C", new_action: "plan_error" as const, explanation: "oops", concern: "c", remedy: "r", resolution: null }],
    reviewer_feedback: "be brief",
  };
  const text = renderRound("Planning phase 1", 2, review, response);
  assert.match(text, /^## Planning phase 1, round 2\n\n### Reviewer\n\n- \*\*\[A\]\*\* /);
  // Issue #38: each reply's position, where it gives one, on the line under it.
  const scripted = "\n  Concern: scripted concern Remedy: scripted remedy";
  assert.ok(text.endsWith(`### Implementer\n\n- **[A]** accepted: rationale A${scripted}\n- **[B]** rejected (duplicate of A): rationale B${scripted}\n- **Self-correction** (plan_error, issue "C"): oops\n  Concern: c Remedy: r\n- **Feedback to the reviewer:** be brief\n\n`), text);
});

test("renderDecision gives the record line and the conversation line of one decision event", () => {
  const lines = renderDecision({ subject: "issue A, raised again", id: null, decision: "keep it", phase: 1, round: 2 });
  assert.equal(lines.record, "Subject: issue A, raised again\nDecision: keep it\n\n");
  assert.equal(lines.conversation, "**User decision** on issue A, raised again: keep it\n\n");
});

test("renderFeedback and renderQuestions", () => {
  assert.equal(renderFeedback("Planning phase 1", 2, "too strict"), "## Planning phase 1, round 2\ntoo strict\n\n");
  assert.equal(renderQuestions({ questions: [] }, "link"), "The list is empty.\n");
  const list = { questions: [questionEntry("Q1", "A or B?", [["A", "a"], ["B", "b"]], { default_answer: "B" })] };
  assert.equal(renderQuestions(list, "link"), "- **[Q1]** A or B?\n  Reason: r\n  - A: a\n  - B: b (default)\n");
  assert.match(renderQuestions({ questions: [{ ...list.questions[0], default_answer: null }] }, "link"), /- B: b\n$/);
});

// Plan step 1.5: the lines said for a clarification turn, shared with the page's reducer (4.2).
test("clarificationSays gives the lines of a continuing turn and of a proposed summary (role names)", () => {
  assert.deepEqual(clarificationSays({ kind: "continuing", message: "Hello" }), ["\nHello\n"]);
  assert.deepEqual(clarificationSays({ kind: "summary_proposed", message: "Done.", summary: "# R" }), ["\nDone.\n", "Summary proposed by the implementer:\n\n# R\n"]);
});

// Plan step 1.6: the page shows the two halves of a round as two messages; conversation.md keeps the whole.
test("renderRound is the heading followed by renderReview and renderResponse (role names)", () => {
  const review = { issues: [issue("A"), issue("B")] };
  const response = respond([["A", "accepted"], ["B", "rejected"]], { reviewer_feedback: "thanks" });
  assert.equal(renderRound("Planning phase 1", 2, review, response), "## Planning phase 1, round 2\n\n" + renderReview(review) + renderResponse(response));
  assert.match(renderReview(review), /^### Reviewer\n\n- \*\*\[A\]\*\*/);
  assert.match(renderResponse(response), /^### Implementer\n\n- \*\*\[A\]\*\* accepted/);
});

test("the heading of a work review", () => {
  assert.equal(subjectHeading({ work: 2 }), "Work review 2");
});

// The records name the two rounds of clarification in conversation.md (issue #24; the user-facing names are those of issue #113).
test("conversation.md's headings name the first and the follow-up clarification", () => {
  assert.equal(recordHeading("first"), "First clarification");
  assert.equal(recordHeading("followUp"), "Follow-up clarification");
});

// S8: every question is recorded in the one shape, in conversation.md: heading with its number, the line saying where it
// came from, the context set apart, what the question is about, the terms, the question itself, the options.
test("renderQuestionRecord writes the heading, the origin, the context, the details, the terms, the question and the options, in that order", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const q: PresentedQuestion = {
    number: 4,
    origin: { kind: "relayed" },
    context: { blocks: para("Claude Code, the coding agent, is writing the tool's input check."), by: "agent" },
    history: [],
    explanations: [shownOf({ id: "z", term: "zod", senses: ["a library that checks the shape of data"] })],
    question: [...plain("Should "), term("Zod's package", "z"), ...plain(" be declared as a dependency?")],
    options: [
      { label: plain("Declare it"), description: plain("add it to package.json"), figure: null, answer: { token: "1" } },
      { label: plain("More cycles"), description: [], figure: null, answer: { numeric: true } },
    ],
    attached: attachedOf("reviewFacts", para("Codex says: the migration is missing.")),
    decision: null,
  };
  const record = renderQuestionRecord(q);
  const at = (text: string) => record.indexOf(text);
  const order = [prompts.questionTitle(4), prompts.originLine(q.origin, null).slice(0, 30), "is writing the tool's input check", "Codex says", prompts.TERMS_HEADING, "zod: a library", "Should Zod's package be declared as a dependency?", "Declare it", "add it to package.json", "More cycles"].map(at);
  assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), JSON.stringify({ order, record }));
  // S11 (issue #36): the Terms line is labeled with the explanation's term, not with the words of the piece.
  assert.ok(!record.includes("Zod's package:"), record);
  // A context the program wrote is marked as the program's.
  assert.ok(renderQuestionRecord({ ...q, context: { blocks: para("x"), by: "program" } }).includes(prompts.CONTEXT_BY_PROGRAM));
  assert.ok(!record.includes(prompts.CONTEXT_BY_PROGRAM));
});

test("a question inside a decision says in its origin line that it belongs to that decision and why it is asked (issue #57)", () => {
  const line = prompts.originLine({ kind: "planner", heading: "Decision 2" }, 2);
  assert.match(line, /Decision 2/);
  assert.match(line, new RegExp(prompts.HELP_ME_DECIDE));
  assert.match(line, /undetermined/);
  assert.doesNotMatch(prompts.originLine({ kind: "planner", heading: "Planning 1" }, null), /belongs to Decision/);
});

test("conversation.md records a question under its displayed number with the record's id beside it (S6)", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const q: PresentedQuestion = { number: 3, origin: { kind: "clarification", id: "Q1" }, context: { blocks: para("c"), by: "agent" }, history: [], explanations: [], question: plain("Which?"), options: [], attached: null, decision: null };
  assert.match(renderQuestionRecord(q), /^### Question 3 \(Q1\)\n/);
  // S11 (issue #59): each option's label in bold on its own line, the description on the next.
  const record = renderQuestionRecord({ ...q, explanations: [shownOf({ id: "t", term: "zod", senses: ["a library"] })], question: [...plain("Use "), term("zod", "t"), ...plain("?")], options: [{ label: plain("Declare it"), description: plain("add it to package.json"), figure: null, answer: { token: "1" } }] });
  assert.ok(record.includes("- 1. **Declare it**  \n  add it to package.json"), record);
  assert.ok(record.includes("- zod: a library"), record);
  assert.match(renderQuestionRecord({ ...q, origin: { kind: "relayed" } }), /^### Question 3\n/);
  assert.match(renderQuestionRecord({ ...q, origin: { kind: "pause", pass: "review", heading: "Planning phase 1", pause: "reraised", id: "P1-R1-2" } }), /^### Question 3 \(P1-R1-2\)\n/);
});

// S11 (issue #19): a pause's facts are prose, never JSON: the issue's problem and evidence, each earlier disposition
// and its rationale in words, and no empty fields.
test("pauseProse writes every kind of pause as prose, without the record's field names or empty fields (role names)", async () => {
  const { pauseProse } = await import("../src/render.ts");
  const earlier = [
    { id: "P1-R1-1", phase: 1, round: 1, source: "review" as const, severity: "major" as const, location: "S3", problem: "The plan omits the migration.", evidence: "Step S3 writes the table\nbut never migrates it.", action: "rejected" as const, rationale: "The migration is in S4.", duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], superseded: true, file_change: null, task_dispute: false, work_effects: null },
    { id: "P1-R1-1", phase: 1, round: 2, source: "user" as const, problem: "The plan omits the migration.", action: "decided_by_user" as const, rationale: "Add it to S3.", superseded: false },
  ] as unknown as LogEntry[];
  const issueNow = { id: "P1-R2-1", severity: "major" as const, location: "S3", problem: "Still no migration.", evidence: "S3 is unchanged.", concern: "c", remedy: "r" };
  const disposition = { id: "P1-R2-1", action: "partially_accepted" as const, rationale: "Only the index.", duplicate_of: "", reverses: "", concern: "c", remedy: "r", resolution: null };
  const all = [
    pauseProse({ pause: "reraised", planner: null, id: "P1-R1-1", history: earlier, issue: issueNow, taskDispute: false, effects: null }),
    pauseProse({ pause: "secondClarification", id: "P1-R1-1", history: earlier, disposition, taskDispute: false, effects: null }),
    pauseProse({ pause: "disputedSelfCorrection", reviewer: null, planner: null, id: "P1-R1-1", explanation: "It breaks the build.", history: earlier, taskDispute: false, effects: null, resolution: null }),
    pauseProse({ pause: "reversal", id: "P1-R2-1", reverses: "P1-R1-1", history: earlier, issue: issueNow, disposition, taskDispute: false, effects: null }),
    pauseProse({ pause: "repeatedUnderNewId", id: "P1-R2-1", repeats: "P1-R1-1", history: earlier, issue: issueNow, disposition: null, taskDispute: false, effects: null }),
    pauseProse({ pause: "idle", idle: 2, round: 2, issues: [earlier[0]] }),
  ];
  for (const text of all.map(blocksMarkdown)) {
    assert.ok(text.trim() !== "");
    for (const forbidden of ["{", "duplicate_of", "reverses:", "superseded", "\\n", "null", "decided_by_user", "partially_accepted"]) assert.ok(!text.includes(forbidden), `${forbidden} in: ${text}`);
  }
  const shown = all.map(blocksMarkdown);
  assert.match(shown[0], /The plan omits the migration\./);
  assert.match(shown[0], /The reviewer says: Still no migration\.\n\nS3 is unchanged\./);
  assert.match(shown[0], /the reviewer raised it: The plan omits the migration\. — the implementer rejected it: The migration is in S4\./);
  assert.match(shown[0], /you decided: Add it to S3\./);
  assert.match(shown[1], /accepted it in part: Only the index\./);
  // S9: the facts are blocks of plain pieces, the history a list, and no piece refers to an explanation.
  assert.ok(all[0].some((b) => b.kind === "list"));
  assert.ok(all.flat().every((b) => b.kind !== "paragraph" || b.pieces.every((p) => p.ref === "" && !p.code)));
});

// S49: conversation.md records a permission's input before its question, under its heading (issue #137).
test("renderQuestionRecord writes a permission's input before its question", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const { permissionDraft, presentedQuestion } = await import("../src/offer.ts");
  const presented = presentedQuestion(permissionDraft("Bash", { command: "rm -rf build" }), 1);
  assert.ok(Result.isSuccess(presented));
  const q = presented.success;
  const record = renderQuestionRecord(q);
  const input = record.indexOf("rm -rf build");
  const asked = record.indexOf(piecesText(q.question));
  assert.ok(input > 0 && asked > input, record);
  assert.ok(record.includes(prompts.attachedHeading("request")));
});

// Issue #112: the "Terms:" block labels a term once; one sense stays on its line, several are numbered in order under it.
test("issue #112: the Terms block of conversation.md numbers two senses in order under the term, and keeps one sense on its line", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const q: PresentedQuestion = {
    number: 1,
    origin: { kind: "relayed" },
    context: { blocks: para("c"), by: "agent" },
    history: [],
    explanations: [shownOf({ id: "a", term: "zod", senses: ["A library."] }), shownOf({ id: "b", term: "port", senses: ["# The number in the address.", "The socket the server listens on."] })],
    question: [...plain("Use "), term("zod", "a"), ...plain(" on the "), term("port", "b"), ...plain("?")],
    options: [],
    attached: null,
    decision: null,
  };
  const record = renderQuestionRecord(q);
  assert.ok(record.includes("- zod: A library.\n"), record);
  assert.ok(record.includes("- port:\n  1. \\# The number in the address.\n  2. The socket the server listens on.\n"), record);
  assert.equal(record.split("- port:").length, 2);
});

// W1-R1-1 and P2-R1-1 of work review 1 (issue #112): a sense of several lines, a blank line or a link reference definition
// whose label spans two lines included, stays whole inside its item, and every later sense stays in the numbered list.
const MULTILINE = ["First paragraph.\n\nSecond paragraph.", "Another meaning."];
const LINK_LABEL = "First paragraph.\n\n[label\nname]: https://example.com\n\nLast paragraph.";
const ONE_OF_TWO_PARAGRAPHS = "One paragraph.\n\nAnd another.";
const multiline = (): PresentedQuestion => ({
  number: 1,
  origin: { kind: "relayed" },
  context: { blocks: para("c"), by: "agent" },
  history: [],
  explanations: [
    shownOf({ id: "a", term: "port", senses: MULTILINE }),
    shownOf({ id: "b", term: "cache", senses: [LINK_LABEL, "A store kept in memory."] }),
    shownOf({ id: "c", term: "zod", senses: [ONE_OF_TWO_PARAGRAPHS] }),
  ],
  question: [...plain("Use "), term("port", "a"), ...plain(", "), term("cache", "b"), ...plain(" and "), term("zod", "c"), ...plain("?")],
  options: [],
  attached: null,
  decision: null,
});

test("W1-R1-1, P2-R1-1: a multiline sense stays whole inside its item in the Terms block, read back as Markdown", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const terms = readTerms(renderQuestionRecord(multiline()));
  assert.deepEqual(terms.get("port"), MULTILINE.map(senseRead));
  assert.deepEqual(terms.get("cache"), [senseRead(LINK_LABEL), "A store kept in memory."]);
  assert.deepEqual(terms.get("zod"), [senseRead(ONE_OF_TWO_PARAGRAPHS)]);
});

test("W1-R1-2: the terms list of conversation.md nests each term under its entry, multiline senses whole", () => {
  const entry = { id: "Q1", explanations: [{ id: "a", term: "port", senses: MULTILINE }, { id: "c", term: "zod", senses: [ONE_OF_TWO_PARAGRAPHS] }], context: para("c"), history: [], question: plain("Use the port?"), reason: para("r"), proposed_answers: [] };
  const rendered = renderTerms([entry, { ...entry, id: "Q2", explanations: [] }], "link");
  assert.ok(Result.isSuccess(rendered));
  const terms = readTerms(rendered.success);
  assert.deepEqual(terms.get("port"), MULTILINE.map(senseRead));
  assert.deepEqual(terms.get("zod"), [senseRead(ONE_OF_TWO_PARAGRAPHS)]);
  assert.match(rendered.success, /- \*\*\[Q2\]\*\* no term/);
});

// The seam (W1-R1-2): the Terms block of the record and the terms list write a term as the one item termItem writes.
test("W1-R1-2: the Terms block and the terms list write a term as the same item", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  const explanation = shownOf({ id: "a", term: "port", senses: MULTILINE });
  const item = termItem(explanation, "");
  assert.ok(renderQuestionRecord({ ...multiline(), explanations: [explanation], question: [...plain("Use "), term("port", "a"), ...plain("?")] }).includes(`${item}\n`));
  const rendered = renderTerms([{ id: "Q1", explanations: [{ id: "a", term: "port", senses: MULTILINE }], context: para("c"), history: [], question: plain("q?"), reason: para("r"), proposed_answers: [] }], "link");
  assert.ok(Result.isSuccess(rendered));
  const nested = rendered.success.split("\n").slice(1).map((l) => l.replace(/^ {2}/u, "")).join("\n");
  assert.ok(nested.includes(item), nested);
});

// W1-R1-1 of work review 2 (issue #112): a sense whose lines end with CR or CRLF stays whole inside its item too.
test("W1-R1-1 of work review 2: senses with CR and CRLF line endings stay whole inside their items", async () => {
  const { renderQuestionRecord } = await import("../src/render.ts");
  for (const eol of ["\r", "\r\n"]) {
    const several = [`First paragraph.${eol}${eol}Second paragraph.`, "Another meaning."];
    const single = `One paragraph.${eol}${eol}And another.`;
    const q: PresentedQuestion = {
      ...multiline(),
      explanations: [shownOf({ id: "a", term: "port", senses: several }), shownOf({ id: "c", term: "zod", senses: [single] })],
      question: [...plain("Use "), term("port", "a"), ...plain(" and "), term("zod", "c"), ...plain("?")],
    };
    const terms = readTerms(renderQuestionRecord(q));
    assert.deepEqual(terms.get("port"), several.map(senseRead), JSON.stringify(eol));
    assert.deepEqual(terms.get("zod"), [senseRead(single)], JSON.stringify(eol));
  }
});

// Issue #137: conversation.md writes a question's attached material under the heading the page shows (seam: both from attachedHeading).
test("renderQuestionRecord writes the attached material under its heading, before the question", () => {
  const attached = { kind: "reviewFacts" as const, blocks: [{ kind: "paragraph" as const, pieces: plain("Codex says: the migration is missing.") }] as const };
  const markdown = attachedMarkdown(attached);
  assert.equal(markdown, `**${prompts.attachedHeading("reviewFacts")}**\n\n${blocksMarkdown(attached.blocks)}`);
  assert.equal(attachedMarkdown(null), "");
  const q: PresentedQuestion = { number: 2, origin: { kind: "relayed" }, context: { blocks: para("c"), by: "agent" }, history: [], explanations: [], question: plain("Which?"), options: [], attached, decision: null };
  const record = recordOf(q);
  assert.ok(record.includes(markdown), record);
  assert.ok(record.indexOf(markdown) < record.indexOf("**Which?**"));
});

// Issue #133, W1-R1-2: the question list's and the terms' records carry the history, under the one heading.
const HISTORY_LINE = `**${prompts.QUESTION_HISTORY_HEADING}**`;

test("W1-R1-2: renderQuestions writes an entry's history as a block quote under the history heading", () => {
  const withHistory = questionEntry("Q1", "A or B?", [["A", "a"], ["B", "b"]], { history: "You chose B on 9 Oct." });
  const rendered = renderQuestions({ questions: [withHistory, questionEntry("Q2", "C?", [["C", "c"]])] }, "link");
  const [first, second] = rendered.split(/\n(?=- \*\*\[Q2\]\*\*)/u);
  assert.ok(first.includes(`  ${HISTORY_LINE}\n  \n  > You chose B on 9 Oct.`), first);
  assert.ok(!second.includes(HISTORY_LINE), second);
});

test("W1-R1-2: renderTerms writes an entry's history as a block quote under the history heading", () => {
  const entry = { id: "Q1", explanations: [{ id: "a", term: "port", senses: ["A number."] }], context: para("c"), history: para("You chose B on 9 Oct."), question: plain("Use the port?"), reason: para("r"), proposed_answers: [] };
  const rendered = renderTerms([entry, { ...entry, id: "Q2", history: [] }], "link");
  assert.ok(Result.isSuccess(rendered));
  const [first, second] = rendered.success.split(/\n(?=- \*\*\[Q2\]\*\*)/u);
  assert.ok(first.includes(`  ${HISTORY_LINE}\n  \n  > You chose B on 9 Oct.`), first);
  assert.ok(!second.includes(HISTORY_LINE), second);
});

test("W1-R1-2: the three renderings write the same history heading line", () => {
  const history = para("You chose B on 9 Oct.");
  const record = recordOf({ number: 1, origin: { kind: "clarification", id: "Q1" }, context: { blocks: para("c"), by: "agent" }, history, explanations: [], question: plain("Which?"), options: [], attached: null, decision: null });
  const list = renderQuestions({ questions: [questionEntry("Q1", "A?", [["A", "a"]], { history: "You chose B on 9 Oct." })] }, "link");
  const terms = renderTerms([{ id: "Q1", explanations: [], context: para("c"), history, question: plain("q?"), reason: para("r"), proposed_answers: [] }], "link");
  assert.ok(Result.isSuccess(terms));
  for (const text of [record, list, terms.success]) assert.ok(text.split("\n").some((l) => l.trim() === HISTORY_LINE), text);
});

// Issue #133, W2-R1-2: the history's block quote ends before what follows it in the item, read back as Markdown.
const quoteOf = (html: string): string => html.slice(html.indexOf("<blockquote>"), html.indexOf("</blockquote>") + "</blockquote>".length);

test("W2-R1-2: renderQuestions ends the history quote before the Reason line", () => {
  const rendered = renderQuestions({ questions: [questionEntry("Q1", "A or B?", [["A", "a"], ["B", "b"]], { history: "You chose B on 9 Oct." })] }, "link");
  const html = marked.parse(rendered, { async: false });
  const quote = quoteOf(html);
  assert.ok(quote.includes("You chose B on 9 Oct."), html);
  assert.ok(!quote.includes("Reason:"), html);
  assert.ok(html.indexOf("Reason:") > html.indexOf("</blockquote>"), html);
});

test("W2-R1-2: renderTerms keeps the next entry out of the first entry's history quote", () => {
  const entry = { id: "Q1", explanations: [{ id: "a", term: "port", senses: ["A number."] }], context: para("c"), history: para("You chose B on 9 Oct."), question: plain("Use the port?"), reason: para("r"), proposed_answers: [] };
  const rendered = renderTerms([entry, { ...entry, id: "Q2", history: [] }], "link");
  assert.ok(Result.isSuccess(rendered));
  const html = marked.parse(rendered.success, { async: false });
  assert.ok(quoteOf(html).includes("You chose B on 9 Oct."), html);
  assert.ok(!quoteOf(html).includes("[Q2]"), html);
});

test("W2-R1-2: an entry with an empty history renders as before", () => {
  const list = { questions: [questionEntry("Q1", "A or B?", [["A", "a"], ["B", "b"]])] };
  assert.ok(renderQuestions(list, "link").startsWith("- **[Q1]** A or B?\n  Reason: "), renderQuestions(list, "link"));
});

// Issue #133, W3-R1-1: the history heading starts a block of its own in the item, read back as Markdown.
const STRONG_HISTORY = `<strong>${prompts.QUESTION_HISTORY_HEADING}</strong>`;
const nestedListOf = (html: string): string => {
  const start = html.indexOf("<ul>", html.indexOf("<ul>") + 1);
  return html.slice(start, html.indexOf("</ul>", start) + "</ul>".length);
};
const termsEntryWith = (senses: readonly string[]) => ({ id: "Q1", explanations: [{ id: "a", term: "service", senses }], context: para("c"), history: para("You chose B on 9 Oct."), question: plain("Use the service?"), reason: para("r"), proposed_answers: [] });

test("W3-R1-1: renderTerms puts the history heading in no term item, before its quote", () => {
  const rendered = renderTerms([termsEntryWith(["A program."])], "link");
  assert.ok(Result.isSuccess(rendered));
  const html = marked.parse(rendered.success, { async: false });
  const nested = nestedListOf(html);
  assert.ok(nested.includes("A program."), html);
  assert.ok(!nested.includes(STRONG_HISTORY), html);
  assert.ok(html.indexOf(STRONG_HISTORY) > html.indexOf(nested) + nested.length, html);
  assert.ok(html.indexOf("<blockquote>") > html.indexOf(STRONG_HISTORY), html);
  assert.ok(html.lastIndexOf("</li>") > html.indexOf("</blockquote>"), html);
});

test("W3-R1-1: renderTerms puts the history heading in none of a term's numbered senses", () => {
  const rendered = renderTerms([termsEntryWith(["A program.", "A favor done."])], "link");
  assert.ok(Result.isSuccess(rendered));
  const html = marked.parse(rendered.success, { async: false });
  const ol = html.slice(html.indexOf("<ol>"), html.indexOf("</ol>") + "</ol>".length);
  assert.ok(ol.includes("A favor done."), html);
  assert.ok(!ol.includes(STRONG_HISTORY), html);
  assert.ok(!nestedListOf(html).includes(STRONG_HISTORY), html);
});

test("W3-R1-1: renderQuestions keeps the history heading out of the question's paragraph", () => {
  const rendered = renderQuestions({ questions: [questionEntry("Q1", "A or B?", [["A", "a"], ["B", "b"]], { history: "You chose B on 9 Oct." })] }, "link");
  const html = marked.parse(rendered, { async: false });
  const question = html.slice(html.indexOf("[Q1]"), html.indexOf(STRONG_HISTORY));
  assert.ok(question.includes("</p>"), html);
});

// Issue #156: a disagreement Claude Code marked as about what the task requires says so in the pause's facts, and a
// marked entry of an issue's history or of the idle pause carries the mark.
test("pauseProse states a marked disagreement after its lead, shows a repetition's answer, and marks a marked entry", async () => {
  const { pauseProse } = await import("../src/render.ts");
  const markedEntry = { id: "Q-R1-1" as LogEntry["id"], phase: 0, round: 1, source: "review", severity: "major", location: "Q1", problem: "Drop Q1: the code settles it.", evidence: "e", action: "rejected", rationale: "The task allows another reading.", duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], superseded: false, file_change: null, task_dispute: true, work_effects: null, kept_passages: [] } as LogEntry;
  const plainEntry = { ...markedEntry, task_dispute: false } as LogEntry;
  const issueNow = { id: "Q-R2-1", severity: "major" as const, location: "Q1", problem: "Still drop Q1.", evidence: "e2", concern: "c", remedy: "r" };
  const disposition = { id: "Q-R2-1", action: "rejected" as const, rationale: "Either reading is open.", duplicate_of: "Q-R1-1", reverses: "", concern: "c", remedy: "r", resolution: null };
  const text = (facts: Parameters<typeof pauseProse>[0]) => blocksMarkdown(pauseProse(facts));
  const markedFacts = pauseProse({ pause: "reraised", planner: null, id: "Q-R1-1", history: [markedEntry], issue: issueNow, taskDispute: true, effects: null });
  assert.equal(piecesText((markedFacts[1] as { pieces: Parameters<typeof piecesText>[0] }).pieces), prompts.TASK_DISPUTE_FACT);
  assert.ok(!text({ pause: "reraised", planner: null, id: "Q-R1-1", history: [plainEntry], issue: issueNow, taskDispute: false, effects: null }).includes(prompts.TASK_DISPUTE_FACT));
  const repeat = text({ pause: "repeatedUnderNewId", id: "Q-R2-1", repeats: "Q-R1-1", history: [markedEntry], issue: issueNow, disposition, taskDispute: true, effects: null });
  assert.ok(repeat.includes(prompts.claudeAnswers(prompts.dispositionWords("rejected"), "Either reading is open.")), repeat);
  assert.ok(repeat.includes(prompts.TASK_DISPUTE_ENTRY_MARK), repeat);
  assert.ok(!text({ pause: "reraised", planner: null, id: "Q-R1-1", history: [plainEntry], issue: issueNow, taskDispute: false, effects: null }).includes(prompts.TASK_DISPUTE_ENTRY_MARK));
  const idle = text({ pause: "idle", idle: 2, round: 3, issues: [markedEntry] });
  for (const part of ["Drop Q1: the code settles it.", "The task allows another reading.", prompts.TASK_DISPUTE_ENTRY_MARK]) assert.ok(idle.includes(part), part);
  assert.ok(!idle.includes(prompts.TASK_DISPUTE_FACT));
});

// Issue #183: a disputed pause's facts state what each agent says would differ in the work.
test("pauseProse states each agent's stated effect on the work where the facts carry it", async () => {
  const prompts = await import("../src/prompts.ts");
  const { blocksMarkdown } = await import("../src/pieces.ts");
  const { pauseProse } = await import("../src/render.ts");
  const effects = { reviewer: { kind: "differs", difference: "website/README.md is committed unwrapped" }, planner: { kind: "none" } } as unknown as import("../src/schema.ts").WorkEffects;
  const text = blocksMarkdown(pauseProse({ pause: "reraised", planner: null, id: "W1-R1-1", history: [], issue: null, taskDispute: false, effects }));
  assert.ok(prompts.workEffectsFact(effects).includes("website/README.md is committed unwrapped"));
  assert.ok(text.includes(prompts.workEffectsFact(effects)), text);
  assert.ok(!blocksMarkdown(pauseProse({ pause: "reraised", planner: null, id: "W1-R1-1", history: [], issue: null, taskDispute: false, effects: null })).includes(prompts.workEffectsFact(effects)));
});

// Issue #183: conversation.md shows each agent's statement of an issue's effect on the work where the reply carries it.
test("renderRound shows Codex's statement per issue and Claude Code's per disposition not accepted; a question-list round as before (role names)", async () => {
  const prompts = await import("../src/prompts.ts");
  const review = Schema.decodeUnknownSync(S.EffectReview)({ issues: [{ ...issue("A"), work_effect: { kind: "differs", difference: "README.md stays unwrapped" } }, { ...issue("B"), work_effect: { kind: "none" } }] });
  const response = Schema.decodeUnknownSync(S.WorkResponse)(respond([], { dispositions: [
    { id: "A", action: "accepted", rationale: "rationale A", duplicate_of: "", reverses: "", concern: "c", remedy: "r", resolution: null, work_effect: { kind: "none" } },
    { id: "B", action: "rejected", rationale: "rationale B", duplicate_of: "", reverses: "", concern: "c", remedy: "r", resolution: null, work_effect: { kind: "none" } },
  ] as unknown as S.Disposition[] }));
  const text = renderRound("Work review 1", 1, review, response);
  assert.ok(text.includes(prompts.reviewerEffectLine({ kind: "differs", difference: "README.md stays unwrapped" } as S.WorkEffectReply)), text);
  assert.ok(text.includes(prompts.reviewerEffectLine({ kind: "none" })), text);
  assert.match(prompts.reviewerEffectLine({ kind: "none" }), /Reviewer: nothing in the work would differ/);
  assert.match(prompts.reviewerEffectLine({ kind: "differs", difference: "x" }), /Reviewer: what would differ in the work: x/);
  assert.match(prompts.plannerEffectLine({ kind: "none" }), /Implementer: nothing in the work would differ/);
  assert.equal(text.split(prompts.plannerEffectLine({ kind: "none" })).length - 1, 1, "only the disposition not accepted");
  const listReview = Schema.decodeUnknownSync(S.Review)({ issues: [issue("Q-R1-1")] });
  const listResponse = Schema.decodeUnknownSync(S.QuestionListResponse)({ ...respond([["Q-R1-1", "rejected"]]), questions: [], correction_passages: [] });
  assert.equal(
    renderRound("Question review", 1, listReview, listResponse),
    "## Question review, round 1\n\n### Reviewer\n\n- **[Q-R1-1]** (major, s) p\n  Evidence: e\n  Concern: scripted concern Remedy: scripted remedy\n\n### Implementer\n\n- **[Q-R1-1]** rejected: rationale Q-R1-1\n  Concern: scripted concern Remedy: scripted remedy\n\n",
  );
});

// Issue #280, W5-R2-3-1: the feedback label takes the reviewer's phrase from the one source of the role names.
test("feedback label role", () => {
  const text = renderResponse(respond([], { reviewer_feedback: "keep it short" }));
  assert.ok(text.split("\n").includes(`- **Feedback to ${ROLE_DISPLAY.reviewer.phrase}:** keep it short`), text);
  const body = text.split("\n").filter((line) => !line.startsWith("### ")).join("\n");
  assert.doesNotMatch(body, /\b(codex|claude)\b/i);
  assert.doesNotMatch(renderResponse(respond([], { reviewer_feedback: "" })), /Feedback to/);
});
