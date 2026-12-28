import { loadThemeChain, type ThemeChain } from '../../src/print-appearance/theme-chain';

/** Resolves like a file system whose root is the project. */
function resolvePath(fromPath: string, target: string): string | undefined {
  if (target.startsWith('/')) return undefined;
  const path = fromPath.split('/').slice(0, -1);
  for (const segment of target.split('/')) {
    if (segment === '..' && path.pop() === undefined) return undefined;
    if (segment !== '..' && segment !== '.') path.push(segment);
  }
  return path.join('/');
}

function chainOf(files: Readonly<Record<string, string>>, path = 'themes/my-theme.yml'): ThemeChain {
  return loadThemeChain({ path, text: files[path], resolvePath, readTheme: (wanted) => files[wanted] });
}

const summary = ({ entries }: ThemeChain): readonly string[] => entries.map(({ name, state }) => (state === 'loaded' ? name : `${name}: ${state}`));

const MY = 'themes/my-theme.yml';

describe('the order in which themes are read', () => {
  it.each<[string, Record<string, string>, readonly string[]]>([
    ['a theme on its own', { [MY]: 'base: {font-size: 9}' }, [MY]],
    ['an empty theme', { [MY]: '' }, [MY]],
    ['the bundled themes that a bundled theme extends', { [MY]: 'extends: default-for-print' }, ['default', 'default-for-print', MY]],
    ['the bundled base theme', { [MY]: 'extends: base' }, ['base', MY]],
    ['a list from left to right', { [MY]: 'extends: [default, ./a.yml]', 'themes/a.yml': '' }, ['default', './a.yml', MY]],
    ['a parent of a parent first', { [MY]: 'extends: ./a.yml', 'themes/a.yml': 'extends: ./b.yml', 'themes/b.yml': '' }, ['./b.yml', './a.yml', MY]],
    ['a file only once', { [MY]: 'extends: [./a.yml, ./b.yml]', 'themes/a.yml': '', 'themes/b.yml': 'extends: ./a.yml' }, ['./a.yml', './a.yml: repeated', './b.yml', MY]],
    ['a file again when it is important', { [MY]: 'extends: [./a.yml, ./b.yml, ./a.yml !important]', 'themes/a.yml': '', 'themes/b.yml': '' }, ['./a.yml', './b.yml', './a.yml', MY]],
    ['a bundled theme again when it is important, without what it extends', { [MY]: 'extends: [default-for-print, default-for-print !important]' }, ['default', 'default-for-print', 'default: repeated', 'default-for-print', MY]],
    ['a circle', { [MY]: 'extends: ./a.yml', 'themes/a.yml': 'extends: ./my-theme.yml' }, ['./my-theme.yml: repeated', './a.yml', MY]],
  ])('is right for %s', (_name, files, expected) => {
    const chain = chainOf(files);
    expect(summary(chain)).toEqual(expected);
    expect(chain.broken).toBe(false);
  });

  it('says which theme names another one', () => {
    const { entries } = chainOf({ [MY]: 'extends: [default-for-print, ./a.yml]', 'themes/a.yml': 'extends: [./b.yml, ./my-theme.yml]', 'themes/b.yml': '' });
    expect(entries.map(({ name, extendedBy }) => [name, extendedBy])).toEqual([
      ['default', 'default-for-print'],
      ['default-for-print', MY],
      ['./b.yml', 'themes/a.yml'],
      ['./my-theme.yml', 'themes/a.yml'],
      ['./a.yml', MY],
      [MY, undefined],
    ]);
  });

  it('gives what each theme says', () => {
    const [parent, selected] = chainOf({ [MY]: 'extends: ./a.yml\nbase: {font-size: 9}', 'themes/a.yml': 'base: {font-size: 8}' }).entries;
    expect(parent).toMatchObject({ kind: 'project', path: 'themes/a.yml', theme: { entries: [{ key: 'base_font_size', value: 8 }] } });
    expect(selected).toMatchObject({ kind: 'project', path: MY, theme: { entries: [{ key: 'base_font_size', value: 9 }] } });
  });

  it('takes the names in the base theme as they are, as the renderer does', () => {
    const keys = chainOf({ [MY]: 'extends: base' }).entries[0].theme?.entries.map(({ key }) => key);
    expect(keys).toEqual(expect.arrayContaining(['base_font_family', 'sidebar_title_align', 'role_line-through_text_decoration']));
    expect(keys).not.toContain('sidebar_title_text_align');
  });

  it('treats a selected theme with the long file ending as the file the renderer gets', () => {
    const files = { 'themes/my-theme.yaml': 'extends: ./a.yml', 'themes/a.yml': 'extends: ./my-theme.yml' };
    expect(summary(chainOf(files, 'themes/my-theme.yaml'))).toEqual(['./my-theme.yml: repeated', './a.yml', 'themes/my-theme.yaml']);
  });
});

const pathOf = (files: Record<string, string>, name: string) => chainOf(files).entries.find((entry) => entry.name === name)?.path;

describe('where a theme is looked for', () => {
  it.each([
    ['house', 'themes/house-theme.yml'],
    ['./house', 'themes/house-theme.yml'],
    ['/house', 'themes/house-theme.yml'],
    ['sub/house.yml', 'themes/sub/house.yml'],
    ['../house.yml', 'house.yml'],
  ])('finds %s', (name, path) => {
    expect(pathOf({ [MY]: `extends: ${name}`, [path]: '' }, name)).toBe(path);
  });

  it('looks beside the file that names it only for a name that says so', () => {
    const files = { [MY]: 'extends: sub/a.yml', 'themes/sub/a.yml': 'extends: [./b.yml, c.yml]', 'themes/sub/b.yml': '', 'themes/c.yml': '' };
    expect([pathOf(files, './b.yml'), pathOf(files, 'c.yml')]).toEqual(['themes/sub/b.yml', 'themes/c.yml']);
  });

  it('goes on from the folder that a name beside the file is in', () => {
    const files = { [MY]: 'extends: sub/a.yml', 'themes/sub/a.yml': 'extends: ./b.yml', 'themes/sub/b.yml': 'extends: c.yml', 'themes/sub/c.yml': '' };
    expect(pathOf(files, 'c.yml')).toBe('themes/sub/c.yml');
  });
});

describe('a chain that cannot be used', () => {
  it.each<[string, Record<string, string>, readonly string[]]>([
    ['a file that is not there', { [MY]: 'extends: [./a.yml, default]' }, ['./a.yml: missing', 'default', MY]],
    ['a file that cannot be read', { [MY]: 'extends: ./a.yml', 'themes/a.yml': 'a: [' }, ['./a.yml: unreadable', MY]],
    ['a file outside the project', { [MY]: 'extends: ../../a.yml' }, ['../../a.yml: outside-project', MY]],
    ['a file by its place on the machine', { [MY]: 'extends: /etc/a.yml' }, ['/etc/a.yml: outside-project', MY]],
    ['a file with the long ending', { [MY]: 'extends: ./a.yaml', 'themes/a.yaml': '' }, ['./a.yaml: unsupported-name', MY]],
    ['the selected theme itself', { [MY]: 'a: [' }, [`${MY}: unreadable`]],
  ])('says so for %s', (_name, files, expected) => {
    const chain = chainOf(files);
    expect(summary(chain)).toEqual(expected);
    expect(chain.broken).toBe(true);
  });

  it('keeps the path of a missing file and the reason for an unreadable one', () => {
    const { entries } = chainOf({ [MY]: 'extends: [./a.yml, ./b.yml]', 'themes/b.yml': 'a:\n\tb: 1' });
    expect(entries).toMatchObject([{ path: 'themes/a.yml' }, { path: 'themes/b.yml', problem: { line: 2 } }, {}]);
  });
});

describe('a chain made to cost much', () => {
  it('comes to an end when a circle is important', () => {
    const chain = chainOf({ [MY]: 'extends: ./a.yml !important', 'themes/a.yml': 'extends: ./my-theme.yml !important' });
    expect(chain.entries.filter(({ state }) => state === 'loaded')).toHaveLength(32);
    expect(chain.entries.filter(({ state }) => state === 'too-many')).toHaveLength(1);
    expect(chain.broken).toBe(true);
  });

  it('does not multiply when every theme names many important ones', () => {
    const targets = Array.from({ length: 200 }, () => './my-theme.yml !important').join(', ');
    expect(chainOf({ [MY]: `extends: [${targets}]` }).entries).toHaveLength(33);
  });

  it('does not list the same names again and again when a theme with thousands of them is important', () => {
    const { entries, broken } = chainOf({ [MY]: `extends: [${'default, '.repeat(5000)}./my-theme.yml !important]` });
    expect(entries.length).toBeLessThan(1100);
    expect(entries.filter(({ state }) => state === 'too-many')).toHaveLength(1);
    expect(entries.at(-1)).toMatchObject({ name: MY, state: 'loaded' });
    expect(broken).toBe(true);
  });

  it('reads no more text from all files than from one', () => {
    const large = `# ${'x'.repeat(200 * 1024)}\n`;
    const files = { [MY]: `extends: [./a.yml, ./b.yml, ./c.yml]\n${large}`, 'themes/a.yml': large, 'themes/b.yml': large, 'themes/c.yml': '' };
    expect(summary(chainOf(files))).toEqual(['./a.yml', './b.yml: unreadable', './c.yml', MY]);
    expect(chainOf(files).entries[1].problem).toMatchObject({ tooLarge: true });
  });

  it('calls a circle of aliases a mistake, not too large', () => {
    const { problem } = chainOf({ [MY]: 'extends: ./a.yml', 'themes/a.yml': 'a: &a\n  b: *a\n' }).entries[0];
    expect(problem?.message).toBeDefined();
    expect(problem).not.toHaveProperty('tooLarge');
  });

  it('charges a theme once, however often it is read', () => {
    const files = { [MY]: 'extends: [./a.yml, ./a.yml !important, ./a.yml !important]', 'themes/a.yml': `# ${'x'.repeat(300 * 1024)}\n` };
    expect(summary(chainOf(files))).toEqual(['./a.yml', './a.yml', './a.yml', MY]);
  });

  it('follows no more aliases in all files than in one', () => {
    const wide = `a: &a [${'1,'.repeat(3000)}1]\n${Array.from({ length: 40 }, (_, index) => `k${index}: *a`).join('\n')}\n# ${'x'.repeat(4000)}`;
    const files = { [MY]: `extends: [./a.yml, ./b.yml]\n${wide}`, 'themes/a.yml': wide, 'themes/b.yml': wide };
    expect(summary(chainOf(files))).toEqual(['./a.yml', './b.yml: unreadable', MY]);
  });
});
