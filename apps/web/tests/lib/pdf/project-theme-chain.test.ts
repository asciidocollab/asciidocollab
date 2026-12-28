import { missingThemePaths, parentThemeFiles, projectThemeChain } from '@/lib/pdf/project-theme-chain';

/** The state of each theme a text extends. */
function statesOf(text: string, files: Record<string, string> = {}): string[] {
  return projectThemeChain('themes/house-theme.yml', text, files).entries.map(({ name, state }) => `${name}: ${state}`);
}

describe('projectThemeChain', () => {
  it('refuses a theme outside the project', () => {
    expect(statesOf('extends: ../../secret.yml\n')).toEqual(['../../secret.yml: outside-project', 'themes/house-theme.yml: loaded']);
  });

  it('never takes a name with an escape for another file, since the renderer reads it as it is written', () => {
    expect(statesOf('extends: ./a%20b.yml\n', { 'themes/a b.yml': 'page: {}\n' })[0]).toBe('./a%20b.yml: outside-project');
    expect(statesOf('extends: ./100%.yml\n', { 'themes/100%.yml': 'page: {}\n' })[0]).toBe('./100%.yml: loaded');
  });

  it('is not misled by a name every object has', () => {
    expect(statesOf('extends: ../constructor.yml\n')).toContain('../constructor.yml: missing');
  });

  it('uses the typed text also when the theme extends itself', () => {
    const files = { 'themes/house-theme.yml': 'the stored text' };
    const chain = projectThemeChain('themes/house-theme.yml', 'extends: ./house-theme.yml !important\n', files);
    expect(chain.entries.every(({ state }) => state !== 'unreadable')).toBe(true);
    expect(parentThemeFiles(chain, files)).toEqual({});
  });
});

describe('missingThemePaths', () => {
  it('names the files that are not held, and not those that are', () => {
    const chain = projectThemeChain('house-theme.yml', 'extends: [default, ./here.yml, brand, ../out.yml]\n', { 'here.yml': '' });
    expect(missingThemePaths(chain)).toEqual(['brand-theme.yml']);
  });
});
