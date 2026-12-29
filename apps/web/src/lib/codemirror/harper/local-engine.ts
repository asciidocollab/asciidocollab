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

/** Names a lint within one passage. */
function lintKey({ rule, span }: EngineLint): string {
  return `${rule}:${span.start}:${span.end}`;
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
      .toSorted((a, b) => a.lint.span.start - b.lint.span.start || a.lint.span.end - b.lint.span.end);
  }

  /**
   * Checks a passage without the issues the reader ignored.
   *
   * Harper reports only one of several overlapping issues, so dropping an ignored one from its answer
   * would also hide what it covered. It is ignored in the engine instead, and the passage checked again,
   * until nothing ignored is reported. The engine forgets it all afterwards: what is ignored belongs to
   * one file, and the engine serves every file.
   */
  async function checkWithout(
    active: LocalLinter,
    passage: string,
    ignored: readonly IgnoredIssue[],
  ): Promise<EngineLint[]> {
    const knownRules: ReadonlySet<string> = new Set(Object.keys(await active.getLintConfig()));
    const handled = new Set<string>();
    try {
      for (;;) {
        const reported = await check(active, passage);
        const hidden = reported.filter(({ lint }) => isIgnored(describeIssue(passage, lint), ignored, knownRules));
        const fresh = hidden.filter(({ lint }) => !handled.has(lintKey(lint)));
        if (fresh.length === 0) {
          return reported.filter((entry) => !hidden.includes(entry)).map(({ lint }) => lint);
        }
        for (const { lint } of fresh) handled.add(lintKey(lint));
        await active.ignoreLints(passage, fresh.map(({ raw }) => raw));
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
