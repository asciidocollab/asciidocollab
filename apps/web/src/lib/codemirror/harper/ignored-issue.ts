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

/** The rest of a word: a letter or digit, or a sign that joins the next letter to the word. */
const WORD_GOES_ON = /^(?:['’-]?\p{L}|\p{N}|\p{M})/u;

/** Whether the words around an issue are the saved ones, perhaps with more after them. */
function hasContext(issue: IgnoredIssue, record: IgnoredIssue): boolean {
  if (issue.before !== record.before || !issue.after.startsWith(record.after)) return false;
  // Without a word on either side, nothing would tell the issue from the same words in any other passage.
  if (record.after === '') return record.before !== '' || issue.after === '';
  return !WORD_GOES_ON.test(issue.after.slice(record.after.length));
}

/**
 * Tells whether the reader ignored this issue.
 *
 * A record whose rule the checker no longer has matches any rule: a renamed or merged rule reports the
 * same words under another name, and the reader has already judged them.
 *
 * The words after the issue only have to begin as they did, so typing on at the end of a passage does not
 * bring back what was ignored there.
 *
 * @param issue - The issue, as {@link describeIssue} wrote it.
 * @param ignored - The reader's records for the file.
 * @param knownRules - Every rule name the running checker has.
 * @returns True when a record matches.
 */
export function isIgnored(
  issue: IgnoredIssue,
  ignored: readonly IgnoredIssue[],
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
