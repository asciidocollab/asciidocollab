import { effectiveSettings, readThemeSource, themeSettingFacts, type EffectiveSetting } from '@asciidocollab/shared/theme';
import { keepUnchanged, showsTheSame } from '@/lib/theme-editing/keep-unchanged';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';

const FACTS = themeSettingFacts();

function settingsOf(text: string): ReadonlyMap<string, EffectiveSetting> {
  return effectiveSettings({ source: readThemeSource(text, FACTS), chain: projectThemeChain('a-theme.yml', text, {}), facts: FACTS });
}

const changedKeys = (before: string, now: string): string[] => {
  const shown = settingsOf(before);
  const kept = keepUnchanged(shown, settingsOf(now));
  return [...kept].filter(([key, setting]) => shown.get(key) !== setting).map(([key]) => key);
};

describe('keepUnchanged', () => {
  test('keeps every setting that a change leaves as it was, also those that it moves', () => {
    const before = 'extends: default\nfooter:\n  height: 9\nlink:\n  font-color: 0B7285\n';
    expect(changedKeys(before, before.replace('9', '100'))).toEqual(['footer.height']);
  });

  test('gives anew what follows the changed setting', () => {
    const keys = changedKeys('extends: default\nbase:\n  font-color: 112233\n', 'extends: default\nbase:\n  font-color: 445566\n');
    expect(keys).toEqual(expect.arrayContaining(['base.font-color', 'list.marker-font-color']));
    expect(keys).not.toContain('page.size');
  });

  test('gives anew what is on another line, as a row leads to it', () => {
    expect(changedKeys('extends: default\nlink:\n  font-color: 0B7285\n', 'extends: default\n\nlink:\n  font-color: 0B7285\n')).toEqual(['link.font-color']);
  });

  test('has the settings of the present and no others', () => {
    const [before, now] = [settingsOf('extends: default\nrole:\n  old:\n    font-size: 9\n'), settingsOf('extends: default\nrole:\n  new:\n    font-size: 9\n')];
    expect([...keepUnchanged(before, now).keys()]).toEqual([...now.keys()]);
  });
});

describe('showsTheSame', () => {
  test.each<[string, unknown, unknown, boolean]>([
    ['equal lists', [1, ['a']], [1, ['a']], true],
    ['lists of other lengths', [1], [1, 2], false],
    ['a list and an object', ['a'], { 0: 'a' }, false],
    ['a value and none', { a: undefined }, { b: undefined }, false],
    ['other places in the file', { text: 'a', valueFrom: 3 }, { text: 'a', valueFrom: 9 }, true],
    ['things that it cannot look into', new Map(), new Map(), false],
    ['null and an object', null, {}, false],
  ])('%s', (_label, before, now, isSame) => {
    expect(showsTheSame(before, now)).toBe(isSame);
  });
});
