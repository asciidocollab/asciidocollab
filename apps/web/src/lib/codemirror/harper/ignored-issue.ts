/**
 * @file What identifies an ignored grammar issue, and when a reported issue is one of them.
 *
 * An issue is known by its rule, its words and the words right around them, never by its position or by
 * anything private to the checker. Text added elsewhere therefore leaves an ignore alone, an edit to the
 * passage itself ends it, and a new version of the checker has nothing to invalidate.
 */
import {
  IGNORED_ISSUE_CONTEXT_MAX_LEN,
  IGNORED_ISSUE_TEXT_MAX_LEN,
  type IgnoredIssue,
} from '@asciidocollab/shared';
import type { EngineLint } from './harper-engine';

export type { IgnoredIssue } from '@asciidocollab/shared';

/** How many words are kept on each side of the flagged ones. */
const CONTEXT_WORDS = 3;

/** How much is kept of each end of flagged text that is too long to keep whole. */
const LONG_TEXT_END = 900;

/** The parts of a reported issue that identify it. */
type ReportedIssue = Pick<EngineLint, 'rule' | 'span'>;

/** Writes text as it is stored and compared: single spaces, and only characters that can be stored. */
function normalise(text: string): string {
  return text.replaceAll(/\p{Surrogate}|\0/gu, '\uFFFD').replaceAll(/\s+/gu, ' ').trim();
}

/** Keeps the first `maximum` characters, without half a character pair at the cut. */
function firstCharacters(text: string, maximum: number): string {
  return text.slice(0, maximum).replace(/\p{Surrogate}$/u, '');
}

/** Keeps the last `maximum` characters, without half a character pair at the cut. */
function lastCharacters(text: string, maximum: number): string {
  return text.slice(-maximum).replace(/^\p{Surrogate}/u, '');
}

/** A short number that changes when the text does (FNV-1a), to notice an edit in the part not kept. */
function checksum(text: string): string {
  let value = 0x81_1C_9D_C5;
  for (const byte of new TextEncoder().encode(text)) value = Math.imul(value ^ byte, 0x01_00_01_93);
  return (value >>> 0).toString(16);
}

/** Shortens flagged text over the limit to its two ends, with its length and checksum between them. */
function shorten(text: string): string {
  if (text.length <= IGNORED_ISSUE_TEXT_MAX_LEN) return text;
  const marker = ` […${text.length}:${checksum(text)}…] `;
  return firstCharacters(text, LONG_TEXT_END) + marker + lastCharacters(text, LONG_TEXT_END);
}

/**
 * Describes a reported issue in the form that is saved and compared.
 *
 * @param passage - The passage the issue was reported in, which its span refers to.
 * @param issue - The reported issue.
 * @returns The rule, the flagged words and their context.
 */
export function describeIssue(passage: string, issue: ReportedIssue): IgnoredIssue {
  const wordsBefore = normalise(passage.slice(0, issue.span.start)).split(' ');
  const wordsAfter = normalise(passage.slice(issue.span.end)).split(' ');
  return {
    rule: issue.rule,
    text: shorten(normalise(passage.slice(issue.span.start, issue.span.end))),
    before: lastCharacters(wordsBefore.slice(-CONTEXT_WORDS).join(' '), IGNORED_ISSUE_CONTEXT_MAX_LEN),
    after: firstCharacters(wordsAfter.slice(0, CONTEXT_WORDS).join(' '), IGNORED_ISSUE_CONTEXT_MAX_LEN),
  };
}

/** An ignored issue as it is compared with the issues of one passage. */
export interface IgnoredIssueInFile extends IgnoredIssue {
  /** Whether the passage it was ignored in is still in the file as it was, so only the very same words count. */
  exactOnly?: boolean;
}

/** The rest of a word: a letter or digit, or a sign that joins the next letter to the word. */
const WORD_GOES_ON = /^(?:['’-]?\p{L}|\p{N}|\p{M})/u;

/** The beginning of a word that goes on: as {@link WORD_GOES_ON}, from the other side. */
const WORD_BEGAN_BEFORE = /(?:\p{L}['’-]?|\p{N}|\p{M})$/u;

/**
 * Whether the words around an issue are the saved ones. When the passage has changed, there may be more in
 * front of them and after them. A side without words can only gain some after the issue, and only when the
 * words before it still tell it from the same words elsewhere.
 */
function hasContext(issue: IgnoredIssue, record: IgnoredIssueInFile): boolean {
  if (issue.before === record.before && issue.after === record.after) return true;
  if (record.exactOnly || record.before === '') {
    return !record.exactOnly && issue.before === '' && record.after !== '' && startsWithWords(issue.after, record.after);
  }
  return endsWithWords(issue.before, record.before) && startsWithWords(issue.after, record.after);
}

/** Whether `text` begins with these whole words. */
function startsWithWords(text: string, words: string): boolean {
  return words === '' || (text.startsWith(words) && !WORD_GOES_ON.test(text.slice(words.length)));
}

/** Whether `text` ends with these whole words. */
function endsWithWords(text: string, words: string): boolean {
  return text.endsWith(words) && !WORD_BEGAN_BEFORE.test(text.slice(0, -words.length));
}

/** Whether context this short was cut off by the edge of the passage. */
function reachesEdge(context: string): boolean {
  return context === '' || context.split(' ').length < CONTEXT_WORDS;
}

/**
 * Tells whether a passage is still as it was where an issue was ignored.
 *
 * @param passage - A passage of the file.
 * @param record - The ignored issue.
 * @returns True when the saved words are there, at the edges of the passage where they were.
 */
export function isAtHome(passage: string, record: IgnoredIssue): boolean {
  // Whether there was a space between the parts is not saved, so none are compared.
  const text = normalise(passage).replaceAll(' ', '');
  const saved = (record.before + record.text + record.after).replaceAll(' ', '');
  const atStart = reachesEdge(record.before);
  const atEnd = reachesEdge(record.after);
  if (atStart && atEnd) return text === saved;
  if (atStart) return text.startsWith(saved);
  return atEnd ? text.endsWith(saved) : text.includes(saved);
}

/**
 * Tells whether the reader ignored this issue.
 *
 * A record whose rule the checker no longer has matches any rule: a renamed or merged rule reports the
 * same words under another name, and the reader has already judged them.
 *
 * Writing more in front of or after the saved words does not bring back what was ignored there. That only
 * goes for a passage that changed: while it is in the file as it was, the same words elsewhere are another
 * issue.
 *
 * @param issue - The issue, as {@link describeIssue} wrote it.
 * @param ignored - The reader's records for the file.
 * @param knownRules - Every rule name the running checker has.
 * @returns True when a record matches.
 */
export function isIgnored(
  issue: IgnoredIssue,
  ignored: readonly IgnoredIssueInFile[],
  knownRules: ReadonlySet<string>,
): boolean {
  return ignored.some(
    (record) =>
      record.text === issue.text &&
      hasContext(issue, record) &&
      (record.rule === issue.rule || !knownRules.has(record.rule)),
  );
}

/**
 * Narrows a file's records to those that could match an issue in one passage, so a passage is checked
 * again only when a record about it is added.
 *
 * @param passage - The passage about to be checked.
 * @param ignored - The reader's records for the file.
 * @returns The records whose words all occur in the passage.
 */
export function couldMatch(passage: string, ignored: readonly IgnoredIssue[]): IgnoredIssue[] {
  const text = normalise(passage);
  return ignored.filter(
    (record) =>
      // Shortened text holds a marker, so only its beginning occurs in the passage. It is one character
      // shorter when a character pair fell on the cut.
      text.includes(firstCharacters(record.text, LONG_TEXT_END - 1)) &&
      text.includes(record.before) &&
      text.includes(record.after),
  );
}
