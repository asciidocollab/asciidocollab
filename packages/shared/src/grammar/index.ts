/** @file Barrel for the grammar feature's shared validation schemas and wire DTOs (feature 042). */

export {
  DICTIONARY_TERM_MAX_LEN,
  IGNORED_ISSUE_RULE_MAX_LEN,
  IGNORED_ISSUE_TEXT_MAX_LEN,
  IGNORED_ISSUE_CONTEXT_MAX_LEN,
  dictionaryTermSchema,
  grammarDialectSchema,
  addDictionaryTermSchema,
  ignoredIssueSchema,
  type GrammarDialect,
  type IgnoredIssue,
} from './grammar-config';

export type {
  DictionaryTermDto,
  DictionaryListDto,
  IgnoredIssueDto,
  IgnoredIssueListDto,
} from './grammar.dto';
