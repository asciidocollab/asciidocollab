import { EditorState } from '@codemirror/state';
import { symbolAtCursor } from '@/lib/codemirror/asciidoc-symbol-at-cursor';

/** A text with the cursor at a place. */
const viewAt = (content: string, head: number) => ({ state: EditorState.create({ doc: content, selection: { anchor: head } }) });

describe('symbolAtCursor', () => {
  test('detects an attribute reference {attr} as the attribute kind', () => {
    const content = 'Value is {product} today';
    expect(symbolAtCursor(viewAt(content, content.indexOf('product')))).toEqual({
      kind: 'attribute',
      name: 'product',
    });
  });

  test.each([
    ['a bibliography anchor with a label', '* [[[okafor2021,1]]] C. Okafor.', 'okafor2021'],
    ['a bibliography anchor', '* [[[haldane2019]]] R. Haldane.', 'haldane2019'],
    ['an anchor with reference text', '[[install,Installing]]', 'install'],
  ])('detects %s as the anchor kind', (_label, content, name) => {
    expect(symbolAtCursor(viewAt(content, content.indexOf(name) + 2))).toEqual({ kind: 'anchor', name });
  });

  test('detects an attribute definition :name: as the attribute kind', () => {
    const content = ':product: AsciiDoc';
    expect(symbolAtCursor(viewAt(content, 4))).toEqual({ kind: 'attribute', name: 'product' });
  });

  test('detects an unset attribute definition :name!: as the attribute kind', () => {
    const content = ':sectids!:';
    expect(symbolAtCursor(viewAt(content, 3))).toEqual({ kind: 'attribute', name: 'sectids' });
  });

  test('detects a [[block]] anchor as the anchor kind', () => {
    const content = '[[install]]\n== Installing';
    expect(symbolAtCursor(viewAt(content, 4))).toEqual({ kind: 'anchor', name: 'install' });
  });

  test('detects a [#id] anchor as the anchor kind', () => {
    const content = '[#setup]\n== Setup';
    expect(symbolAtCursor(viewAt(content, 3))).toEqual({ kind: 'anchor', name: 'setup' });
  });

  test('detects an angle-bracket xref <<id,label>> as the anchor kind', () => {
    const content = 'See <<install,here>> for details';
    expect(symbolAtCursor(viewAt(content, content.indexOf('install')))).toEqual({
      kind: 'anchor',
      name: 'install',
    });
  });

  test('detects an xref:target[] macro, using the fragment after a path', () => {
    const content = 'See xref:guide.adoc#install[the guide]';
    expect(symbolAtCursor(viewAt(content, content.indexOf('install')))).toEqual({
      kind: 'anchor',
      name: 'install',
    });
  });

  test('detects the inline anchor:id[] macro as the anchor kind', () => {
    const content = 'Start here anchor:setup[] and read on';
    expect(symbolAtCursor(viewAt(content, content.indexOf('setup')))).toEqual({
      kind: 'anchor',
      name: 'setup',
    });
  });

  test('returns null for a cross-reference whose target is only whitespace', () => {
    // `<< >>` parses as a reference but names nothing, and offering a rename of the empty string
    // would pre-fill the refactor dialog with a symbol no file can define.
    const content = 'See << >> for details';
    expect(symbolAtCursor(viewAt(content, content.indexOf('<<') + 2))).toBeNull();
  });

  test.each([
    ['a condition', 'ifdef::web+print[]\nx\nendif::[]', 'print'], ['a condition that compares', 'ifeval::["{edition}" == "2"]\nx\nendif::[]', 'edition'], ['a `{set:}`', 'x {set:edition:2}', 'edition'],
    ['a counter', 'x {counter:Step}', 'Step'], ['a condition that is not met', 'ifdef::web[]\nx {Edition}\nendif::[]', 'Edition'],
  ])('detects the name in %s', (_, content, name) => {
    expect(symbolAtCursor(viewAt(content, content.indexOf(name) + 1))).toEqual({ kind: 'attribute', name });
  });

  test.each([['a listing', '----\n{name}\n----'], ['a comment', '// {name}'], ['a passthrough', 'x +{name}+'], ['an escaped reference', String.raw`x \{name}`], ['the value of a `{set:}`', '{set:a:name}']])('takes nothing for an attribute in %s', (_, content) => {
    expect(symbolAtCursor(viewAt(content, content.indexOf('name') + 1))).toBeNull();
  });

  test('returns null when the cursor is on plain text', () => {
    const content = 'just some prose here';
    expect(symbolAtCursor(viewAt(content, 5))).toBeNull();
  });

  test('is position-aware: ignores a token elsewhere on the line', () => {
    const content = '{first} and {second}';
    expect(symbolAtCursor(viewAt(content, content.indexOf('second')))).toEqual({
      kind: 'attribute',
      name: 'second',
    });
  });
});
