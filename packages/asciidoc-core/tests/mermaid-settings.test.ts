import { assembleIncludes, mermaidSettings, renderedLines } from '../src';

/** The theme of one block, or of one with that `theme` attribute. */
function themeAt(content: string, line: number, theme?: string, start: ReadonlyMap<string, string> = new Map()): string | undefined {
  return mermaidSettings(content, start, [{ line, settings: theme === undefined ? {} : { theme } }])[0].theme;
}

describe('mermaidSettings', () => {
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
    expect(themeAt(written, line)).toBe(theme);
  });

  it.each([
    ['forest', 'forest'],
    ['"forest"', 'forest'],
    ["'forest'", 'forest'],
    ['"{brand}-dark"', 'redux-dark'],
    ['{unknown}', '{unknown}'],
    ['""', ''],
  ])('puts %s of a block before the theme of the document', (attribute, theme) => {
    expect(themeAt(written, 17, attribute)).toBe(theme);
  });

  it('starts from the attributes that the renderer is given', () => {
    const start = new Map([['mermaid-theme', 'dark']]);
    const content = '[mermaid]\n\n:mermaid-theme: base\n\n[mermaid]';

    expect([themeAt(content, 1, undefined, start), themeAt(content, 5, undefined, start), themeAt('[mermaid]', 1, undefined, start)]).toEqual(['dark', 'base', 'dark']);
  });

  it('leaves out what the renderer leaves out', () => {
    const content = 'ifdef::backend-pdf[]\n:mermaid-theme: base\nendif::[]\n\n[mermaid]';

    expect(themeAt(content, 5, undefined, new Map([['backend-pdf', '']]))).toBe('base');
    expect(themeAt(content, 5, undefined, new Map([['backend-html5', '']]))).toBeUndefined();
  });

  it('sees what an included file sets, below its include', () => {
    const files: Record<string, string> = { 'main.adoc': '[mermaid]\n\ninclude::settings.adoc[]\n\n[mermaid]', 'settings.adoc': ':mermaid-theme: neo' };
    const { content } = assembleIncludes('main.adoc', {
      readFile: (path) => files[path] ?? null,
      resolveSandboxedPath: (_from, target) => ({ ok: true, path: target }),
      buildPlaceholder: () => '',
    });
    const lines = content.split('\n');

    expect([themeAt(content, 1), themeAt(content, lines.lastIndexOf('[mermaid]') + 1)]).toEqual([undefined, 'neo']);
  });

  it('takes an include that is still there for the text that the renderer makes of it', () => {
    const content = ':mermaid-theme: base\n\ninclude::missing.adoc[]\n:mermaid-theme: neo\n\n[mermaid]\n\n:mermaid-theme: forest\n\n[mermaid]';

    expect([themeAt(content, 6), themeAt(content, 10)]).toEqual(['base', 'forest']);
  });

  it('finds the settings of a block in a list item and in a cell, where the lines around it are read first', () => {
    const inList = '* item\n+\n:mermaid-theme: neo\n+\n[mermaid]';
    const inCell = '|===\na|\n:mermaid-theme: neo\n\n[mermaid]\n|===';

    expect([themeAt(inList, 5), themeAt(inCell, 5)]).toEqual(['neo', 'neo']);
  });

  it('gives a block at the start of a cell what the cell starts with, not what the text above the table has set', () => {
    const content = ':mermaid-theme: base\n\n{set:mermaid-theme:neo}\n\n|===\na|\n[mermaid]\n|===\n\n[mermaid]';

    expect([themeAt(content, 7), themeAt(content, 10)]).toEqual(['base', 'neo']);
  });

  it('gives a block that the renderer leaves out what the document starts with', () => {
    const content = ':mermaid-theme: neo\n\nifdef::missing[]\n[mermaid]\nendif::[]';

    expect(themeAt(content, 4, undefined, new Map([['mermaid-theme', 'dark']]))).toBe('dark');
  });

  it('gives no theme where nothing asks for one', () => {
    expect(themeAt('[mermaid]', 1)).toBeUndefined();
  });

  it('finds the configuration file like the theme, each on its own', () => {
    const content = ':dir: look\n:mermaid-config: {dir}/all.json\n\n[mermaid]\n\n[mermaid]\n\n[mermaid]';
    const blocks = [
      { line: 4, settings: {} },
      { line: 6, settings: { theme: 'neo' } },
      { line: 8, settings: { config: '"{dir}/own.json"' } },
    ];

    expect(mermaidSettings(content, new Map([['mermaid-theme', 'dark']]), blocks)).toEqual([
      { theme: 'dark', config: 'look/all.json' },
      { theme: 'neo', config: 'look/all.json' },
      { theme: 'dark', config: 'look/own.json' },
    ]);
  });

  it('answers for thousands of blocks at once', () => {
    const count = 5000;
    const content = `:t: neo\n${'[mermaid,theme={t}]\n'.repeat(count)}`;
    const blocks = Array.from({ length: count }, (_value, index) => ({ line: index + 2, settings: { theme: '{t}' } }));

    expect(new Set(mermaidSettings(content, new Map(), blocks).map(({ theme }) => theme))).toEqual(new Set(['neo']));
  });
});

describe('renderedLines', () => {
  it('keeps the lines of a document without conditions', () => {
    expect(renderedLines('a\n\nb', new Map())).toEqual(['a', '', 'b']);
  });

  it('leaves out the directives and what they exclude, each in its place', () => {
    const lines: Array<[string, string | undefined]> = [
      [':one: 1', ':one: 1'],
      ['ifdef::one[]', undefined],
      ['in', 'in'],
      ['ifdef::two[]', undefined],
      ['out', undefined],
      ['ifdef::one[out]', undefined],
      ['endif::two[]', undefined],
      ['in again', 'in again'],
      ['endif::[]', undefined],
      ['ifdef::one[[theme=neo]]', '[theme=neo]'],
      ['ifndef::one[text]', undefined],
      ['ifeval::["{one}" == "1"]', undefined],
      ['equal', 'equal'],
      ['endif::[]', undefined],
      ['ifdef::given[]', undefined],
      ['given', 'given'],
      ['endif::[]', undefined],
    ];

    expect(renderedLines(lines.map(([line]) => line).join('\n'), new Map([['given', '']]))).toEqual(lines.map(([, rendered]) => rendered));
  });

  it('leaves out an end without a beginning', () => {
    expect(renderedLines('a\nendif::[]\nb', new Map())).toEqual(['a', undefined, 'b']);
  });
});
