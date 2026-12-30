import ISSUES_FROM_2_7_0 from '../../../fixtures/harper-2.7.0-issues.json';
import { loadRealHarper, type RealHarper } from '../../../helpers/real-harper';
import { createLocalEngine } from '@/lib/codemirror/harper/local-engine';
import { HarperEngineInitError, type EngineLint, type HarperEngine } from '@/lib/codemirror/harper/harper-engine';
import { describeIssue, type IgnoredIssue } from '@/lib/codemirror/harper/ignored-issue';
import { SPECIAL_RULES } from '@/lib/codemirror/harper/lint-to-diagnostic';
import type { GrammarDialect } from '@/lib/codemirror/harper/dialect';

/** The rule and words of each lint, in order. */
function summarise(text: string, lints: EngineLint[]): string[] {
  return lints.map((lint) => `${lint.rule}: ${text.slice(lint.span.start, lint.span.end)}`);
}

/** The records a reader makes by ignoring these lints. */
function ignoreAll(text: string, lints: EngineLint[]): IgnoredIssue[] {
  return lints.map((lint) => describeIssue(text, lint));
}

/** These run the checker the product ships, so an upgrade that changes what we rely on fails here. */
describe('the grammar engine', () => {
  let real: RealHarper;
  const engines: HarperEngine[] = [];

  beforeAll(async () => {
    real = await loadRealHarper();
  }, 60_000);

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.dispose();
  });

  /** An engine for one test. */
  function makeEngine(dialect: GrammarDialect = 'en-GB'): HarperEngine {
    const engine = createLocalEngine(real.harper, real.wasmUrl, dialect);
    engines.push(engine);
    return engine;
  }

  const LONG_SENTENCE =
    'The committee that met on the first day of the month in the large building near the river decided after a very ' +
    'long discussion that the grammer of the document which had been written by several people over many years should ' +
    'be improved before it was sent to the many readers who were waiting for it with great patience.';

  describe('checking', () => {
    it('reports the place, rule, message and fixes of an issue', async () => {
      const text = 'This is a grammer test.';
      const [lint, ...others] = await makeEngine().lint(text);
      expect(others).toEqual([]);
      expect(lint).toMatchObject({ span: { start: 10, end: 17 }, kind: 'Spelling', rule: 'SpellCheck' });
      expect(lint.message).toContain('grammer');
      expect(lint.suggestions).toContainEqual({ text: 'grammar', kind: 'replace' });
    });

    it('counts an emoji before the issue as the editor does', async () => {
      const text = '😀😀 This is a grammer test.';
      expect(summarise(text, await makeEngine().lint(text))).toEqual(['SpellCheck: grammer']);
    });

    it('reports issues in the order of the text', async () => {
      const text = 'He could of went to the the store with a grammer book.';
      expect(summarise(text, await makeEngine().lint(text))).toEqual([
        'ModalOf: could of',
        'RepeatedWords: the the',
        'SpellCheck: grammer',
      ]);
    });

    it('offers to remove or insert text where that is the fix', async () => {
      const engine = makeEngine();
      const offered = [
        ...(await engine.lint('We went there , and left.')),
        ...(await engine.lint('We bought apples, pears and plums.')),
      ].flatMap((lint) => lint.suggestions.map((suggestion) => suggestion.kind));
      expect(offered).toEqual(expect.arrayContaining(['remove', 'insert-after']));
    });

    it('groups issues by rule', async () => {
      const groups = await makeEngine().organizedLints('This is a grammer test.');
      expect(groups.SpellCheck).toHaveLength(1);
    });
  });

  describe('settings', () => {
    it('spells as the dialect does', async () => {
      const british = makeEngine('en-GB');
      expect(summarise('The colour is nice.', await british.lint('The colour is nice.'))).toEqual([]);
      expect(await british.lint('The color is nice.')).toHaveLength(1);
      await british.setDialect('en-US');
      expect(await british.lint('The color is nice.')).toEqual([]);
      expect(await british.lint('The colour is nice.')).toHaveLength(1);
    });

    it('accepts dictionary words until they are cleared', async () => {
      const engine = makeEngine();
      const text = 'We use Zorbify here.';
      expect(await engine.lint(text)).not.toEqual([]);
      await engine.importWords(['Zorbify']);
      expect(await engine.lint(text)).toEqual([]);
      expect(await engine.exportWords()).toEqual(['Zorbify']);
      await engine.clearWords();
      expect(await engine.lint(text)).not.toEqual([]);
    });

    it('switches a rule off and back to its default', async () => {
      const engine = makeEngine();
      const text = 'This is a grammer test.';
      const config = await engine.getLintConfig();
      await engine.setLintConfig({ ...config, SpellCheck: false });
      expect(await engine.lint(text)).toEqual([]);
      await engine.setLintConfig({ ...config, SpellCheck: null });
      expect(await engine.lint(text)).toHaveLength(1);
    });

    it.each(Object.values(SPECIAL_RULES))('has the rule %s, which the product treats specially', async (rule) => {
      expect(await makeEngine().getLintConfig()).toHaveProperty(rule);
    });

    it('explains its rules', async () => {
      const descriptions = await makeEngine().getLintDescriptions();
      expect(descriptions.SpellCheck).toEqual(expect.any(String));
    });
  });

  describe('ignored issues', () => {
    it('hides an ignored issue and nothing else', async () => {
      const engine = makeEngine();
      const text = 'He could of brought the grammer book.';
      const lints = await engine.lint(text);
      const ignored = ignoreAll(text, lints.filter((lint) => lint.rule === 'ModalOf'));
      expect(summarise(text, await engine.lint(text, ignored))).toEqual(['SpellCheck: grammer']);
    });

    it('shows the issues that an ignored one covered', async () => {
      const engine = makeEngine();
      const lints = await engine.lint(LONG_SENTENCE);
      expect(lints.map((lint) => lint.rule)).toEqual(['LongSentences']);
      const ignored = ignoreAll(LONG_SENTENCE, lints);
      const uncovered = await engine.lint(LONG_SENTENCE, ignored);
      expect(summarise(LONG_SENTENCE, uncovered)).toEqual(['SpellCheck: grammer']);
      expect(await engine.lint(LONG_SENTENCE, [...ignored, ...ignoreAll(LONG_SENTENCE, uncovered)])).toEqual([]);
    });

    it('keeps nothing ignored after the check', async () => {
      const engine = makeEngine();
      const text = 'This is a grammer test.';
      const ignored = ignoreAll(text, await engine.lint(text));
      expect(await engine.lint(text, ignored)).toEqual([]);
      expect(await engine.lint(text)).toHaveLength(1);
    });

    it('hides an issue whose ignored rule the checker no longer has', async () => {
      const engine = makeEngine();
      const text = 'This is a grammer test.';
      const [record] = ignoreAll(text, await engine.lint(text));
      expect(await engine.lint(text, [{ ...record, rule: 'RetiredRule' }])).toEqual([]);
      expect(await engine.lint(text, [{ ...record, rule: 'LongSentences' }])).toHaveLength(1);
    });

    it('stays hidden when only the spacing or other parts of the passage change', async () => {
      const engine = makeEngine();
      const text = 'We know this grammer is not good. The end.';
      const ignored = ignoreAll(text, await engine.lint(text));
      expect(ignored).toHaveLength(1);
      expect(await engine.lint('We know this\ngrammer is not good. The end.', ignored)).toEqual([]);
      expect(await engine.lint('Listen to me. We know this grammer is not good. It ends.', ignored)).toEqual([]);
    });

    it.each([
      ['with the end of the sentence', 'We will recieve a letter', 'We will recieve a letter.'],
      ['after the sentence', 'We will recieve a letter.', 'We will recieve a letter. It is good.'],
      ['right after the issue', 'We will recieve', 'We will recieve a letter.'],
    ])('stays hidden when the writer goes on %s', async (_where, text, longer) => {
      const engine = makeEngine();
      const ignored = ignoreAll(text, await engine.lint(text));
      expect(ignored).toHaveLength(1);
      expect(await engine.lint(longer)).toHaveLength(1);
      expect(await engine.lint(longer, ignored)).toEqual([]);
    });

    it.each([
      ['a word before it', 'We know that grammer is not good.'],
      ['a word after it', 'We know this grammer was not good.'],
      ['the flagged word', 'We know this grammerr is not good.'],
      ['the end of the word after it', 'We know this grammer isn\'t good.'],
    ])('is shown again after an edit to %s', async (_what, edited) => {
      const engine = makeEngine();
      const text = 'We know this grammer is not good.';
      const ignored = ignoreAll(text, await engine.lint(text));
      expect(await engine.lint(edited, ignored)).toHaveLength(1);
    });

    it('hides one of two uses of a word that follow the same word', async () => {
      const engine = makeEngine();
      const text = 'We like the grammer of cats. You hate the grammer of dogs.';
      const lints = await engine.lint(text);
      expect(lints).toHaveLength(2);
      expect(await engine.lint(text, ignoreAll(text, lints.slice(0, 1)))).toEqual([lints[1]]);
      expect(await engine.lint(text, ignoreAll(text, lints.slice(1)))).toEqual([lints[0]]);
    });

    it.each([
      'We saw teh cat today. They saw teh dog there.',
      'There is alot of cats. There is alot of dogs.',
    ])('reports the other use of a word as before in: %s', async (text) => {
      const engine = makeEngine();
      const before = await engine.lint(text);
      const [first, second, ...others] = before;
      expect(others).toEqual([]);
      const ignored = ignoreAll(text, [first]);
      // Ignores whatever else is reported on the first use too.
      for (;;) {
        const lints = await engine.lint(text, ignored);
        expect(lints.at(-1)).toEqual(second);
        if (lints.length === 1) break;
        ignored.push(...ignoreAll(text, lints.slice(0, -1)));
      }
    });

    it('keeps the issue of one use after the ones over it were ignored on both', async () => {
      const engine = makeEngine();
      const text = 'There is alot of dogs. There is alot of cats.';
      const ignored = ignoreAll(text, await engine.lint(text));
      const [first, second] = await engine.lint(text, ignored);
      expect(first.rule).toBe(second.rule);
      const after = await engine.lint(text, [...ignored, ...ignoreAll(text, [first])]);
      expect(after.at(-1)).toEqual(second);
    });

    it('shows a use that only an ignored issue covered, although another use is ignored', async () => {
      const engine = makeEngine();
      const text = `We like the grammer of cats. ${LONG_SENTENCE.replace('that the grammer', 'about the grammer')}`;
      const lints = await engine.lint(text);
      expect(summarise(text, lints.slice(0, 1))).toEqual(['SpellCheck: grammer']);
      expect(lints.slice(1).map((lint) => lint.rule)).toEqual(['LongSentences']);
      const remaining = await engine.lint(text, ignoreAll(text, lints));
      expect(summarise(text, remaining)).toEqual(['SpellCheck: grammer']);
      expect(remaining[0].span.start).toBeGreaterThan(lints[1].span.start);
    });

    it.each([
      ['Grammer', 'Grammer rules here are hard.'],
      ['the the', 'the the cat sat.'],
    ])('does not carry over from the passage "%s" to another one', async (alone, passage) => {
      const engine = makeEngine();
      const ignored = ignoreAll(alone, await engine.lint(alone));
      expect(ignored).not.toEqual([]);
      expect(await engine.lint(alone, ignored)).toEqual([]);
      expect(await engine.lint(passage, ignored)).toEqual(await engine.lint(passage));
    });

    it('hides one of two uses of the same word', async () => {
      const engine = makeEngine();
      const text = 'Some grammer is good. Other grammer is bad.';
      const lints = await engine.lint(text);
      expect(lints).toHaveLength(2);
      expect(await engine.lint(text, ignoreAll(text, lints.slice(0, 1)))).toEqual([lints[1]]);
    });
  });

  describe('issues ignored with version 2.7.0 of the checker', () => {
    it.each(ISSUES_FROM_2_7_0)('stay hidden in: $passage', async ({ passage, issues }) => {
      expect(await makeEngine().lint(passage, issues)).toEqual([]);
    });
  });

  describe('loading', () => {
    it('reports an engine that does not load, and tries again on the next call', async () => {
      const setup = jest.fn<Promise<void>, []>().mockRejectedValueOnce(new Error('no engine')).mockResolvedValue();
      class FlakyLinter extends real.harper.LocalLinter {
        async setup() {
          await setup();
        }
      }
      const engine = createLocalEngine({ ...real.harper, LocalLinter: FlakyLinter }, real.wasmUrl, 'en-GB');
      engines.push(engine);
      await expect(engine.setup()).rejects.toThrow(HarperEngineInitError);
      await expect(engine.setup()).resolves.toBeUndefined();
    });

    it('comes back after it was disposed of, on the dialect last set', async () => {
      const engine = makeEngine('en-GB');
      await engine.setDialect('en-US');
      await engine.dispose();
      expect(await engine.lint('The color is nice.')).toEqual([]);
    });

    it('can be disposed of before it was loaded', async () => {
      await expect(makeEngine().dispose()).resolves.toBeUndefined();
    });

    it('gives up on an issue the checker keeps reporting', async () => {
      class StubbornLinter extends real.harper.LocalLinter {
        async ignoreLints() {}
      }
      const engine = createLocalEngine({ ...real.harper, LocalLinter: StubbornLinter }, real.wasmUrl, 'en-GB');
      engines.push(engine);
      const text = 'He could of brought the grammer book.';
      const lints = await engine.lint(text);
      expect(await engine.lint(text, ignoreAll(text, lints.slice(0, 1)))).toEqual(lints.slice(1));
    });
  });
});
