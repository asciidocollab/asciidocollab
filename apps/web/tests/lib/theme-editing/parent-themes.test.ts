import { readThemeSource } from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { chainProblem, circularParent, isDropped, parentLabel, parentOptions, parentsText, themesBasedOn, unloadedParent } from '@/lib/theme-editing/parent-themes';

const chainOf = (text: string, files: Record<string, string> = {}, path = 'themes/mine.yml') => projectThemeChain(path, text, files);
const textOf = (text: string) => parentsText(readThemeSource(text));
const own = (files: Record<string, string>, text = 'extends: default', parents = ['default']) =>
  parentOptions('themes/mine.yml', files, chainOf(text, files), parents).filter(({ path }) => path !== undefined);

describe('what a parent is called', () => {
  it.each([
    ['default', 'Default theme'],
    ['base !important', 'Base theme'],
    ['./brand/house-theme.yml', 'house-theme.yml'],
  ])('%s is %s', (name, label) => expect(parentLabel(name)).toBe(label));

  it.each([
    ['extends: default', 'the default theme'],
    ['extends: ./house-theme.yml', 'house-theme.yml'],
    ['extends: [default, ./house-theme.yml]', 'the themes it is based on'],
    ['base:\n  font-size: 12', 'the built-in values'],
  ])('in a sentence, %j is %s', (text, words) => expect(textOf(text)).toBe(words));
});

describe('the themes to choose from', () => {
  it('has those of the renderer first, with the usual one at the top', () => {
    expect(parentOptions('mine.yml', {}, chainOf(''), [])[0]).toMatchObject({ value: 'default', label: 'Default theme' });
  });

  it('names the files of the project from the folder of the open theme, without that theme and without .yaml', () => {
    const files = { 'themes/mine.yml': '', 'themes/b.yml': '', 'brand/a.yml': '', 'c.yml': '', 'themes/d.yaml': '', 'themes/e.txt': '' };
    expect(own(files).map(({ value, label, description }) => [value, label, description])).toEqual([
      ['./../brand/a.yml', 'a.yml', 'In brand'],
      ['./b.yml', 'b.yml', 'In themes'],
      ['./../c.yml', 'c.yml', undefined],
    ]);
  });

  it('keeps the way in which the file writes the present one', () => {
    expect(own({ 'themes/b.yml': 'extends: default' }, 'extends: ././b.yml', ['././b.yml'])[0]?.value).toBe('././b.yml');
  });

  it('does not take a theme further up for the present one because it is written the same way', () => {
    const files = { 'themes/house.yml': 'extends: ./../brand/brand.yml', 'brand/brand.yml': 'extends: ././house.yml', 'brand/house.yml': '' };
    expect(own(files, 'extends: ././house.yml', ['././house.yml']).map(({ path, value }) => [path, value])).toEqual([
      ['brand/brand.yml', './../brand/brand.yml'],
      ['brand/house.yml', './../brand/house.yml'],
      ['themes/house.yml', '././house.yml'],
    ]);
  });

  it('leaves out a file whose name cannot be used, and has those beside the open theme in a folder with such a name', () => {
    expect(own({ 'themes/house%20style.yml': '', 'themes/100%.yml': '' }).map(({ value }) => value)).toEqual(['./100%.yml']);
    const files = { 'my%20themes/b.yml': '' };
    expect(parentOptions('my%20themes/mine.yml', files, chainOf('', files, 'my%20themes/mine.yml'), []).at(-1)?.value).toBe('./b.yml');
  });

  it('offers names that find the file again', () => {
    const files = { 'brand/a.yml': 'extends: default' };
    const [option] = own(files);
    expect(chainOf(`extends: ${option?.value}`, files)).toMatchObject({ broken: false });
  });
});

describe('a parent that is not loaded', () => {
  const chain = chainOf('extends: ./b.yml', { 'themes/b.yml': 'extends: ./later.yml' });
  it('is one of the project, or may be while the files of the project are not known', () => {
    expect(unloadedParent(chain, ['themes/b.yml', 'themes/later.yml'])).toBe('later.yml');
    expect(unloadedParent(chain, undefined)).toBe('later.yml');
  });
  it('is none that the project does not have, and none that is there', () => {
    expect(unloadedParent(chain, ['themes/b.yml'])).toBeUndefined();
    expect(unloadedParent(chainOf('extends: default'), undefined)).toBeUndefined();
  });
});

describe('what is wrong with a parent', () => {
  it.each([
    ['extends: ./gone.yml', {}, 'gone.yml is not in this project.'],
    ['extends: ./b.yml', { 'themes/b.yml': 'base:\n  a: [\n' }, /^b\.yml cannot be read because of a mistake in line \d+\.$/],
    ['extends: ./../../out.yml', {}, /outside this project/],
    ['extends: ./house%20style.yml', { 'themes/house%20style.yml': '' }, './house%20style.yml cannot be used, because its name has %20 in it. Give the file another name.'],
    ['extends: ./b.yaml', { 'themes/b.yaml': 'extends: default' }, /ends in \.yaml/],
  ])('%s', (text, files, words) => {
    expect(chainProblem(chainOf(text, files))).toEqual({ text: typeof words === 'string' ? words : expect.stringMatching(words), stopsPdf: true });
    expect(isDropped(chainOf(text, files))).toBe(true);
  });

  it('knows a parent whose text can be read and at which the PDF stops all the same', () => {
    expect(chainProblem(chainOf('extends: ./b.yml', { 'themes/b.yml': 'v: true\nz: -$v\n' }))).toEqual({ text: 'b.yml has a value at which the PDF stops, in line 2.', stopsPdf: true });
    expect(chainProblem(chainOf('extends: default\nv: true\nz: -$v\n'))).toBeUndefined();
  });

  it('gives no line when none is to blame', () => {
    expect(chainProblem(chainOf('extends: ./b.yml', { 'themes/b.yml': 'v: true\nfont:\n  fallbacks: [-$v]\n' }))).toEqual({ text: 'b.yml has a value at which the PDF stops.', stopsPdf: true });
    expect(chainProblem(chainOf('extends: ./b.yml', { 'themes/b.yml': '- a\n' }))?.text).toMatch(/^b\.yml cannot be read because of a mistake/);
  });

  it('does not call it a mistake that themes are large together', () => {
    const large = `# ${'x'.repeat(300 * 1024)}\n`;
    const chain = chainOf(`extends: ./b.yml\n${large}`, { 'themes/b.yml': large });
    expect(chainProblem(chain)).toEqual({ text: 'This theme and those it is based on are too large together to be shown here. The PDF can still use them.', stopsPdf: false });
    expect(isDropped(chain)).toBe(false);
  });

  it('names what stops the PDF rather than what is only too large to be shown', () => {
    const large = `# ${'x'.repeat(300 * 1024)}\n`;
    const text = `extends: [./b.yml, ./gone.yml]\n${large}`;
    expect(chainProblem(chainOf(text, { 'themes/b.yml': large }))).toEqual({ text: 'gone.yml is not in this project.', stopsPdf: true });
    expect(isDropped(chainOf(text, { 'themes/b.yml': large }))).toBe(true);
  });

  it('finds the mistake in the parent of a parent', () => {
    expect(chainProblem(chainOf('extends: ./b.yml', { 'themes/b.yml': 'extends: ./gone.yml' }))).toEqual({ text: 'gone.yml is not in this project.', stopsPdf: true });
  });

  it('has nothing to say when all of them can be used', () => {
    expect(chainProblem(chainOf('extends: default'))).toBeUndefined();
    expect(circularParent(chainOf('extends: default'))).toBeUndefined();
  });

  it('names the theme that is based on the open one in turn', () => {
    const files = { 'themes/b.yml': 'extends: ./mine.yml\nbase:\n  font-size: 9\n', 'themes/mine.yml': 'extends: ./b.yml\n' };
    expect(circularParent(chainOf('extends: ./b.yml\n', files))).toBe('b.yml');
  });

  it.each([
    ['the last of several is', 'extends: [./a.yml, ./b.yml]', { 'themes/a.yml': 'base:\n  font-size: 9', 'themes/b.yml': 'extends: [./mine.yml, ./c.yml]', 'themes/c.yml': '' }, 'b.yml'],
    ['a parent of a parent is', 'extends: ./a.yml', { 'themes/a.yml': 'extends: [./b.yml, ./c.yml]', 'themes/b.yml': '', 'themes/c.yml': 'extends: ./mine.yml' }, 'c.yml'],
    ['the open one names itself as well', 'extends: [./mine.yml, ./b.yml]', { 'themes/b.yml': 'extends: ./mine.yml' }, 'b.yml'],
    ['only the open one names itself', 'extends: [./mine.yml, ./b.yml]', { 'themes/b.yml': '' }, undefined],
  ])('names the right one when %s', (_name, text, files, expected) => {
    expect(circularParent(chainOf(text, files))).toBe(expected);
  });

  it('knows a theme that ends in .yaml under the name the PDF gives it', () => {
    expect(circularParent(chainOf('extends: ./b.yml', { 'themes/b.yml': 'extends: ./mine.yml' }, 'themes/mine.yaml'))).toBe('b.yml');
  });

  it('says when there are too many', () => {
    const files = Object.fromEntries(Array.from({ length: 80 }, (_, index) => [`themes/t${index}.yml`, `extends: ./t${index + 1}.yml`]));
    expect(chainProblem(chainOf('extends: ./t0.yml', files))).toEqual({ text: 'This theme is made of more themes than can be shown here. The PDF can still use them.', stopsPdf: false });
    expect(isDropped(chainOf('extends: ./t0.yml', files))).toBe(false);
  });

  it.each([
    ['names itself', 'extends: ./mine.yml !important', {}],
    ['is named by its parent', 'extends: ./a.yml !important', { 'themes/a.yml': 'extends: ./mine.yml !important' }],
    ['has two parents that name each other', 'extends: ./a.yml', { 'themes/a.yml': 'extends: ./b.yml !important', 'themes/b.yml': 'extends: ./a.yml !important' }],
  ])('knows that a circle without an end stops the PDF, when a theme %s', (_name, text, files) => {
    expect(chainProblem(chainOf(text, files))).toEqual({ text: 'This theme is made of more themes than can be read.', stopsPdf: true });
    expect(isDropped(chainOf(text, files))).toBe(true);
  });
});

it('finds the themes in other folders that are based on the open one, also through another', () => {
  const files = {
    'brand/base-theme.yml': 'extends: default\n',
    'brand/beside-theme.yml': 'extends: ./base-theme.yml\n',
    'docs/house-theme.yml': 'extends: ../brand/beside-theme.yml\n',
    'docs/other-theme.yml': 'extends: default\n',
    'notes.txt': 'extends: ./brand/base-theme.yml\n',
    'root-theme.yaml': 'extends: ./brand/base-theme.yml\n',
  };
  expect(themesBasedOn('brand/base-theme.yml', files)).toEqual(['docs/house-theme.yml', 'root-theme.yaml']);
  expect(themesBasedOn('docs/other-theme.yml', files)).toEqual([]);
});
