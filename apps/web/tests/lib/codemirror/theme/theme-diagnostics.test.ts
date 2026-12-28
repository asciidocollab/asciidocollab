/* @jest-environment jsdom */
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { extensionThemeSettings, type SettingFact } from '@asciidocollab/shared/theme';
import { openThemeSource, themeSourceField } from '@/lib/codemirror/theme/theme-source-field';
import {
  themeDiagnostics,
  createThemeDiagnosticsSource,
} from '@/lib/codemirror/theme/theme-diagnostics';

// jsdom environment — the lint source is handed a mounted EditorView to read the document from.


/** One setting as an enabled extension contributes it. */
function contributedSetting(key: string, valueKind: 'colour' | 'measurement' | 'keyword', description: string): SettingFact {
  const manifest = { id: 'demo', displayName: 'demo-extension', description: '', targeting: '', themeKeys: [{ key, valueKind, description }], sampleContent: '' };
  return extensionThemeSettings([{ manifest, origin: 'shipped', available: true }], ['demo'])[0];
}

/** The messages a document produces, for assertions that do not care about ranges. */
function messages(text: string): string[] {
  return themeDiagnostics(text).map((diagnostic) => diagnostic.message);
}

describe('themeDiagnostics — settings without a value', () => {
  it.each(['', ' ~'])('says on the name what an empty size of the text does, written as "%s"', (written) => {
    const text = `base:\n  font-size:${written}\nlink:\n  font-color:${written}\n`;
    const [problem, ...others] = themeDiagnostics(text);
    expect(others).toEqual([]);
    expect(text.slice(problem.from, problem.to)).toBe('font-size');
    expect(problem).toMatchObject({ severity: 'warning', message: expect.stringContaining('the PDF of a document with a table that has AsciiDoc cells cannot be made') });
  });
});

describe('themeDiagnostics — a file that cannot be read at present', () => {
  it('judges what is written now, and nothing in the part that is being typed', () => {
    const text = 'base:\n  font-style: bolt\nlink:\n  font-color: nothing\n';
    const state = EditorState.create({ doc: text, extensions: [themeSourceField] });
    const from = text.indexOf('bolt');
    const broken = state.update({ changes: [{ from, to: from + 4, insert: 'bold' }, { from: text.indexOf('nothing'), insert: '"' }, { from: text.length, insert: 'code: [\n' }] }).state;
    const found = themeDiagnostics(broken.doc.toString(), [], openThemeSource(broken));
    expect(found.map(({ severity }) => severity)).toEqual(['error']);
  });
});

describe('themeDiagnostics — unknown settings', () => {
  it('accepts a document of real settings without complaint', () => {
    expect(
      themeDiagnostics(['page:', '  layout: landscape', 'base:', '  font-color: 333333'].join('\n')),
    ).toEqual([]);
  });

  it('warns about a setting the renderer will not read', () => {
    const diagnostics = themeDiagnostics('page:\n  colour-scheme: dark');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('warning');
    expect(diagnostics[0].message).toMatch(/page\.colour-scheme/);
    expect(diagnostics[0].message).toMatch(/no effect/);
  });

  it('warns rather than errors, because a newer renderer may know the key', () => {
    // The catalogue is derived from one gem version. Refusing to render an unrecognised key would be
    // worse than saying this build does not know it.
    expect(themeDiagnostics('made-up: 1')[0].severity).toBe('warning');
  });

  it('underlines the key, not the whole line', () => {
    const text = 'page:\n  colour-scheme: dark';
    const [diagnostic] = themeDiagnostics(text);
    expect(text.slice(diagnostic.from, diagnostic.to)).toBe('colour-scheme');
  });

  it('accepts a setting written in any of the spellings the renderer flattens together', () => {
    expect(themeDiagnostics('heading:\n  h1:\n    font-size: 24')).toEqual([]);
    expect(themeDiagnostics('heading:\n  h1-font-size: 24')).toEqual([]);
    expect(themeDiagnostics('heading_h1_font_size: 24')).toEqual([]);
  });

  it('does not report a container line as an unknown setting', () => {
    // `heading:` assigns nothing; flagging it would put a warning on every nested theme.
    expect(themeDiagnostics('heading:\n  font-color: 333333')).toEqual([]);
  });
});

describe('themeDiagnostics — themes from the Asciidoctor-PDF documentation', () => {
  // Every key here is legitimate and none is set by the two theme files the catalogue is derived
  // from. Reporting them warned an author that a documented, working theme was broken — which
  // teaches them to ignore the validation altogether.
  const DOCUMENTED_THEME = [
    'extends: base',
    'page:',
    '  layout: portrait',
    '  margin: [0.75in, 1in, 0.75in, 1in]',
    '  size: Letter',
    'base:',
    '  font-color: #333333',
    '  font-family: Times-Roman',
    '  font-size: 12',
    '  line-height-length: 17',
    '  line-height: $base-line-height-length / $base-font-size',
    'role:',
    '  removed:',
    '    font-style: italic',
    '    text-decoration: line-through',
    '    text-decoration-color: #FF0000',
    'heading:',
    '  font-color: #262626',
    '  font-size: 17',
    '  font-style: bold',
    '  line-height: 1.2',
    '  margin-bottom: 10',
  ].join('\n');

  it('accepts a documented theme without a single complaint', () => {
    expect(themeDiagnostics(DOCUMENTED_THEME)).toEqual([]);
  });

  it('accepts `extends`, which no shipped theme file sets', () => {
    expect(themeDiagnostics('extends: default')).toEqual([]);
  });

  it('accepts settings on a role the author invented', () => {
    // `role` is an open namespace: `removed` is a custom role applied with `[.removed]#…#`, and the
    // catalogue can only ever hold the few roles the default theme happens to define.
    expect(themeDiagnostics('role:\n  whatever-i-like:\n    font-color: FF0000')).toEqual([]);
  });

  it('accepts a valid composition the example themes never used', () => {
    expect(themeDiagnostics('heading:\n  font-size: 17')).toEqual([]);
    expect(themeDiagnostics('quote:\n  text-decoration-color: FF0000')).toEqual([]);
  });

  it('still catches a genuine typo', () => {
    // The vocabulary test is weaker than catalogue membership, but not vacuous: a leaf ending in a
    // word no theme property ends in is still reported.
    expect(messages('page:\n  colour-scheme: dark')).toHaveLength(1);
    expect(messages('base:\n  font-familly: Times')).toHaveLength(1);
  });
});

describe('themeDiagnostics — keyword values', () => {
  it('warns about a word the PDF ignores, lists the alternatives and says what is used instead', () => {
    const diagnostics = themeDiagnostics('page:\n  layout: sideways');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('warning');
    expect(diagnostics[0].message).toBe('“sideways” is not accepted here. Use one of portrait or landscape. The PDF uses portrait instead.');
  });

  it('underlines only the offending value', () => {
    const text = 'page:\n  layout: sideways';
    const [diagnostic] = themeDiagnostics(text);
    expect(text.slice(diagnostic.from, diagnostic.to)).toBe('sideways');
  });

  it('accepts a permitted word, quoted or bare', () => {
    expect(themeDiagnostics('page:\n  layout: landscape')).toEqual([]);
    expect(themeDiagnostics("page:\n  layout: 'landscape'")).toEqual([]);
  });
});

describe('themeDiagnostics — colour values', () => {
  it('accepts every colour form the renderer takes', () => {
    const text = [
      'base:',
      '  font-color: 333333',
      'link:',
      '  font-color: #428BCA',
      'page:',
      '  background-color: transparent',
    ].join('\n');
    expect(themeDiagnostics(text)).toEqual([]);
  });

  it('rejects a value that is not a colour', () => {
    const diagnostics = themeDiagnostics('base:\n  font-color: dark-blue');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('error');
    expect(diagnostics[0].message).toBe('“dark-blue” is not accepted here. Use a colour, such as 1A4E8A. With this value, the PDF cannot be made.');
  });

  it('accepts the short form without a #, which the renderer expands', () => {
    // `HexColorEntryRx` makes the `#` optional on the SHORT form too, and `to_color` expands the
    // shorthand — so `f00` renders red. Requiring the `#` there reported a working theme as broken.
    expect(themeDiagnostics('base:\n  font-color: f00')).toEqual([]);
    expect(themeDiagnostics('base:\n  font-color: #f00')).toEqual([]);
  });

  it('rejects a hex value of the wrong length', () => {
    // Three and six are the meaningful widths; five is a typo whichever way it is read.
    expect(messages('base:\n  font-color: 33333')).toHaveLength(1);
  });
});

describe('themeDiagnostics — every other kind of value', () => {
  it.each([
    ['page:\n  size: bananas', 'bananas', 'warning'],
    ['page:\n  margin: [1in, wide]', '[1in, wide]', 'warning'],
    ['base:\n  font-size: big', 'big', 'error'],
    ['base:\n  line-height: tall', 'tall', 'error'],
    ['base:\n  font-color: #ff000080', '#ff000080', 'warning'],
  ])('reports the value in %j', (text, value, severity) => {
    const [diagnostic, ...others] = themeDiagnostics(text);
    expect(others).toEqual([]);
    expect([text.slice(diagnostic.from, diagnostic.to), diagnostic.severity]).toEqual([value, severity]);
  });

  it.each([
    'page:\n  size: [210mm, 297mm]',
    'page:\n  margin: [1in, 2cm]',
    'link:\n  font-size: 1.1em',
    'title-page: false',
    'page:\n  margin: [1in,\n    2cm]',
    'page:\n  margin: &all 12\nsidebar:\n  padding: *all',
  ])('accepts %j', (text) => {
    expect(themeDiagnostics(text)).toEqual([]);
  });
});

describe('themeDiagnostics — names that do nothing', () => {
  it('names the setting that works', () => {
    expect(messages('page:\n  margin-left: 12')).toEqual(['page.margin-left has no effect. Use page.margin instead.']);
    expect(messages('Page:\n  layout: portrait')).toEqual(['Page.layout has no effect. Use page.layout instead.']);
  });

  it('leaves alone a name of the author that the theme calculates with', () => {
    expect(themeDiagnostics('brand:\n  blue: 1A4E8A\nheading:\n  font-color: $brand-blue')).toEqual([]);
    expect(messages('brand:\n  blue: 1A4E8A')).toHaveLength(1);
  });

  it('reports a role or an admonition the PDF cannot use, once', () => {
    expect(messages('role:\n  my_role:\n    font-color: FF0000\n    font-size: 12')).toEqual([
      'The PDF ignores the role “my_role”. The PDF cannot use an underscore in this name. Use a hyphen.',
    ]);
    expect(messages('admonition:\n  icon:\n    my-type:\n      size: 12')).toEqual([
      'The PDF ignores the admonition “my-type”. The PDF cannot use a hyphen in this name. Use an underscore.',
    ]);
    expect(themeDiagnostics('role:\n  my-role:\n    font-color: FF0000')).toEqual([]);
  });

  it('reports a role whose hyphen the PDF changes, because its name is in one word with the setting', () => {
    expect(messages('role_big-red_font-color: FF0000\nrole_big-red_font-size: 12')).toEqual([
      'The PDF reads this as the role “big_red” and ignores it. Write “big-red” on a line of its own under “role”.',
    ]);
    expect(messages('role_line-through_text-decoration: none')).toHaveLength(1);
    expect(messages('role:\n  big-red_font-color: FF0000')).toEqual([]);
    expect(messages('role_red_font-color: FF0000')).toEqual([]);
  });
});

describe('themeDiagnostics — values it deliberately does not judge', () => {
  it('leaves a $variable reference alone', () => {
    // The renderer resolves these; this module does not evaluate them, so judging them would reject
    // valid themes.
    expect(themeDiagnostics('heading:\n  font-color: $base-font-color')).toEqual([]);
  });

  it('leaves a computed expression alone', () => {
    expect(themeDiagnostics('base:\n  font-size-large: round($base-font-size * 1.25)')).toEqual([]);
  });

  it('says nothing about a value whose setting has no closed form', () => {
    expect(themeDiagnostics('base:\n  font-family: Whatever Sans')).toEqual([]);
  });
});

describe('themeDiagnostics — structure', () => {
  it('reports a tab in the indentation plainly', () => {
    // Reported on its own because the alternative is a cascade of "unknown setting" warnings for
    // every key below it, none of which names the actual problem.
    const diagnostics = themeDiagnostics('page:\n\tlayout: landscape');
    expect(diagnostics[0].message).toMatch(/spaces, not tabs/);
    expect(diagnostics[0].severity).toBe('error');
  });

  it('says why the file cannot be read, and goes on with the rest', () => {
    const text = 'page:\n  layout: "portrait\nbase:\n  font-color: nope\n';
    expect(messages(text).toSorted()).toEqual(['A bracket, brace or quotation mark in the theme document is never closed.', expect.stringContaining('“nope” is not accepted here')]);
    expect(themeDiagnostics(text).map(({ severity }) => severity)).toEqual(['error', 'error']);
  });

  it('names one mistake once', () => {
    expect(themeDiagnostics('page:\n\tlayout: landscape')).toHaveLength(1);
  });

  it('judges what goes on below its line, or is written between braces', () => {
    expect(messages('page:\n  margin:\n    - 1in\n    - wide\n')).toEqual([expect.stringContaining('is not accepted here')]);
    expect(messages('page: { layout: sideways }')).toEqual([expect.stringContaining('“sideways”')]);
  });

  it('has nothing against a block that is used again', () => {
    expect(themeDiagnostics('example: &frame\n  border-width: 1\nsidebar: *frame\n')).toEqual([]);
  });

  it('reports diagnostics in document order', () => {
    const text = ['base:', '  font-color: nope', 'page:', '  layout: sideways'].join('\n');
    const diagnostics = themeDiagnostics(text);
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0].from).toBeLessThan(diagnostics[1].from);
  });

  it('says nothing about an empty document', () => {
    expect(themeDiagnostics('')).toEqual([]);
    expect(themeDiagnostics('# only a comment\n')).toEqual([]);
  });
});

/** Mounts a theme document and returns what the lint source reports for it. */
function lint(text: string, settings: readonly SettingFact[]) {
  const view = new EditorView({
    state: EditorState.create({ doc: text }),
    parent: document.body,
  });
  try {
    return createThemeDiagnosticsSource(() => settings)(view);
  } finally {
    view.destroy();
  }
}

describe('createThemeDiagnosticsSource', () => {
  /** A theme key no bundled catalogue knows, standing in for one an enabled extension contributes. */
  const CONTRIBUTED = contributedSetting('page.colour-scheme', 'keyword', 'Contributed by a hypothetical extension.');

  it('reports the open document’s diagnostics', () => {
    expect(lint('page:\n  colour-scheme: dark', [])[0].message).toMatch(/page\.colour-scheme/);
  });

  it('re-reads the offerable settings on every pass, so enabling an extension quietens its keys', () => {
    // The getter is called per pass rather than captured at mount: an author enabling an extension
    // mid-session must see its warnings disappear without the editor being torn down and rebuilt.
    expect(lint('page:\n  colour-scheme: dark', [CONTRIBUTED])).toEqual([]);
  });
});

describe('themeDiagnostics — a line that another one replaces', () => {
  it.each([
    ['the same setting in another spelling', 'base:\n  font-size: 10\nbase_font_size: 12', ['font-size'], 3],
    ['a block that comes again', 'base:\n  font-size: 10\n  align: left\nbase:\n  font-size: 12', ['font-size', 'align'], 4],
  ])('says which line counts: %s', (_label, text, names, line) => {
    const found = themeDiagnostics(text);
    expect(found.map(({ from, to }) => text.slice(from, to))).toEqual(names);
    for (const { message, severity } of found) expect([message, severity]).toEqual([`This has no effect, because line ${line} replaces it.`, 'warning']);
  });

  it('is left alone while the file cannot be read, as the lines may be others then', () => {
    const [mistake, ...others] = themeDiagnostics('page:\n  size: A4\n  size: A5\ncode: [\n');
    expect(mistake.severity).toBe('error');
    expect(others).toEqual([]);
  });

  it('is not judged for its value as well', () => {
    expect(messages('page:\n  size: bananas\npage_size: A5')).toEqual(['This has no effect, because line 3 replaces it.']);
  });
});
