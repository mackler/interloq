/**
 * The text of a field a passage stands near (issue #297; pure, no imports). Claude Code names, per accepted correction,
 * passages of the file it returns (correction_passages of src/keptCorrections.ts), and copies one inexactly now and then.
 *
 * The distance is character-level Levenshtein (an insertion, a deletion or a substitution each 1) between the passage and
 * a substring of one field, both whitespace-normalized. nearestWithin is approximate substring matching (Sellers): one
 * column per text character over the passage's prefixes, its top cell 0 so a match may begin anywhere, with Ukkonen's
 * cut-off: since the values along a diagonal never decrease, the last row at most `limit` (the active row) grows by at
 * most one per column, so each column computes only the rows up to one past it, about O(limit × W) for a text of W
 * characters. A candidate end never is a space; its start is found by the same recurrence, anchored at that end, over the
 * reversed passage and the reversed window of at most passage + limit characters before it, a start never a space and
 * the latest start of the least distance taken. So the text returned needs no trimming, and its distance is `edits`.
 *
 * Before the recurrence, an exact filter: a substring within `limit` edits of the passage holds verbatim at least one of
 * `limit` + 1 disjoint pieces of it (an edit touches one piece), so the recurrence runs only over the windows, merged,
 * that a piece's occurrence leaves room for; every substring within the limit lies in one, so the result is the scan's.
 */

/** Characters of a passage per character edit it is allowed: a passage under 20 characters is matched exactly. */
export const NEAR_PASSAGE_CHARACTERS_PER_EDIT = 20;

/** Every run of whitespace one space, the text trimmed: a passage is compared whitespace aside. */
export const normalizedSpace = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** How many character edits a passage may be from the text that counts as it. */
export const allowedEdits = (passage: string): number => Math.floor(normalizedSpace(passage).length / NEAR_PASSAGE_CHARACTERS_PER_EDIT);

export type NearText = Readonly<{ text: string; edits: number }>;
export type NearPassage = Readonly<{ kind: "exact" }> | Readonly<{ kind: "near"; text: string; edits: number }> | Readonly<{ kind: "none" }>;

/** The least-edit substring of one normalized text within `limit` edits of the normalized passage, or null. */
export const nearestWithin = (passage: string, text: string, limit: number): NearText | null => nearestNormalized(normalizedSpace(passage), normalizedSpace(text), limit);

/** nearestWithin over a passage and a text already normalized. */
const nearestNormalized = (p: string, t: string, limit: number): NearText | null => {
  if (p.length === 0 || limit < 0) return null;
  const pc = codesOf(p);
  const tc = codesOf(t);
  const end = candidateWindows(p, t, limit).reduce<Readonly<{ end: number; edits: number }> | null>((found, w) => {
    const here = bestEnd(pc, tc, w.from, w.to, found === null ? limit : found.edits - 1);
    return here ?? found;
  }, null);
  return end === null ? null : startFor(pc, tc, t, end, limit);
};

type Window = Readonly<{ from: number; to: number }>;

/** The text's windows, in order and disjoint, that can hold a substring within `limit` edits of `p` (the exact filter). */
const candidateWindows = (p: string, t: string, limit: number): readonly Window[] => {
  const n = p.length;
  const piece = Math.floor(n / (limit + 1));
  if (piece === 0) return [{ from: 0, to: t.length }];
  const found: Window[] = [];
  for (let k = 0; k <= limit; k++) {
    const offset = k * piece;
    const wanted = p.slice(offset, offset + piece);
    for (let at = t.indexOf(wanted); at >= 0; at = t.indexOf(wanted, at + 1))
      found.push({ from: Math.max(0, at - offset - limit), to: Math.min(t.length, at - offset + n + limit) });
  }
  return [...found]
    .sort((a, b) => a.from - b.from)
    .reduce<Window[]>((merged, w) => {
      const last = merged.at(-1);
      if (last !== undefined && w.from <= last.to) merged[merged.length - 1] = { from: last.from, to: Math.max(last.to, w.to) };
      else merged.push(w);
      return merged;
    }, []);
};

/**
 * One column of the recurrence for the text character `ch`: `next[i]` from `prev` (the previous column) for the rows
 * 1..`top`, `next[0]` being `first`. A row of `prev` above `active` stands for a value over the limit (`over`).
 */
const nextColumn = (p: Uint16Array, ch: number, prev: Int32Array, next: Int32Array, first: number, top: number, active: number, over: number): void => {
  next[0] = first;
  let left = first;
  for (let i = 1; i <= top; i++) {
    const up = (i <= active ? prev[i]! : over) + 1;
    const diagonal = (i - 1 <= active ? prev[i - 1]! : over) + (p[i - 1] === ch ? 0 : 1);
    left = diagonal < up ? (diagonal < left + 1 ? diagonal : left + 1) : up < left + 1 ? up : left + 1;
    next[i] = left;
  }
};

const codesOf = (text: string): Uint16Array => {
  const codes = new Uint16Array(text.length);
  for (let i = 0; i < text.length; i++) codes[i] = text.charCodeAt(i);
  return codes;
};
const SPACE = 32;

/** The end (exclusive) of the least-edit substring of t[from, to) at most `limit` edits from `p`, the earliest of equal ones, with its edits. */
const bestEnd = (p: Uint16Array, t: Uint16Array, from: number, to: number, limit: number): Readonly<{ end: number; edits: number }> | null => {
  const n = p.length;
  const over = limit + 1;
  let prev = new Int32Array(n + 1).map((_, i) => i);
  let next = new Int32Array(n + 1);
  let active = Math.min(limit, n);
  let best: Readonly<{ end: number; edits: number }> | null = null;
  for (let j = from + 1; j <= to && best?.edits !== 0; j++) {
    const top = Math.min(active + 1, n);
    nextColumn(p, t[j - 1]!, prev, next, 0, top, active, over);
    let lastActive = top;
    while (next[lastActive]! > limit) lastActive--;
    active = lastActive;
    if (active === n && t[j - 1] !== SPACE && (best === null || next[n]! < best.edits)) best = { end: j, edits: next[n]! };
    [prev, next] = [next, prev];
  }
  return best;
};

/** The latest start of a substring ending at `found.end` at `found.edits` from `p`, never at a space. */
const startFor = (p: Uint16Array, t: Uint16Array, text: string, found: Readonly<{ end: number; edits: number }>, limit: number): NearText => {
  const n = p.length;
  const reversed = p.slice().reverse();
  const from = Math.max(0, found.end - n - limit);
  let prev = new Int32Array(n + 1).map((_, i) => i);
  let next = new Int32Array(n + 1);
  for (let k = 1; k <= found.end - from; k++) {
    const at = found.end - k;
    nextColumn(reversed, t[at]!, prev, next, k, n, n, 0);
    if (t[at] !== SPACE && next[n]! === found.edits) return { text: text.slice(at, found.end), edits: found.edits };
    [prev, next] = [next, prev];
  }
  return { text: text.slice(from, found.end), edits: found.edits };
};

/** Over the fields of a document: exact where one holds the passage, else the nearest within allowedEdits(passage), else none. */
export const nearPassage = (passage: string, texts: readonly string[]): NearPassage => nearPassageInFields(passage, texts.map(normalizedSpace));

/** nearPassage over fields already normalized (normalizedSpace), so that a caller judging many passages normalizes them once. */
export const nearPassageInFields = (passage: string, fields: readonly string[]): NearPassage => {
  const p = normalizedSpace(passage);
  if (fields.some((f) => f.includes(p))) return { kind: "exact" };
  const allowance = allowedEdits(p);
  if (allowance === 0) return { kind: "none" };
  const best = fields.reduce<NearText | null>((found, f) => nearestNormalized(p, f, found === null ? allowance : found.edits - 1) ?? found, null);
  return best === null ? { kind: "none" } : { kind: "near", text: best.text, edits: best.edits };
};
