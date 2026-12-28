/**
 * @file Holds what the theme editor says about each setting against the renderer that ships.
 *
 * The facts say which words a setting accepts and what a wrong value does. They come from the
 * renderer's documentation and from corrections people wrote, and both can be wrong or go out of date
 * with a new version of the gem. So this renders small documents, each with one kind of block, and
 * looks at whether the PDF changes: a word that is accepted must change it, and a wrong value must do
 * what the facts say.
 *
 * Run with the built wasm engine, through jest.engine.config.cjs.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { judgeWrittenValue, themeSettingFacts } from '@asciidocollab/shared/theme';
import type { SettingFact, ValueForm } from '@asciidocollab/shared/theme';

const HARNESS = path.join(__dirname, 'render-themes.mjs');
const FIXTURES = path.join(__dirname, 'fixtures', 'theme-facts');
const TIMEOUT = 10 * 60 * 1000;

/** What came out of one render. */
interface Render {
  /** The same for two themes that make the same PDF. */
  readonly digest?: string;
  readonly mediaBox?: string;
  /** Why there is no PDF. */
  readonly error?: string;
}

/** A theme as flat settings on top of the rich theme, each value as an author would write it. */
type Settings = Readonly<Record<string, string>>;

/** The document that has the block a setting changes, by the first part of its name. */
const DOCUMENTS: Readonly<Record<string, readonly string[]>> = {
  text: ['base', 'prose', 'quotes', 'link', 'codespan', 'mark', 'kbd', 'button', 'menu', 'role', 'thematic-break'],
  abstract: ['abstract'],
  admonitions: ['admonition'],
  code: ['code', 'conum', 'callout-list', 'caption'],
  quotes: ['quote', 'verse'],
  blocks: ['example', 'sidebar'],
  lists: ['list', 'ulist', 'olist', 'description-list'],
  tables: ['table'],
  images: ['image', 'svg'],
  headings: ['heading'],
  'title-page': ['title-page'],
  running: ['header', 'footer'],
};

/** Where a setting shows, when that is not simply in the document for its part of the theme. */
interface Context {
  readonly document?: string;
  /** What else the theme needs. */
  readonly settings?: Settings;
}

const HEADER_IMAGE = "'image:logo.svg[fit=none,pdfwidth=10]'";

/** The first name that fits decides. */
const CONTEXTS: readonly (readonly [settings: RegExp, context: Context])[] = [
  [/^page\.(size|columns)$/, { document: 'page', settings: { 'page.margin': '0' } }],
  [/^page\.column-gap$/, { document: 'page', settings: { 'page.columns': '2' } }],
  [/^page\.margin-(inner|outer)$/, { document: 'press' }],
  [/^base\.font-size$/, { document: 'tables' }],
  [/^base\.border-color$/, { document: 'blocks', settings: { 'sidebar.border-color': '~' } }],
  [/^thematic-break\.margin-top$/, { settings: { 'thematic-break.padding': '~' } }],
  [/^heading\.h[3-6]-margin-page-top$/, { document: 'tops' }],
  [/^heading\.h1-margin-top$/, { settings: { 'heading.part.break-before': 'auto' } }],
  [/^heading\.(h2-margin-top|min-height-after|part\.break-after)$/, { settings: { 'heading.chapter.break-before': 'auto' } }],
  [/^admonition\.label\.min-width$/, { document: 'admonitions' }],
  [/^admonition\.label\.text-align$/, { document: 'labels', settings: { 'admonition.label.min-width': '100' } }],
  [/^admonition\.label/, { document: 'labels' }],
  [/^code\.font-kerning$/, { settings: { 'code.font-family': 'Noto Serif' } }],
  [/^table\.asciidoc-cell\.style$/, { settings: { 'table.font-size': '7' } }],
  [/^header\.image-vertical-align$/, { settings: { 'header.recto.left.content': HEADER_IMAGE, 'header.verso.left.content': HEADER_IMAGE } }],
  [/^footer\.image-vertical-align$/, { settings: { 'footer.recto.left.content': HEADER_IMAGE, 'footer.verso.left.content': HEADER_IMAGE } }],
];

/** A wrong value for each kind of value. */
const WRONG: Partial<Record<ValueForm['kind'], string>> = {
  colour: 'red',
  font: 'Nope',
  length: 'big',
  number: 'tall',
  choice: 'bananas',
  flag: 'bananas',
};

const facts = themeSettingFacts().filter((fact) => fact.effect === undefined);

const contextOf = (key: string): Context => CONTEXTS.find(([settings]) => settings.test(key))?.[1] ?? {};

function documentOf(key: string): string {
  const [first] = key.split('.');
  const usual = Object.entries(DOCUMENTS).find(([, names]) => names.includes(first ?? ''))?.[0] ?? 'book';
  return `${contextOf(key).document ?? usual}.adoc`;
}

/** The form of one part of a value that is a list. */
function partOf(form: ValueForm): ValueForm {
  return form.kind === 'sides' ? form.of : form;
}

/** Every word a setting accepts. */
function wordsOf(fact: SettingFact): readonly string[] {
  return fact.forms.map((form) => partOf(form)).flatMap((form) => (form.kind === 'choice' ? form.words : []));
}

/** Only a few words are long enough to be divided, so many languages divide them alike. */
const LANGUAGES = facts.filter((fact) => fact.key === 'base.hyphens').flatMap((fact) => wordsOf(fact));

/** Words that come to the same thing, in general or in these documents, where no text is justified over two lines. */
const SAME: readonly (readonly string[])[] = [
  ['body', 'after-toc'],
  ['avoid', 'auto'],
  LANGUAGES,
  ['left', 'justify', 'inherit'],
  ['italic', 'normal_italic'],
  ['fullscreen', 'fullscreen outline'],
  ['cover', 'title'],
];

/** A value the setting does not accept, or nothing when it takes any text. */
function wrongValueOf(fact: SettingFact): string | undefined {
  const form = fact.forms.find((candidate) => candidate.kind !== 'choice') ?? fact.forms[0];
  return form && WRONG[partOf(form).kind];
}

/** One theme file. The settings of a role and of an admonition icon count only as blocks of their own. */
function themeOf(settings: Settings): string {
  const lines = ['extends: ./rich-theme.yml'];
  const role: string[] = [];
  const icon: string[] = [];
  for (const [key, value] of Object.entries(settings)) {
    if (key === 'extends') lines[0] = `extends: ${value}`;
    else if (key.startsWith('role.')) role.push(`    ${key.replace('role.<name>.', '')}: ${value}`);
    else if (key.startsWith('admonition.icon.')) icon.push(`      ${key.replace('admonition.icon.<name>.', '')}: ${value}`);
    else lines.push(`${key.replace('<name>', 'tip').replaceAll(/[.-]/g, '_')}: ${value}`);
  }
  if (role.length > 0) lines.push('role:', '  warn:', ...role);
  if (icon.length > 0) lines.push('admonition:', '  icon:', '    tip:', ...icon);
  return `${lines.join('\n')}\n`;
}

/** Collects themes, and renders them all at once. */
class Renders {
  private readonly cases = new Map<string, { readonly id: string; readonly theme: string; readonly document: string }>();
  private results: Readonly<Record<string, Render>> = {};

  add(document: string, settings: Settings): void {
    const id = this.idOf(document, settings);
    this.cases.set(id, { id, theme: themeOf(settings), document });
  }

  run(): void {
    const folder = mkdtempSync(path.join(tmpdir(), 'theme-facts-'));
    try {
      const files = Object.fromEntries(readdirSync(FIXTURES).map((name) => [name, readFileSync(path.join(FIXTURES, name), 'utf8')]));
      const [input, output] = [path.join(folder, 'in.json'), path.join(folder, 'out.json')];
      writeFileSync(input, JSON.stringify({ files, cases: [...this.cases.values()] }));
      const { status, stderr } = spawnSync(process.execPath, [HARNESS, input, output], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT });
      if (status !== 0) throw new Error(`The renders did not finish: ${stderr.slice(-2000)}`);
      this.results = JSON.parse(readFileSync(output, 'utf8'));
    } finally {
      rmSync(folder, { recursive: true });
    }
  }

  get(document: string, settings: Settings): Render {
    return this.results[this.idOf(document, settings)] ?? { error: 'not rendered' };
  }

  private idOf(document: string, settings: Settings): string {
    return `${document} ${JSON.stringify(settings)}`;
  }
}

/** A theme that sets one setting, and what it needs to show. */
const withValue = (key: string, value: string): Settings => ({ ...contextOf(key).settings, [key]: value });

/** What the word is the same as, or the word itself. */
const meaningOf = (word: string): string => SAME.find((group) => group.includes(word))?.[0] ?? word;

const pageSize = facts.find((fact) => fact.key === 'page.size');
const withWords = facts.filter((fact) => fact !== pageSize && wordsOf(fact).length > 0);
const firstWithEachList = new Set(new Map(withWords.toReversed().map((fact) => [wordsOf(fact).toSorted().join(' '), fact])).values());

/** Every word for one setting of each kind, and for the others two that have to look different. */
function wordsToTry(fact: SettingFact): readonly string[] {
  const words = wordsOf(fact);
  if (firstWithEachList.has(fact) || words.length < 3) return words;
  const others = words.filter((word) => !['justify', 'left', 'inherit', 'capitalize', 'none'].includes(word));
  return others.slice(0, 2);
}

/** A setting with a single word is held against a number that differs from it. */
const OTHER_THAN_THE_WORD: Readonly<Record<string, string>> = {
  'heading.min-height-after': '700',
  'footnotes.margin-top': '0',
  'toc.break-after': 'always',
};

const withWrongValue = facts.flatMap((fact) => {
  const value = wrongValueOf(fact);
  const judgement = value === undefined ? undefined : judgeWrittenValue(fact, value);
  return value !== undefined && judgement?.state === 'not-accepted' ? [{ fact, value, judgement }] : [];
});
/** Without those that need a certain theme or document to fail. */
const failing = withWrongValue.filter(({ judgement }) => judgement.outcome === 'fails' && judgement.onlyWith === undefined);
const surviving = withWrongValue.filter(({ judgement }) => judgement.outcome !== 'fails');

/** The settings that change one document, in one theme. */
function together(entries: readonly { readonly fact: SettingFact; readonly value: string }[]): ReadonlyMap<string, Settings> {
  const themes = new Map<string, Record<string, string>>();
  for (const { fact, value } of entries) {
    const document = documentOf(fact.key);
    const theme = themes.get(document) ?? {};
    theme[fact.key] = value;
    themes.set(document, theme);
  }
  return themes;
}

/** Values whose effect depends on the document, or on how a list is read, and whether there is a PDF. */
const PARTICULAR: readonly (readonly [document: string, key: string, value: string, isMade: boolean])[] = [
  ['float.adoc', 'image.caption.max-width', '200', false],
  ['float.adoc', 'image.caption.max-width', '50%', true],
  ['images.adoc', 'image.caption.max-width', '50%', true],
  ['tables.adoc', 'table.grid-color', '[0, 50, 100, 0]', true],
  ['tables.adoc', 'table.grid-color', '[255, 0, 0]', true],
  ['tables.adoc', 'table.border-color', '[0, 50, 100, 0]', true],
  ['tables.adoc', 'table.border-color', '[red, red]', false],
  ['tables.adoc', 'base.font-size', '~', false],
  ['text.adoc', 'base.font-color', '~', true],
  ['text.adoc', 'codespan.font-size', '~', true],
];

/** A theme that is based on none, so that no other one sets the roles for large and small text. */
const FROM_NOTHING: Settings = { extends: '[]', 'base.font-size': '12' };
const SIZES_OF_ROLES = ['base.font-size-large', 'base.font-size-small'];

/** A role that takes the colour away which its text has as code. */
const ROLE_WITHOUT_COLOUR: Settings = { 'role.<name>.font-color': '~' };

const wrongTogether = together(surviving);
/** Wrong values with a known replacement, and the replacements. */
const replaced = surviving.flatMap(({ fact, value, judgement: { uses } }) => (uses === undefined ? [] : [{ fact, value, uses }]));
const replacedTogether = together(replaced);
const replacements = together(replaced.map(({ fact, uses }) => ({ fact, value: uses })));

describe('what the theme editor says about the settings', () => {
  const renders = new Renders();

  beforeAll(() => {
    for (const fact of withWords) {
      for (const word of wordsToTry(fact)) renders.add(documentOf(fact.key), withValue(fact.key, word));
      const other = OTHER_THAN_THE_WORD[fact.key];
      if (other !== undefined) renders.add(documentOf(fact.key), withValue(fact.key, other));
    }
    for (const word of pageSize ? wordsOf(pageSize) : []) renders.add('page.adoc', withValue('page.size', word));
    for (const { fact, value } of failing) renders.add(documentOf(fact.key), withValue(fact.key, value));
    for (const settings of [{}, ROLE_WITHOUT_COLOUR]) renders.add('role-on-code.adoc', settings);
    for (const key of SIZES_OF_ROLES) {
      for (const theme of [FROM_NOTHING, {}]) {
        for (const settings of [theme, { ...theme, [key]: '20' }, { ...theme, [key]: '1.2em' }]) renders.add('text.adoc', settings);
      }
    }
    for (const [document, key, value] of PARTICULAR) renders.add(document, { [key]: value });
    for (const themes of [wrongTogether, replacedTogether, replacements]) {
      for (const [document, settings] of themes) renders.add(document, settings);
    }
    renders.run();
  }, TIMEOUT);

  it('covers the settings', () => {
    expect(withWords.length).toBeGreaterThan(300);
    expect(failing.length).toBeGreaterThan(400);
    expect(surviving.length).toBeGreaterThan(200);
  });

  it('accepts only words that make a PDF', () => {
    const failures = withWords.flatMap((fact) =>
      wordsToTry(fact).flatMap((word) => {
        const { error } = renders.get(documentOf(fact.key), withValue(fact.key, word));
        return error === undefined ? [] : [`${fact.key}: ${word}: ${error}`];
      }),
    );
    expect(failures).toEqual([]);
  });

  it('accepts only words that each do something else', () => {
    const problems = withWords.flatMap((fact) => {
      const other = OTHER_THAN_THE_WORD[fact.key];
      const words = [...wordsToTry(fact), ...(other === undefined ? [] : [other])];
      const seen = new Map<string | undefined, string>();
      return words.flatMap((word) => {
        const { digest } = renders.get(documentOf(fact.key), withValue(fact.key, word));
        const same = seen.get(digest);
        seen.set(digest, word);
        return same === undefined || meaningOf(same) === meaningOf(word) ? [] : [`${fact.key}: ${same} = ${word}`];
      });
    });
    expect(problems).toEqual([]);
  });

  it('accepts only page sizes that the renderer knows', () => {
    const words = pageSize ? wordsOf(pageSize) : [];
    const boxes = words.map((word) => renders.get('page.adoc', withValue('page.size', word)).mediaBox);
    expect(boxes).not.toContain(undefined);
    expect(new Set(boxes).size).toBe(words.length);
    expect(boxes[words.indexOf('A4')]).toBe('0 0 595.28 841.89');
    expect(boxes[words.indexOf('LETTER')]).toBe('0 0 612 792');
  });

  it('says that there is no PDF where there is none', () => {
    const problems = failing.flatMap(({ fact, value }) =>
      renders.get(documentOf(fact.key), withValue(fact.key, value)).error === undefined ? [`${fact.key}: ${value}`] : [],
    );
    expect(problems).toEqual([]);
  });

  it('says that a wrong value still leaves a PDF where it does', () => {
    const problems = [...wrongTogether].flatMap(([document, settings]) => {
      const { error } = renders.get(document, settings);
      return error === undefined ? [] : [`${document}: ${error}`];
    });
    expect(problems).toEqual([]);
  });

  it.each(PARTICULAR)('knows what comes of a value in one document: %s, %s: %s', (document, key, value, isMade) => {
    expect(renders.get(document, { [key]: value }).error === undefined).toBe(isMade);
    const judgement = facts.filter((fact) => fact.key === key).map((fact) => judgeWrittenValue(fact, value));
    expect(judgement.map((found) => found.state !== 'not-accepted' || found.outcome !== 'fails')).toEqual([isMade]);
  });

  it.each(SIZES_OF_ROLES)('knows that %s counts only where no theme sets the role that has it', (key) => {
    const [silent, larger, relative] = [{}, { [key]: '20' }, { [key]: '1.2em' }].map((settings) => renders.get('text.adoc', { ...FROM_NOTHING, ...settings }));
    expect(silent?.digest).toBeDefined();
    expect(larger?.digest).toBeDefined();
    expect(larger?.digest).not.toBe(silent?.digest);
    expect(relative?.error).toBeDefined();
    const [usual, ...others] = [{}, { [key]: '20' }, { [key]: '1.2em' }].map((settings) => renders.get('text.adoc', settings).digest);
    expect(usual).toBeDefined();
    expect(others).toEqual([usual, usual]);
    const judgements = facts.filter((fact) => fact.key === key).map((fact) => ['20', '1.2em'].map((value) => judgeWrittenValue(fact, value)));
    expect(judgements).toEqual([[{ state: 'accepted' }, expect.objectContaining({ outcome: 'fails', onlyWith: expect.any(String) })]]);
  });

  it('knows that a role without a colour is not the same as a role that says nothing', () => {
    const [without, silent] = [ROLE_WITHOUT_COLOUR, {}].map((settings) => renders.get('role-on-code.adoc', settings).digest);
    expect(without).toBeDefined();
    expect(silent).toBeDefined();
    expect(without).not.toBe(silent);
  });

  it('says what the renderer uses instead of a wrong value', () => {
    expect(replaced.length).toBeGreaterThan(80);
    for (const [document, settings] of replacedTogether) {
      const { digest } = renders.get(document, settings);
      expect(digest).toBeDefined();
      expect([document, digest]).toEqual([document, renders.get(document, replacements.get(document) ?? {}).digest]);
    }
  });
});
