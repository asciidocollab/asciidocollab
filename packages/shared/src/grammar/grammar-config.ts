/**
 * @file The single validation authority for grammar-feature inputs (feature 042): dictionary terms and
 * the enforced English dialect. Both the API boundary and the web layer import these zod schemas, so
 * there is no parallel validation path (contracts/api.md §Validation authority).
 */

import { z } from 'zod';

/** Maximum length of a project-dictionary term. */
export const DICTIONARY_TERM_MAX_LEN = 128;

/** Maximum length of the rule name kept with an ignored issue. */
export const IGNORED_ISSUE_RULE_MAX_LEN = 100;

/** Maximum length of the flagged words kept with an ignored issue. */
export const IGNORED_ISSUE_TEXT_MAX_LEN = 2000;

/** Maximum length of the context kept on each side of an ignored issue. */
export const IGNORED_ISSUE_CONTEXT_MAX_LEN = 100;

/** True when a term contains whitespace or a C0/DEL/C1 control character (checked by code point). */
function hasWhitespaceOrControl(term: string): boolean {
  for (const char of term) {
    const code = char.codePointAt(0) ?? 0;
    // `code <= 0x20` covers space and all C0 control characters (tab, newline, …); 0x7F–0x9F is DEL + C1.
    if (code <= 0x20 || (code >= 0x7F && code <= 0x9F)) return true;
  }
  return false;
}

/**
 * A project-dictionary term (Principle IX — validated at the boundary as inert text): trimmed,
 * non-empty, at most {@link DICTIONARY_TERM_MAX_LEN} characters, and free of whitespace and control
 * characters (a term is a single word/acronym, never a phrase or a line).
 */
export const dictionaryTermSchema = z
  .string()
  .trim()
  .min(1, { error: 'A dictionary term must not be empty.' })
  .max(DICTIONARY_TERM_MAX_LEN, { error: `A dictionary term must be at most ${DICTIONARY_TERM_MAX_LEN} characters.` })
  .refine((term) => !hasWhitespaceOrControl(term), {
    error: 'A dictionary term must not contain whitespace or control characters.',
  });

/** The English dialects grammar checking can enforce (mirrors the web `GrammarDialect`). */
export const grammarDialectSchema = z.enum(['en-GB', 'en-US']);

/** A validated English dialect. */
export type GrammarDialect = z.infer<typeof grammarDialectSchema>;

/** Body of a request to add a term to the project dictionary. */
export const addDictionaryTermSchema = z.object({ term: dictionaryTermSchema }).strict();

/**
 * Builds the schema of one text field of an ignored issue.
 *
 * It refuses what the database cannot store: a NUL character, and half of a character pair.
 *
 * @param maximum - The most characters the field may hold.
 * @returns The schema.
 */
function storableText(maximum: number) {
  return z
    .string()
    .max(maximum, { error: `Must be at most ${maximum} characters.` })
    .refine((text) => !text.includes('\0') && !/\p{Surrogate}/u.test(text), {
      error: 'Must not contain characters that cannot be stored.',
    });
}

/**
 * A grammar issue its reader chose to ignore: the rule, the flagged words, and the words around them.
 * It holds nothing in the checker's own format, so it outlives any version of the checker.
 */
export const ignoredIssueSchema = z
  .object({
    rule: storableText(IGNORED_ISSUE_RULE_MAX_LEN).min(1, { error: 'Must not be empty.' }),
    text: storableText(IGNORED_ISSUE_TEXT_MAX_LEN),
    before: storableText(IGNORED_ISSUE_CONTEXT_MAX_LEN),
    after: storableText(IGNORED_ISSUE_CONTEXT_MAX_LEN),
  })
  .strict();

/** A validated ignored issue. */
export type IgnoredIssue = z.infer<typeof ignoredIssueSchema>;
