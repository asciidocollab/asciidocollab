/**
 * @file The {@link HarperEngine} over `harper.js` itself. The grammar worker runs it in the browser, and
 * the tests run it on the installed engine.
 *
 * It receives the `harper.js` module instead of importing it, so only the worker ever bundles the engine.
 */
import type { Lint, LocalLinter, Suggestion } from 'harper.js';
import type { GrammarDialect } from './dialect';
import {
  HarperEngineInitError,
  type EngineLint,
  type EngineSuggestion,
  type HarperEngine,
} from './harper-engine';
import { describeIssue, isIgnored, type IgnoredIssue } from './ignored-issue';

/** What this module needs from `harper.js`. */
export type HarperModule = Pick<
  typeof import('harper.js'),
  'createBinaryModuleFromUrl' | 'Dialect' | 'LocalLinter' | 'SuggestionKind'
>;

/** Harper parses our passages as plain prose: the AsciiDoc markup is already stripped upstream. */
const LINT_OPTIONS = { language: 'plaintext' } as const;

/** A lint in the engine's memory beside the plain data made from it. */
interface ReportedLint {
  /** The engine's own object, which only the engine can use. */
  readonly raw: Lint;
  /** The same lint as plain data. */
  readonly lint: EngineLint;
}

/** Whether two lints of one passage are the same one. */
function isSame(a: EngineLint, b: EngineLint): boolean {
  return a.rule === b.rule && a.span.start === b.span.start && a.span.end === b.span.end;
}

/** Whether two lints share text, so that Harper reports only one of them. */
function overlap(a: EngineLint, b: EngineLint): boolean {
  return a.span.start < b.span.end && b.span.start < a.span.end;
}

/** Orders lints as they come in the text. */
function byPlace(a: EngineLint, b: EngineLint): number {
  return a.span.start - b.span.start || a.span.end - b.span.end;
}

/** How much text a lint flags. */
function flaggedLength({ span }: EngineLint): number {
  return span.end - span.start;
}

/**
 * Creates an engine that loads on its first call.
 *
 * @param harper - The `harper.js` module.
 * @param wasmUrl - Where to load the engine's WebAssembly from.
 * @param dialect - The dialect to start on.
 * @returns The engine. A failed load is not remembered, so the next call tries again.
 */
export function createLocalEngine(harper: HarperModule, wasmUrl: string, dialect: GrammarDialect): HarperEngine {
  let currentDialect = dialect;
  let linter: LocalLinter | null = null;

  /** Harper's name for one of our dialects. */
  function dialectValue(name: GrammarDialect) {
    return name === 'en-US' ? harper.Dialect.American : harper.Dialect.British;
  }

  /** The ready linter, loaded when there is none. */
  async function ensureLinter(): Promise<LocalLinter> {
    if (linter) return linter;
    try {
      const binary = harper.createBinaryModuleFromUrl(wasmUrl, 'full');
      const created = new harper.LocalLinter({ binary, dialect: dialectValue(currentDialect) });
      await created.setup();
      linter = created;
      return created;
    } catch (error) {
      throw new HarperEngineInitError('Harper WASM engine failed to initialise', { cause: error });
    }
  }

  /** Copies a suggestion out of the engine's memory. */
  function toEngineSuggestion(suggestion: Suggestion): EngineSuggestion {
    const kind = suggestion.kind();
    return {
      text: suggestion.get_replacement_text(),
      kind:
        kind === harper.SuggestionKind.Remove
          ? 'remove'
          : (kind === harper.SuggestionKind.InsertAfter ? 'insert-after' : 'replace'),
    };
  }

  /** Copies a lint out of the engine's memory. */
  function toEngineLint(raw: Lint, rule: string): EngineLint {
    const span = raw.span();
    return {
      span: { start: span.start, end: span.end },
      kind: raw.lint_kind(),
      rule,
      message: raw.message(),
      suggestions: raw.suggestions().map((suggestion) => toEngineSuggestion(suggestion)),
    };
  }

  /**
   * Checks a passage once, in the order of the text.
   *
   * It asks for the lints by rule because a lint cannot name its own rule. The set of lints is the one a
   * plain check returns.
   */
  async function check(active: LocalLinter, passage: string): Promise<ReportedLint[]> {
    const groups = await active.organizedLints(passage, LINT_OPTIONS);
    return Object.entries(groups)
      .flatMap(([rule, lints]) => lints.map((raw) => ({ raw, lint: toEngineLint(raw, rule) })))
      .toSorted((a, b) => byPlace(a.lint, b.lint));
  }

  /**
   * Checks a passage without the issues the reader ignored.
   *
   * Harper reports only one of several overlapping issues, so dropping an ignored one from its answer
   * would also hide what it covered. It is ignored in the engine instead, and the passage checked again,
   * until nothing ignored is reported.
   *
   * Harper tells issues apart by little more than the word before them, so ignoring one use of a word can
   * take another use away, or leave a lesser issue in its place. Such an issue is put back. The longest
   * issues are ignored first, so that a use they cover is seen before its twin takes it away.
   *
   * The engine forgets it all afterwards: what is ignored belongs to
   * one file, and the engine serves every file.
   */
  async function checkWithout(
    active: LocalLinter,
    passage: string,
    ignored: readonly IgnoredIssue[],
  ): Promise<EngineLint[]> {
    const knownRules: ReadonlySet<string> = new Set(Object.keys(await active.getLintConfig()));
    const handled: EngineLint[] = [];
    let kept: EngineLint[] = [];
    let justIgnored: EngineLint[] = [];
    try {
      for (;;) {
        const reported = await check(active, passage);
        const isHidden = ({ lint }: ReportedLint) => isIgnored(describeIssue(passage, lint), ignored, knownRules);
        // What the last ignored issues covered may take the place of another issue. Anything else new
        // only shows because the engine dropped the issue that was there.
        const wasCovered = ({ lint }: ReportedLint) => justIgnored.some((other) => overlap(other, lint));
        const takenAway = kept.filter(
          (lint) =>
            !reported.some((entry) => isSame(entry.lint, lint)) &&
            !reported.some((entry) => overlap(entry.lint, lint) && wasCovered(entry) && !isHidden(entry)),
        );
        const current = reported.filter(
          (entry) => wasCovered(entry) || !takenAway.some((lint) => overlap(lint, entry.lint)),
        );
        kept = [...current.filter((entry) => !isHidden(entry)).map(({ lint }) => lint), ...takenAway];
        const fresh = current.filter(
          (entry) => isHidden(entry) && !handled.some((lint) => isSame(lint, entry.lint)),
        );
        if (fresh.length === 0) return kept.toSorted(byPlace);
        const longest = Math.max(...fresh.map(({ lint }) => flaggedLength(lint)));
        const next = fresh.filter(({ lint }) => flaggedLength(lint) === longest);
        justIgnored = next.map(({ lint }) => lint);
        handled.push(...justIgnored);
        await active.ignoreLints(passage, next.map(({ raw }) => raw));
      }
    } finally {
      await active.clearIgnoredLints();
    }
  }

  return {
    async setup() {
      await ensureLinter();
    },
    async lint(passage, ignored = []) {
      const active = await ensureLinter();
      if (ignored.length > 0) return checkWithout(active, passage, ignored);
      const reported = await check(active, passage);
      return reported.map(({ lint }) => lint);
    },
    async organizedLints(passage) {
      const active = await ensureLinter();
      const groups = await active.organizedLints(passage, LINT_OPTIONS);
      return Object.fromEntries(
        Object.entries(groups).map(([rule, lints]) => [rule, lints.map((raw) => toEngineLint(raw, rule))]),
      );
    },
    async importWords(words) {
      const active = await ensureLinter();
      await active.importWords(words);
    },
    async clearWords() {
      const active = await ensureLinter();
      await active.clearWords();
    },
    async exportWords() {
      const active = await ensureLinter();
      return active.exportWords();
    },
    async setDialect(next) {
      currentDialect = next; // kept, so an engine loaded later starts on it
      const active = await ensureLinter();
      await active.setDialect(dialectValue(next));
    },
    async getLintConfig() {
      const active = await ensureLinter();
      return active.getLintConfig();
    },
    async setLintConfig(config) {
      const active = await ensureLinter();
      await active.setLintConfig(config);
    },
    async getLintDescriptions() {
      const active = await ensureLinter();
      return active.getLintDescriptions();
    },
    async dispose() {
      const active = linter;
      linter = null;
      await active?.dispose();
    },
  };
}
