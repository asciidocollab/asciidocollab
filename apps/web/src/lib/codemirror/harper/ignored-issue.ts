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
  groupBy,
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
  /** Whether its words stand in several places of the file, so that only the very same context tells which. */
  exactOnly?: boolean;
}

/** The rest of a word: a letter or digit, or a sign that joins the next letter to the word. */
const WORD_GOES_ON = /^(?:['’-]?\p{L}|\p{N}|\p{M})/u;

/** The beginning of a word that goes on: as {@link WORD_GOES_ON}, from the other side. */
const WORD_BEGAN_BEFORE = /(?:\p{L}['’-]?|\p{N}|\p{M})$/u;

/**
 * Whether the words around an issue are the saved ones. Unless only the same context counts, there may be
 * more in front of them and after them. A side without words can only gain some after the issue, and only when the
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

/**
 * Tells whether the reader ignored this issue.
 *
 * A record whose rule the checker no longer has matches any rule: a renamed or merged rule reports the
 * same words under another name, and the reader has already judged them.
 *
 * Writing more in front of or after the saved words does not bring back what was ignored there, as long as
 * the file has them in one place only. Otherwise one ignored issue could hide others.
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

/** How many characters of its saved words an ignored issue is looked up by. */
const LOOKUP_LENGTH = 6;

/** An ignored issue that could be in a passage. */
export interface IgnoredIssuePlaces {
  /** The ignored issue. */
  readonly issue: IgnoredIssue;
  /** How often its flagged words stand between the saved ones in the passage. */
  readonly places: number;
}

/** Writes text without white space, since whether some stood between the saved parts is not saved. */
function compact(text: string): string {
  return normalise(text).replaceAll(' ', '');
}

/** The saved words as they stand in a passage. Of long flagged text, only the beginning is kept as it was. */
function savedWords({ before, text, after }: IgnoredIssue): string {
  // One character less than is kept, because a character pair on the cut is left out.
  return compact(text.length < LONG_TEXT_END ? before + text + after : before + firstCharacters(text, LONG_TEXT_END - 1));
}

/** An ignored issue, prepared for looking up. */
interface SavedIssue {
  readonly issue: IgnoredIssue;
  /** Its saved words, without white space. */
  readonly words: string;
  /** Whether they begin with a whole word, and not with a sign or a word that was cut. */
  readonly wordFirst: boolean;
  /** Whether they end with a whole word. */
  readonly wordLast: boolean;
}

/** Prepares an ignored issue. A side as long as the limit counts as cut, less one for a character pair on the cut. */
function prepare(issue: IgnoredIssue): SavedIssue {
  const words = savedWords(issue);
  const cutStart = issue.before.length >= IGNORED_ISSUE_CONTEXT_MAX_LEN - 1;
  const cutEnd = issue.after.length >= IGNORED_ISSUE_CONTEXT_MAX_LEN - 1 || issue.text.length >= LONG_TEXT_END;
  return {
    issue,
    words,
    wordFirst: !cutStart && /^[\p{L}\p{N}\p{M}]/u.test(words),
    wordLast: !cutEnd && /[\p{L}\p{N}\p{M}]$/u.test(words),
  };
}

/** How many characters around a place tell whether a word goes on there: a sign and a character pair. */
const WORD_EDGE = 3;

/**
 * Prepares a file's ignored issues for looking up. A long book has thousands of passages, and may have
 * thousands of ignored issues, so a passage is not compared with each: every position in it is looked up.
 *
 * @param ignored - The reader's ignored issues in the file.
 * @returns A function that finds those whose saved words stand in a passage, as whole words. No other could match
 * there.
 */
export function indexIgnoredIssues(ignored: readonly IgnoredIssue[]): (passage: string) => IgnoredIssuePlaces[] {
  const prepared = ignored
    .map((issue) => prepare(issue))
    .filter(({ words }) => words !== '');
  const byStart = groupBy(prepared, ({ words }) => words.slice(0, LOOKUP_LENGTH));
  const lengths = new Set(prepared.map(({ words }) => Math.min(words.length, LOOKUP_LENGTH)));

  return (passage) => {
    const written = normalise(passage);
    // Where each character that is not white space stands in the passage.
    const origins: number[] = [];
    for (let index = 0; index < written.length; index++) if (written[index] !== ' ') origins.push(index);
    const text = written.replaceAll(' ', '');

    /** Whether the words, found at a position, are whole ones there. */
    const areWhole = ({ words, wordFirst, wordLast }: SavedIssue, position: number): boolean => {
      const start = origins[position];
      const end = origins[position + words.length - 1] + 1;
      return (
        (!wordFirst || !WORD_BEGAN_BEFORE.test(written.slice(Math.max(0, start - WORD_EDGE), start))) &&
        (!wordLast || !WORD_GOES_ON.test(written.slice(end, end + WORD_EDGE)))
      );
    };

    const places = new Map<IgnoredIssue, number>();
    for (let position = 0; position < text.length; position++) {
      for (const length of lengths) {
        if (position + length > text.length) continue;
        for (const saved of byStart.get(text.slice(position, position + length)) ?? []) {
          if (!text.startsWith(saved.words, position) || !areWhole(saved, position)) continue;
          places.set(saved.issue, (places.get(saved.issue) ?? 0) + 1);
        }
      }
    }
    return [...places].map(([issue, count]) => ({ issue, places: count }));
  };
}
