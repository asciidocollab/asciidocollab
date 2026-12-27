import {
  stripComment,
  themeCursorContext,
} from '@/lib/codemirror/theme/theme-yaml';

/** Offset of the first occurrence of `needle`, plus `delta`. */
function at(text: string, needle: string, delta = 0): number {
  return text.indexOf(needle) + delta;
}

describe('stripComment', () => {
  it('removes a trailing comment', () => {
    expect(stripComment(' landscape  # the wide one')).toBe(' landscape  ');
  });

  it('keeps a hash-prefixed colour, which is a value and not a comment', () => {
    expect(stripComment(' #333333')).toBe(' #333333');
    expect(stripComment(' #333333 # body')).toBe(' #333333 ');
  });

  it('ignores a hash inside quotes', () => {
    expect(stripComment(" '#FFFFFF'")).toBe(" '#FFFFFF'");
    expect(stripComment(' "a # b"')).toBe(' "a # b"');
  });

  it('leaves a value with no comment alone', () => {
    expect(stripComment(' Noto Serif')).toBe(' Noto Serif');
  });
});

describe('themeCursorContext', () => {
  it('reports the enclosing path while a key is being typed', () => {
    const text = 'heading:\n  h2:\n    font-c';
    const context = themeCursorContext(text, text.length);
    expect(context).toMatchObject({ parentPath: 'heading.h2', typed: 'font-c', inValue: false });
    expect(text.slice(context!.from)).toBe('font-c');
  });

  it('reports an empty path at the top level', () => {
    const text = 'pag';
    expect(themeCursorContext(text, 3)).toMatchObject({ parentPath: '', typed: 'pag', inValue: false });
  });

  it('closes sibling paths so a dedented key completes at the right level', () => {
    const text = 'heading:\n  h2:\n    font-color: 194F8A\nlin';
    expect(themeCursorContext(text, text.length)).toMatchObject({ parentPath: '', typed: 'lin' });
  });

  it('switches to value completion past the colon', () => {
    const text = 'page:\n  layout: land';
    const context = themeCursorContext(text, text.length);
    expect(context).toMatchObject({ inValue: true, key: 'page.layout', typed: 'land' });
    expect(text.slice(context!.from)).toBe('land');
  });

  it('offers value completion on an empty value', () => {
    const text = 'page:\n  layout: ';
    expect(themeCursorContext(text, text.length)).toMatchObject({
      inValue: true,
      key: 'page.layout',
      typed: '',
    });
  });

  it('does not complete inside a comment', () => {
    const text = '# page.lay';
    expect(themeCursorContext(text, text.length)).toBeNull();
  });

  it('does not complete where a key could not go', () => {
    const text = 'page:\n  [not a key';
    expect(themeCursorContext(text, text.length)).toBeNull();
  });

  it('reads the line the cursor is on, not the last one', () => {
    const text = 'page:\n  lay\nbase:\n  font-size: 10';
    const context = themeCursorContext(text, at(text, '  lay', 5));
    expect(context).toMatchObject({ parentPath: 'page', typed: 'lay' });
  });
});
