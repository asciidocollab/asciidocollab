/**
 * @file Holds what the theme editor says a setting follows against the renderer that ships.
 *
 * A setting that a theme leaves out takes the value of a more general one, and the editor shows that
 * value and offers to let a setting follow it. For each setting this renders two themes: one that
 * leaves it out and sets what it follows, and one that sets the same value itself. Every other
 * setting of that kind has another value in both, so that one the facts leave out would show.
 *
 * Run with the built wasm engine, through jest.engine.config.cjs.
 */

import { themeSettingFacts } from '@asciidocollab/shared/theme';
import type { SettingFact } from '@asciidocollab/shared/theme';
import { contextOf, documentOf, Renders, TIMEOUT, type Settings } from './theme-renders';

/** A kind of setting, the value to look for, and the one that all others get. */
interface Property {
  readonly name: RegExp;
  readonly value: string;
  readonly other?: string;
}

/** The first name that fits decides. */
const PROPERTIES: readonly Property[] = [
  { name: /[.-]font-color$/, value: "'13579B'", other: "'A1B2C3'" },
  { name: /background-color$/, value: "'9BD713'", other: "'C3A1B2'" },
  { name: /(border|grid|bottom)-color$/, value: "'13579B'", other: "'A1B2C3'" },
  { name: /font-family$/, value: 'Courier', other: 'Times-Roman' },
  { name: /font-size$/, value: '17', other: '8' },
  { name: /font-size-min$/, value: '9' },
  { name: /font-style$/, value: 'bold_italic', other: 'italic' },
  { name: /font-kerning$/, value: 'none', other: 'normal' },
  { name: /line-height$/, value: '2.3', other: '1.6' },
  { name: /(?<!vertical-)align$/, value: 'right', other: 'center' },
  { name: /text-transform$/, value: 'uppercase', other: 'lowercase' },
  { name: /text-decoration$/, value: 'line-through', other: 'underline' },
  { name: /(border|bottom|grid)-style$/, value: 'dashed', other: 'dotted' },
  { name: /(border|grid|decoration)-width$/, value: '3', other: '1' },
  { name: /padding$/, value: '9', other: '4' },
  { name: /spacing$/, value: '9', other: '4' },
  { name: /column-gap$/, value: '17' },
  { name: /margin[a-z-]*$/, value: '13', other: '6' },
  { name: /background-image\.(recto|verso)$/, value: "'image:logo.svg[]'" },
  { name: /columns$/, value: "'<20% =60% >20%'" },
];

/** The renderer writes the colour of the text a second time for its line, which looks the same. */
const SAME_COLOUR_TWICE = /text-decoration-color$/;

/** Every level of heading, column and side of a page is read as the others are, and so is every caption. */
const LIKE_ANOTHER = /\.verso\.|\.h[2356]-|\.recto\.(left|center)\.|^(?!image|table)[a-z-]+\.caption\.(?!text-align|align)/;

const facts = themeSettingFacts().filter((fact) => fact.effect === undefined);
const following = facts.filter((fact) => fact.fallsBackTo !== undefined && !LIKE_ANOTHER.test(fact.key) && !SAME_COLOUR_TWICE.test(fact.key));
const byKey: ReadonlyMap<string, SettingFact> = new Map(facts.map((fact) => [fact.key, fact]));

const propertyOf = (key: string): Property | undefined => PROPERTIES.find(({ name }) => name.test(key));

/** Every setting that decides when this one is not set. */
function decidingFor(key: string): ReadonlySet<string> {
  return new Set((byKey.get(key)?.fallsBackTo ?? []).flatMap((general) => [general, ...decidingFor(general)]));
}

const deciding: ReadonlyMap<string, ReadonlySet<string>> = new Map(facts.map(({ key }) => [key, decidingFor(key)]));

/** The settings that this one decides, with what else each of them looks at. */
function decidedBy(key: string): ReadonlySet<string> {
  return new Set(facts.filter((fact) => deciding.get(fact.key)?.has(key)).flatMap((fact) => [fact.key, ...(fact.fallsBackTo ?? [])]));
}

/** A setting without a value, and the one that it follows then. */
interface Step {
  readonly key: string;
  readonly general: string;
  /** Those that come first and have no value either. */
  readonly unset: readonly string[];
  readonly property: Property;
}

/** Another value for every setting that should not matter here, and for the one that is followed. */
function othersOf({ key, general, unset, property: { name, other } }: Step): Settings {
  if (other === undefined) return {};
  const left = new Set([key, ...unset, ...decidedBy(key)]);
  const others = facts.filter((fact) => name.test(fact.key) && !fact.key.includes('<') && !left.has(fact.key)).map((fact) => fact.key);
  return Object.fromEntries([...others, general].map((setting) => [setting, other]));
}

/** Steps of different kinds for the same block, which one render can show together. */
interface Batch {
  readonly document: string;
  readonly context: Settings;
  readonly steps: Step[];
}

const steps = following.flatMap(({ key, fallsBackTo = [] }) =>
  fallsBackTo.map((general, index) => ({ key, general, unset: fallsBackTo.slice(0, index), property: propertyOf(key) })),
);

function batchesOf(all: readonly Step[]): readonly Batch[] {
  const batches = new Map<string, Batch>();
  for (const step of all) {
    const [document, context] = [documentOf(step.key), contextOf(step.key).settings ?? {}];
    const block = step.key.replace(step.property.name, '');
    const id = JSON.stringify([document, context, block, step.unset.length]);
    for (let number = 0; ; number += 1) {
      const batch = batches.get(`${id}${number}`) ?? { document, context, steps: [] };
      if (batch.steps.some(({ property }) => property === step.property)) continue;
      batch.steps.push(step);
      batches.set(`${id}${number}`, batch);
      break;
    }
  }
  return [...batches.values()];
}

const batches = batchesOf(steps.flatMap(({ property, ...step }) => (property === undefined ? [] : [{ ...step, property }])));

/** The themes for one batch: another value in what is followed, the one to look for, and that in the settings themselves. */
function themesOf({ context, steps: together }: Batch): Readonly<Record<'before' | 'followed' | 'own', Settings>> {
  const before: Settings = {
    ...Object.assign({}, ...together.map((step) => othersOf(step))),
    ...context,
    ...Object.fromEntries(together.flatMap(({ key, unset }) => [key, ...unset].map((name) => [name, '~']))),
  };
  const followed = { ...before, ...Object.fromEntries(together.map(({ general, property: { value } }) => [general, value])) };
  return { before, followed, own: { ...followed, ...Object.fromEntries(together.map(({ key, property: { value } }) => [key, value])) } };
}

/** What a batch holds, for a message. */
const nameOf = ({ steps: together }: Batch): string => together.map(({ key, general }) => `${key} ← ${general}`).join(', ');

describe('what the theme editor says a setting follows', () => {
  const renders = new Renders();

  beforeAll(() => {
    for (const batch of batches) {
      for (const settings of Object.values(themesOf(batch))) renders.add(batch.document, settings);
    }
    renders.run();
  }, TIMEOUT);

  it('covers the settings that follow another', () => {
    expect(steps.filter(({ property }) => property === undefined).map(({ key }) => key)).toEqual([]);
    expect(steps.length).toBeGreaterThan(300);
  });

  it('is what the renderer uses when the setting has no value', () => {
    const wrong = batches.filter((batch) => {
      const { followed, own } = themesOf(batch);
      const [first, second] = [followed, own].map((settings) => renders.get(batch.document, settings).digest);
      return first === undefined || first !== second;
    });
    expect(wrong.map((batch) => nameOf(batch))).toEqual([]);
  });

  it('is held against a value that shows', () => {
    const unseen = batches.filter((batch) => {
      const { before, followed } = themesOf(batch);
      return renders.get(batch.document, before).digest === renders.get(batch.document, followed).digest;
    });
    expect(unseen.map((batch) => nameOf(batch))).toEqual([]);
  });
});
