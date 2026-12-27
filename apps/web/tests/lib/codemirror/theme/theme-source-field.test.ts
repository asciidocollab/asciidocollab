import { EditorState } from '@codemirror/state';
import { readOpenTheme, themeSourceField } from '@/lib/codemirror/theme/theme-source-field';

const seen = (text: string) => readOpenTheme(text).source.definitions.toSorted((a, b) => a.line - b.line).map(({ path, line }) => `${path.join('.')} in ${line}`);

describe('the settings of a theme file with a mistake in it', () => {
  it('are those of the parts that can be read, each at its place', () => {
    const text = 'base:\n  font-size: 12\ncode: [\npage:\n  margin: [1in, 2in]\n  size: A4\n  size: A5\n';
    const { source, problem } = readOpenTheme(text);
    expect(problem).toBeDefined();
    expect(seen(text)).toEqual(['base.font-size in 2', 'page.margin in 5', 'page.size in 6', 'page.size in 7']);
    const at = (line: number) => source.definitions.find((definition) => definition.line === line);
    expect(at(5)?.parts?.map(({ from, to }) => text.slice(from, to))).toEqual(['1in', '2in']);
    expect(at(6)?.replacedBy).toBe(7);
  });

  it('are those above a mistake inside a part', () => {
    expect(seen('page:\n  size: A4\n  margin: "1in\n  layout: portrait\n')).toContain('page.size in 2');
  });
});

it('reads the parts of a text that takes the place of the whole one', () => {
  const state = EditorState.create({ doc: 'link:\n  font-size: 12\n', extensions: [themeSourceField] });
  const { source, readable } = state.update({ changes: { from: 0, to: state.doc.length, insert: 'code: [\npage:\n  size: A4\n' } }).state.field(themeSourceField);
  expect(source.definitions.map(({ path }) => path.join('.'))).toEqual(['page.size']);
  expect(readable).toContain('size: A4');
  expect(readable).not.toContain('link');
});

/** The settings after a change of some words, with what is known of each. */
function settingsAfter(theme: string, old: string, insert: string) {
  const state = EditorState.create({ doc: theme, extensions: [themeSourceField] });
  const broken = state.update({ changes: { from: theme.length, insert: 'code: [\n' } }).state;
  const from = theme.indexOf(old);
  const { state: changed } = broken.update({ changes: { from, to: from + old.length, insert } });
  const { definitions } = changed.field(themeSourceField).source;
  return definitions.map(({ path, value, line, valueFrom, valueTo, isOutdated }) => [path.join('.'), value, line, changed.sliceDoc(valueFrom, valueTo), isOutdated ?? false]);
}

describe('a setting that is changed while another part of the file cannot be read', () => {
  const TEXT = 'page:\n  size: A4\nbase:\n  font-size: 12\n  font-style: bolt\n';

  it('has its new value and name', () => {
    expect(settingsAfter(TEXT, 'bolt', 'bold')).toEqual([['page.size', 'A4', 2, 'A4', false], ['base.font-size', 12, 4, '12', false], ['base.font-style', 'bold', 5, 'bold', false]]);
    expect(settingsAfter(TEXT, 'base:', 'link:').map(([name]) => name)).toEqual(['page.size', 'link.font-size', 'link.font-style']);
  });

  it('has its new value at the end of the file too', () => {
    const state = EditorState.create({ doc: 'code: [\nbase:\n  font-style: bold', extensions: [themeSourceField] });
    const { source } = state.update({ changes: { from: state.doc.length - 1, to: state.doc.length } }).state.field(themeSourceField);
    expect(source.definitions.map(({ value }) => value)).toEqual(['bol']);
  });

  it('counts as unknown when its own part cannot be read either', () => {
    expect(settingsAfter(TEXT, 'bolt', '"bold')).toEqual([['page.size', 'A4', 2, 'A4', false], ['base.font-size', 12, 4, '12', true], ['base.font-style', undefined, 5, '"bold', true]]);
  });
});

it('has every new value after hundreds of changes at once in a file that cannot be read', () => {
  const theme = Array.from({ length: 600 }, (_, index) => `role_r${index}_font-size: 1\n`).join('');
  const state = EditorState.create({ doc: `${theme}code: [\n`, extensions: [themeSourceField] });
  const changes = Array.from({ length: 600 }, (_, index) => ({ from: state.doc.line(index + 1).to, insert: '2' }));
  const { source, problem } = state.update({ changes }).state.field(themeSourceField);
  expect(problem).toBeDefined();
  expect(source.definitions.map(({ value }) => value)).toEqual(changes.map(() => 12));
});

it('does not guess the values that a merge brings in, which are all written in one place', () => {
  const state = EditorState.create({ doc: 'base:\n  <<: {font-size: 12, font-color: 333333}\ncode: [\n', extensions: [themeSourceField] });
  const broken = state.update({ changes: { from: state.doc.toString().indexOf('12'), insert: '[' } }).state;
  expect(broken.field(themeSourceField).source.definitions.map(({ value }) => value)).toEqual([undefined, undefined]);
});

it('forgets a setting that is deleted while the rest cannot be read', () => {
  const state = EditorState.create({ doc: 'base:\n  font-size: 12\npage:\n  size: A4\n', extensions: [themeSourceField] });
  const from = state.doc.line(3).from;
  const { source, problem } = state.update({ changes: { from, to: state.doc.length, insert: 'code: [' } }).state.field(themeSourceField);
  expect(problem).toBeDefined();
  expect(source.definitions.map(({ path }) => path.join('.'))).toEqual(['base.font-size']);
});
