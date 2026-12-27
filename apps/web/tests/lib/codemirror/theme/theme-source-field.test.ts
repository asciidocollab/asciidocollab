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

it('forgets a setting that is deleted while the rest cannot be read', () => {
  const state = EditorState.create({ doc: 'base:\n  font-size: 12\npage:\n  size: A4\n', extensions: [themeSourceField] });
  const from = state.doc.line(3).from;
  const { source, problem } = state.update({ changes: { from, to: state.doc.length, insert: 'code: [' } }).state.field(themeSourceField);
  expect(problem).toBeDefined();
  expect(source.definitions.map(({ path }) => path.join('.'))).toEqual(['base.font-size']);
});
