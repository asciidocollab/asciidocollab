import { assembleIncludes, mermaidThemeFinder } from '../src';

describe('mermaidThemeFinder', () => {
  const written = [
    '= Doc', // 1
    ':brand: neo', // 2
    ':mermaid-theme: {brand}', // 3
    '',
    '[mermaid]', // 5
    '',
    ':brand: redux', // 7
    ':Mermaid-Theme!:', // 8
    '',
    '[mermaid]', // 10
    '',
    'ifdef::missing[]',
    ':mermaid-theme: dark', // 13
    'endif::[]',
    '{set:mermaid-theme:base}', // 15
    '',
    '[mermaid]', // 17
    '',
  ].join('\n');

  it.each([
    [5, 'neo'],
    [10, undefined],
    [15, undefined],
    [17, 'base'],
  ])('gives the block at line %i the theme that the document has there', (line, theme) => {
    expect(mermaidThemeFinder(written, new Map())(line, undefined)).toBe(theme);
  });

  it.each([
    ['forest', 'forest'],
    ['"forest"', 'forest'],
    ["'forest'", 'forest'],
    ['"{brand}-dark"', 'redux-dark'],
    ['{unknown}', '{unknown}'],
    ['""', ''],
  ])('puts %s of a block before the theme of the document', (attribute, theme) => {
    expect(mermaidThemeFinder(written, new Map())(17, attribute)).toBe(theme);
  });

  it('starts from the attributes that the renderer is given', () => {
    const find = mermaidThemeFinder('[mermaid]\n\n:mermaid-theme: base\n\n[mermaid]', new Map([['mermaid-theme', 'dark']]));

    expect([find(1, undefined), find(5, undefined)]).toEqual(['dark', 'base']);
  });

  it('leaves out what the renderer leaves out', () => {
    const content = 'ifdef::backend-pdf[]\n:mermaid-theme: base\nendif::[]\n\n[mermaid]';

    expect(mermaidThemeFinder(content, new Map([['backend-pdf', '']]))(5, undefined)).toBe('base');
    expect(mermaidThemeFinder(content, new Map([['backend-html5', '']]))(5, undefined)).toBeUndefined();
  });

  it('sees what an included file sets, below its include', () => {
    const files: Record<string, string> = { 'main.adoc': '[mermaid]\n\ninclude::settings.adoc[]\n\n[mermaid]', 'settings.adoc': ':mermaid-theme: neo' };
    const { content } = assembleIncludes('main.adoc', {
      readFile: (path) => files[path] ?? null,
      resolveSandboxedPath: (_from, target) => ({ ok: true, path: target }),
      buildPlaceholder: () => '',
    });
    const lines = content.split('\n');
    const find = mermaidThemeFinder(content, new Map());

    expect([find(1, undefined), find(lines.lastIndexOf('[mermaid]') + 1, undefined)]).toEqual([undefined, 'neo']);
  });

  it('sets nothing from an include that is still there', () => {
    const content = ':mermaid-theme: base\n\ninclude::missing.adoc[]\n:mermaid-theme: neo\n\n[mermaid]';

    expect(mermaidThemeFinder(content, new Map())(6, undefined)).toBe('neo');
  });

  it('gives no theme where nothing asks for one', () => {
    expect(mermaidThemeFinder('[mermaid]', new Map())(1, undefined)).toBeUndefined();
  });
});
