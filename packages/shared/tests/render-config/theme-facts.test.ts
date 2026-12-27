/**
 * @file The committed facts against the documentation they were taken from.
 *
 * A fact may differ from the documentation only through a correction, which states its reason. So a
 * mistake in the derivation shows up here as a difference that nobody explained.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NAMED_PAGE_SIZES_PT } from '../../src/print-appearance/page-sizes.generated';
import { THEME_FACT_CORRECTIONS } from '../../src/render-config/theme-fact-corrections';
import { GENERATED_SETTING_FACTS, THEME_FACTS_GEM_VERSION } from '../../src/render-config/theme-facts.generated';
import type { ValueForm } from '../../src/render-config/setting-fact';

interface Accepted {
  readonly kind: string;
  readonly words?: readonly string[];
  readonly of?: Accepted;
}
const documentation: {
  readonly version: string;
  readonly settings: readonly { readonly key: string; readonly accepts: readonly Accepted[]; readonly page: string; readonly anchor?: string }[];
} = JSON.parse(readFileSync(path.join(__dirname, '../../scripts/data/theme-docs.json'), 'utf8'));

const facts = new Map(GENERATED_SETTING_FACTS.map((fact) => [fact.key, fact]));
const flat = (key: string) => key.replaceAll(/[.-]/g, '_');

/** The sorts of value that show a setting accepts what the documentation says, in its own words. */
const SAME: Readonly<Record<string, readonly ValueForm['kind'][]>> = {
  color: ['colour'],
  'font-family': ['font'],
  measurement: ['length'],
  'font-size': ['length'],
  number: ['number'],
  integer: ['number'],
  choice: ['choice'],
  'page-size': ['choice'],
  'start-page': ['choice'],
  flag: ['flag'],
  image: ['image'],
  path: ['image'],
  map: ['map'],
  array: ['list'],
  list: ['sides', 'list', 'pair'],
  tuple: ['pair'],
};

/** Every value form of a setting, with the form of one side beside the form for all sides. */
const flattened = (forms: readonly ValueForm[]): readonly ValueForm[] => forms.flatMap((form) => (form.kind === 'sides' ? [form, form.of] : [form]));

/** Whether the forms accept what the documentation says. */
function agrees(accepted: Accepted, forms: readonly ValueForm[]): boolean {
  const kinds = SAME[accepted.kind] ?? ['text'];
  return flattened(forms).some((form) => {
    if (!kinds.includes(form.kind)) return false;
    if (form.kind === 'choice' && accepted.words) return accepted.words.every((word) => form.words.includes(word));
    return accepted.kind !== 'color' || form.kind !== 'colour' || form.transparent;
  });
}

/** Whether a correction that takes the setting away names it. */
const isRemoved = (key: string) =>
  THEME_FACT_CORRECTIONS.some(({ settings, removed }) => removed && settings.some((pattern) => pattern === key || (pattern.includes('*') && key.startsWith(pattern.split('*')[0]) && key.endsWith(pattern.split('*')[1]))));

/** Follows every replacement of a setting, and throws at one that does not exist or leads back. */
function follow(key: string, before: readonly string[]): void {
  const fact = facts.get(key);
  if (!fact || before.includes(key)) throw new Error([...before, key].join(' → '));
  for (const next of fact.fallsBackTo ?? []) follow(next, [...before, key]);
}

describe('the facts about theme settings', () => {
  it('are for the version of the renderer the documentation describes', () => {
    expect(documentation.version).toBe(THEME_FACTS_GEM_VERSION);
    expect(documentation.settings.length).toBeGreaterThan(600);
  });

  it('cover every documented setting, and differ from the documentation only through a correction', () => {
    const unexplained = documentation.settings.filter(({ key, accepts }) => {
      const fact = facts.get(key);
      if (!fact) return !isRemoved(key);
      return fact.source !== 'correction' && !accepts.every((accepted) => agrees(accepted, fact.forms));
    });
    expect(unexplained.map(({ key }) => key)).toEqual([]);
  });

  it('link to the page and heading that describe the setting', () => {
    const places = new Set(documentation.settings.map(({ page, anchor }) => `${page}#${anchor ?? ''}`));
    const linked = GENERATED_SETTING_FACTS.filter((fact) => fact.documentation);
    expect(linked.length).toBeGreaterThan(600);
    expect(linked.filter(({ documentation: link }) => !places.has(`${link?.page}#${link?.anchor ?? ''}`))).toEqual([]);
  });

  it('have one name for each setting, whatever its spelling', () => {
    const names = GENERATED_SETTING_FACTS.flatMap(({ key, sameAs = [] }) => [key, ...sameAs]).map(flat);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  it('refer only to settings that exist, and never in a circle', () => {
    for (const { key } of GENERATED_SETTING_FACTS) expect(() => follow(key, [])).not.toThrow();
  });

  it('name every page size the renderer knows', () => {
    const words = facts.get('page.size')?.forms.flatMap((form) => (form.kind === 'choice' ? form.words : []));
    expect(words).toEqual(Object.keys(NAMED_PAGE_SIZES_PT));
  });

  it('say what the renderer was seen doing where the documentation is wrong', () => {
    expect(facts.get('table.border-style')).toMatchObject({ onInvalid: { outcome: 'fails' }, source: 'correction' });
    expect(facts.get('table.align')).toMatchObject({ onInvalid: { outcome: 'misrendered' } });
    expect(facts.get('heading.text-transform')).toMatchObject({ onInvalid: { outcome: 'ignored', uses: 'none' } });
    expect(facts.get('page.size')).toMatchObject({ onInvalid: { outcome: 'ignored', uses: 'A4' } });
    expect(facts.get('heading.chapter.break-before')).toMatchObject({ onInvalid: { outcome: 'ignored', uses: 'auto' } });
  });

  it('give a reason for each correction', () => {
    expect(THEME_FACT_CORRECTIONS.filter(({ reason }) => reason.length < 20)).toEqual([]);
  });
});
