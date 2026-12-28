import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BUNDLED_THEMES, effectiveSettings, loadThemeChain, readThemeSource, themeSettingFacts, type SettingFact, type ThemeDefinition } from '@asciidocollab/shared/theme';
import { planThemeEdit, type ThemeEdit } from '@/lib/theme-editing/plan-theme-edit';
import { applyTextEdits, commentsOf } from '@/lib/theme-editing/theme-text';

const ROOT = path.join(__dirname, '..', '..', '..', '..', '..');
const FOLDERS = ['apps/api/data', 'apps/web/e2e/pdf-parity', 'packages/asciidoc-pdf/tests', 'site/video'];

const isThemeFile = (file: string): boolean => /theme\.ya?ml$/.test(file) && !file.includes('node_modules');

/** Every theme kept in the repository, and those that come with the renderer. */
const THEMES: readonly (readonly [name: string, text: string])[] = [
  ...FOLDERS.flatMap((folder) =>
    readdirSync(path.join(ROOT, folder), { recursive: true, encoding: 'utf8' })
      .filter((file) => isThemeFile(file))
      .map((file) => [file, readFileSync(path.join(ROOT, folder, file), 'utf8')] as const),
  ),
  ...Object.entries(BUNDLED_THEMES).filter(([name]) => name !== 'base'),
];

/** Every setting, with those the renderer does not know and the theme has for an extension. */
function factsFor(text: string): readonly SettingFact[] {
  return themeSettingFacts(
    readThemeSource(text).unrecognised.map(({ path: names }) => ({
      key: names.join('.'),
      forms: [{ kind: 'unknown' }],
      source: 'renderer',
      group: 'extensions',
      section: 'Test',
      label: names.join(' '),
      description: 'A setting of an extension.',
      common: true,
      onInvalid: { outcome: 'misrendered' },
    })),
  );
}

/** The settings of a theme, without its parents and fonts, which are changed in other ways. */
const settingsOf = (definitions: readonly ThemeDefinition[]) => definitions.filter(({ key }) => key !== 'extends' && !key.startsWith('font_catalog'));
const placesOf = (definitions: readonly ThemeDefinition[]) => definitions.map(({ key, text }) => `${key}=${text.trimEnd()}`);
const commentTexts = (text: string) => commentsOf(text, readThemeSource(text).definitions).map(({ from, to }) => text.slice(from, to)).toSorted();

describe('changing the themes of this repository', () => {
  it('finds them', () => {
    expect(THEMES.length).toBeGreaterThan(25);
  });

  it.each(THEMES)('%s: another value for any setting changes nothing but that value', (_name, text) => {
    const facts = factsFor(text);
    for (const { key, path: names, valueFrom, valueTo, line, indirect } of settingsOf(readThemeSource(text).definitions).filter(({ replacedBy }) => replacedBy === undefined)) {
      const found = planThemeEdit(text, { kind: 'set-value', key: names.join('.'), value: 'CHANGED' }, { facts });
      if (indirect) {
        expect(found).toEqual({ refused: { reason: 'shared', line } });
        continue;
      }
      if ('refused' in found) throw new Error(`${key}: ${JSON.stringify(found.refused)}`);
      const after = applyTextEdits(text, found.edits);
      expect(commentTexts(after)).toEqual(commentTexts(text));
      if (found.edits.length > 1) continue;
      const [{ from, to, insert }] = found.edits;
      expect(insert.trim()).toMatch(/^(["']?)CHANGED\1$/);
      expect([from <= valueFrom, to <= valueTo]).toEqual([true, true]);
      expect(text.slice(from, valueFrom).trim()).toBe('');
      expect(after).toBe(text.slice(0, from) + insert + text.slice(to));
    }
  });

  it.each(THEMES)('%s: a reset of any setting takes out that setting and keeps everything else', (_name, text) => {
    const source = readThemeSource(text);
    const facts = factsFor(text);
    const chain = loadThemeChain({ path: 'my-theme.yml', text, resolvePath: () => undefined, readTheme: () => undefined });
    const settings = effectiveSettings({ source, chain, facts });
    const { definitions } = source;
    for (const { key, path: names } of settingsOf(definitions)) {
      const edit: ThemeEdit = { kind: 'reset', keys: [names.join('.')] };
      const found = planThemeEdit(text, edit, { facts, settings });
      if ('refused' in found) {
        // Good reasons are only that something else calculates with it, or that its place is shared.
        const isShared = definitions.some((definition) => definition.key === key && definition.indirect);
        expect(found.refused.reason).toBe(isShared ? 'shared' : 'used');
        continue;
      }
      const after = applyTextEdits(text, found.edits);
      expect(placesOf(readThemeSource(after).definitions)).toEqual(placesOf(source.definitions.filter((definition) => definition.key !== key)));
      expect(commentTexts(after)).toEqual(commentTexts(text));
      // Every line that is left was there before, in the same order, apart from comments that moved.
      const lines = text.split('\n');
      let at = 0;
      for (const line of after.split('\n').filter((each) => !each.trim().startsWith('#'))) {
        const index = lines.indexOf(line, at);
        // Only a line with braces can lose a part and keep the rest.
        if (index === -1) expect(line).toMatch(/\{.*\}/);
        else at = index + 1;
      }
    }
  });
});
