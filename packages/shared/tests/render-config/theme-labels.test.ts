/** @file The plain names and descriptions of theme settings, checked against every setting there is. */
import { DESCRIPTIONS } from '../../src/render-config/theme-descriptions';
import { themeSettingFacts } from '../../src/render-config/theme-catalogue';
import { COMMON_SETTINGS, nameSetting, NAMES, SETTING_GROUPS, SETTING_PLACES, wordLabel } from '../../src/render-config/theme-labels';
import { describeSetting } from '../../src/render-config/theme-descriptions';

const facts = themeSettingFacts();
const keys = new Set(facts.map(({ key }) => key));

describe('the plain names of theme settings', () => {
  it('gives every setting a name that no other setting of its group, part and side has', () => {
    const places = facts.map(({ group, part, side, label }) => [group, part, side, label].join(' / '));
    expect(places.filter((place, index) => places.indexOf(place) !== index)).toEqual([]);
  });

  it('names only groups, parts and sides that exist', () => {
    const groups = new Map(SETTING_GROUPS.map((group) => [group.id, group]));
    const wrong = facts.filter(({ group, part, side }) => {
      const { parts, sides } = groups.get(group) ?? {};
      return (part !== undefined && !parts?.includes(part)) || (side !== undefined && !sides?.includes(side));
    });
    expect(wrong).toEqual([]);
  });

  it('puts every setting of a group with parts in one of them, except one that concerns them all', () => {
    const divided = new Set(SETTING_GROUPS.filter(({ parts }) => parts).map(({ id }) => id));
    expect(facts.filter(({ group, part }) => divided.has(group) && part === undefined).map(({ key }) => key)).toEqual(['title-page', 'running-content.start-at']);
  });

  it('describes every setting in one sentence', () => {
    for (const { key, description } of facts) expect({ key, description }).toEqual({ key, description: expect.stringMatching(/^[A-Z"“`].{10,}\.$/) });
  });

  it('writes no name, description or common mark for a setting that does not exist', () => {
    expect([...Object.keys(NAMES), ...Object.keys(DESCRIPTIONS), ...COMMON_SETTINGS].filter((key) => !keys.has(key))).toEqual([]);
  });

  it('has no place without a setting', () => {
    expect(SETTING_PLACES.filter(({ prefix }) => facts.every(({ key }) => !key.startsWith(prefix))).map(({ prefix }) => prefix)).toEqual([]);
  });

  it('shows some settings of every group first', () => {
    const shown = new Set(facts.filter(({ common }) => common).map(({ group }) => group));
    expect(SETTING_GROUPS.map(({ id }) => id).filter((id) => !shown.has(id))).toEqual(['extensions']);
  });

  it.each(['abstract', 'inline', 'lists', 'code', 'quotes', 'verses', 'sidebars'])('shows some settings of every part of %s first', (id) => {
    const shown = new Set(facts.filter(({ common, group }) => common && group === id).map(({ part }) => part));
    expect([...shown].toSorted()).toEqual([...(SETTING_GROUPS.find((group) => group.id === id)?.parts ?? [])].toSorted());
  });

  it('keeps what is a block or a chapter of its own apart from others', () => {
    const groups = ['abstract.', 'link.', 'sidebar.', 'example.', 'footnotes.', 'index.'].map((prefix) => [...new Set(facts.filter(({ key }) => key.startsWith(prefix)).map(({ group }) => group))]);
    expect(groups).toEqual([['abstract'], ['links'], ['sidebars'], ['examples'], ['footnotes'], ['index']]);
  });

  it('refuses a setting that has no name or description', () => {
    expect(() => nameSetting('page.nonsense')).toThrow('page.nonsense has no plain name');
    expect(() => describeSetting('page.nonsense')).toThrow('page.nonsense has no description');
  });
});

/** The words a setting takes, in the order they are shown. */
const words = (key: string) => facts.find((fact) => fact.key === key)?.forms.flatMap((form) => (form.kind === 'choice' ? form.words : []));

describe('the plain names of the words a setting takes', () => {
  it.each([
    ['page.layout', 'portrait', 'Portrait'],
    ['base.font-style', 'bold_italic', 'Bold italic'],
    ['base.font-kerning', 'normal', 'On'],
    ['base.font-kerning', 'none', 'Off'],
    ['link.text-transform', 'none', 'As written'],
    ['page.size', 'A4', 'A4'],
    ['page.size', 'LETTER', 'Letter'],
    ['base.text-align', 'center', 'Centre'],
    ['base.hyphens', 'de', 'German'],
  ])('calls the word of %s %s: %s', (key, word, label) => {
    expect(wordLabel(key, word)).toBe(label);
  });

  it('shows the words in an order that makes sense', () => {
    expect(words('base.text-align')).toEqual(['left', 'center', 'right', 'justify']);
    expect(words('page.size')?.slice(0, 7)).toEqual(['A4', 'A5', 'A3', 'LETTER', 'LEGAL', '4A0', '2A0']);
  });

  it('gives the words of one setting different names', () => {
    const same = facts.flatMap(({ key, forms }) =>
      forms.flatMap((form) => (form.kind === 'choice' && new Set(form.words.map((word) => wordLabel(key, word))).size < form.words.length ? [key] : [])),
    );
    expect(same).toEqual([]);
  });
});
