/* @jest-environment jsdom */
import { EditorState } from '@codemirror/state';
import { EditorView, activateHover, hasHoverTooltips } from '@codemirror/view';
import { extensionThemeSettings } from '@asciidocollab/shared/theme';
import { createThemeKeyHover } from '@/lib/codemirror/theme/theme-key-hover';
import { themeSourceField } from '@/lib/codemirror/theme/theme-source-field';
import {
  createThemeValueWidgets,
  themeValueAnchor,
  themeValuePlaces,
  type OpenThemeValue,
  type ThemeValuePlace,
} from '@/lib/codemirror/theme/theme-value-widgets';

// jsdom environment — the buttons are widgets that build DOM nodes.

/** The settings an enabled extension contributes. */
const CONTRIBUTED = extensionThemeSettings(
  [
    {
      manifest: { id: 'demo', displayName: 'demo-extension', description: '', targeting: '', themeKeys: [{ key: 'banner.stripe-color', valueKind: 'colour', description: 'The stripe.' }], sampleContent: '' },
      origin: 'shipped',
      available: true,
    },
  ],
  ['demo'],
);

const stateOf = (text: string): EditorState => EditorState.create({ doc: text, extensions: themeSourceField });
const places = (text: string): ThemeValuePlace[] => themeValuePlaces(stateOf(text), CONTRIBUTED);
/** The text with a `|` where each button is. */
function marked(text: string): string {
  const ends = [0, ...places(text).map(({ at }) => at)];
  return ends.map((from, index) => text.slice(from, ends[index + 1])).join('|');
}

describe('themeValuePlaces', () => {
  it('names a kind of admonition as the PDF stores it, and a role as it is written', () => {
    expect(places('admonition:\n  icon:\n    my-kind:\n      stroke-color: FF0000\nrole:\n  my-role:\n    font-color: FF0000\n').map(({ settingKey }) => settingKey)).toEqual([
      'admonition.icon.my_kind.stroke-color',
      'role.my-role.font-color',
    ]);
  });

  it('names a role whose name is in one word with its setting as the PDF stores it', () => {
    expect(places('role_big-red_font-color: FF0000\nrole:\n  big-red_font-color: 00FF00\n').map(({ settingKey, name }) => [settingKey, name])).toEqual([
      ['role.big_red.font-color', expect.stringContaining('big_red')],
      ['role.big-red.font-color', expect.stringContaining('big-red')],
    ]);
  });

  it('puts a button behind every value that has a control, in the order of the file', () => {
    const text = 'page:\n  layout: portrait\nbase:\n  font-family: Noto Serif\n  font-color: 333333\nlink:\n  font-color: 428BCA';
    expect(marked(text)).toBe('page:\n  layout: portrait|\nbase:\n  font-family: Noto Serif|\n  font-color: 333333|\nlink:\n  font-color: 428BCA|');
    expect(places(text).map(({ name }) => name)).toEqual(['Page, orientation', 'Text, font', 'Text, colour', 'Links, colour']);
  });

  it.each([
    ['base:\n  font-color: "#333333"  # body text', 'base:\n  font-color: "#333333"|  # body text'],
    ['page:\n  margin: [1in,\n    2cm]\n', 'page:\n  margin: [1in,|\n    2cm]\n'],
    ['base: { font-size: 12, font-color: 333333 }', 'base: { font-size: 12|, font-color: 333333| }'],
    ['base:\n  font-size:\n  font-color: 333333', 'base:\n  font-size:|\n  font-color: 333333|'],
    ['base:\n  font-size:   # to do\n', 'base:\n  font-size:|   # to do\n'],
    ['base: {font-size, font-color: 333333}', 'base: {font-size|, font-color: 333333|}'],
    ['page:\n  margin:\n    - 1in\n    - 2cm\n', 'page:\n  margin:|\n    - 1in\n    - 2cm\n'],
    ['header:\n  recto:\n    left:\n      content: |\n        Two\n        lines\n', 'header:\n  recto:\n    left:\n      content: ||\n        Two\n        lines\n'],
  ])('stays on the line of the name and leaves a comment alone in %j', (text, expected) => {
    expect(marked(text)).toBe(expected);
  });

  it.each([
    ['a name that is no setting', 'made-up-color: 333333'],
    ['a heading', 'base:\n'],
    ['the fonts, which are not one value', 'font:\n  catalog:\n    Brand:\n      normal: a.ttf\n'],
  ])('has none for %s', (_label, text) => {
    expect(places(text)).toEqual([]);
  });

  it('has one for the theme that this one is based on', () => {
    expect(marked('extends: default\nbase:\n  font-size: 12')).toBe('extends: default|\nbase:\n  font-size: 12|');
    expect(places('extends: [default, ./house-theme.yml]').map(({ settingKey }) => settingKey)).toEqual(['extends']);
  });

  it('has none for a value that a later line replaces', () => {
    expect(marked('base_font_size: 10\nbase:\n  font-size: 12')).toBe('base_font_size: 10\nbase:\n  font-size: 12|');
  });

  it('gives the setting of a role and one of an extension their names', () => {
    expect(places('role:\n  warning:\n    font-color: FF0000\nbanner:\n  stripe-color: 1A4E8A').map(({ settingKey, colour }) => [settingKey, colour])).toEqual([
      ['role.warning.font-color', '#FF0000'],
      ['banner.stripe-color', '#1A4E8A'],
    ]);
  });

  it('shows a colour or a font only for what it can tell', () => {
    const [colour, calculated, wrong] = places('base:\n  font-color: 333333\nheading:\n  font-color: $base-font-color\nlink:\n  font-color: dark-blue');
    expect([colour.colour, calculated.colour, wrong.colour]).toEqual(['#333333', undefined, undefined]);
    const text = 'base:\n  font-family: Noto Serif\ncode:\n  font-family: $base-font-family';
    const [font, other] = places(text);
    expect(text.slice(font.font?.from, font.font?.to)).toBe('Noto Serif');
    expect(other.font).toBeUndefined();
  });

  it.each([
    ['333333', '#333333'],
    ['428bca', '#428BCA'],
    ["'#428BCA'", '#428BCA'],
    ["'#abc'", '#AABBCC'],
    ['333', '#333333'],
    ['[255, 128, 0]', '#FF8000'],
    ['[0, 0, 0, 100]', '#000000'],
    ['[0, 0, 0, 0]', '#FFFFFF'],
    ['[0, 1, 1, 0]', '#FF0000'],
    ['[0, 0.5, 1.0, 0]', '#FF8000'],
    ['[0%, 1%, 100%, 0%]', '#FFFC00'],
  ])('shows the colour of %s as the PDF has it', (written, colour) => {
    expect(places(`base:\n  font-color: ${written}`)[0].colour).toBe(colour);
  });

  it('shows that something is transparent only where the PDF can leave the colour out', () => {
    expect(places('sidebar:\n  background-color: transparent\nbase:\n  font-color: transparent').map(({ colour }) => colour)).toEqual(['transparent', undefined]);
  });

  it.each(['TRANSPARENT', '33333', '$base-font-color', 'dark-blue', '""', ''])('shows no colour for %j, which the PDF does not take as one', (written) => {
    expect(places(`base:\n  font-color: ${written}`).map(({ colour }) => colour)).toEqual([undefined]);
  });

  it('keeps the buttons where the values are while the text cannot be read', () => {
    const text = 'page:\n  layout: portrait\nbase:\n  font-color: 333333\n';
    const { state } = stateOf(text).update({ changes: { from: text.indexOf('portrait'), to: text.indexOf('portrait') + 8, insert: '[' } });
    expect(themeValuePlaces(state).map(({ settingKey, at }) => [settingKey, state.sliceDoc(at - 1, at)])).toEqual([
      ['page.layout', '['],
      ['base.font-color', '3'],
    ]);
    // A line that goes takes its button with it.
    const without = state.update({ changes: { from: 0, to: state.doc.line(3).from } }).state;
    expect(themeValuePlaces(without).map(({ settingKey }) => settingKey)).toEqual(['base.font-color']);
  });
});

/** Put something else where a text first is. */
function change(state: EditorState, from: string, to: string): EditorState {
  const at = state.doc.toString().indexOf(from);
  return state.update({ changes: { from: at, to: at + from.length, insert: to } }).state;
}

function colours(state: EditorState): unknown[] {
  return themeValuePlaces(state).map(({ colour }) => colour);
}

describe('a value that is changed while its part of the file cannot be read', () => {
  const TEXT = 'base:\n  font-color: 333333\n  font-family: Noto Serif\n  font-size: 12';
  const broken = change(stateOf(TEXT), '12', '[');

  it.each([
    ['FF0000', '#FF0000'],
    ['dark-blue', undefined],
    ['"a: b', undefined],
    ['{ a: 1 }', undefined],
    ['', undefined],
  ])('shows the colour that %j has now', (written, colour) => {
    expect(themeValuePlaces(change(broken, '333333', written)).find(({ settingKey }) => settingKey === 'base.font-color')?.colour).toBe(colour);
  });

  it.each(['*c', '[*r, 0, 0]', '[0, *r, 0]'])('shows no colour for %s, which another part of the file decides', (taking) => {
    const text = `base:\n  font-color: &c 333333\nlink:\n  font-color: [&r 255, 0, 0]\nheading:\n  font-color: ${taking}\ncode: 1`;
    expect(colours(stateOf(text))).toEqual(['#333333', '#FF0000', expect.stringMatching(/^#/)]);
    expect(colours(change(stateOf(text), 'code: 1', 'code: ['))).toEqual(['#333333', '#FF0000', undefined]);
  });

  it('keeps the colour of one that is not changed, and shows a font by its present name', () => {
    const [colour, font] = themeValuePlaces(change(broken, 'Noto Serif', 'M+ 1mn'));
    expect(colour.colour).toBe('#333333');
    expect(font.font?.family).toBe('M+ 1mn');
  });
});

describe('createThemeValueWidgets', () => {
  const THEME = 'base:\n  font-color: 333333  # text\n  font-family: Noto Serif\n  font-size: 12\n';
  const views: EditorView[] = [];

  function mount(open: OpenThemeValue = jest.fn(), anchor = 0, text = THEME): EditorView {
    const view = new EditorView({ state: EditorState.create({ doc: text, selection: { anchor }, extensions: createThemeValueWidgets(() => [], open) }), parent: document.body });
    views.push(view);
    return view;
  }
  function button(view: EditorView, name: string): HTMLButtonElement {
    const found = [...view.dom.querySelectorAll('button')].find((candidate) => candidate.getAttribute('aria-label') === name);
    if (found === undefined) throw new Error(`no button ${name}`);
    return found;
  }
  afterEach(() => {
    for (const view of views.splice(0)) view.destroy();
  });

  it('shows the colour on the button and leaves the text as it is', () => {
    const view = mount();
    const swatch = button(view, 'Change Text, colour').querySelector<HTMLElement>('.cm-theme-colour-swatch');
    expect(swatch?.style.backgroundColor).toBe('rgb(51, 51, 51)');
    expect(view.contentDOM.querySelectorAll('.cm-line')[1].textContent).toBe('  font-color: 333333  # text');
    expect(view.contentDOM.querySelectorAll('.cm-line')[3].textContent).toBe('  font-size: 12');
    expect(button(view, 'Change Text, size').querySelector('.cm-theme-colour-swatch')).toBeNull();
  });

  it('shows the name of a font in that font', () => {
    const name = mount().dom.querySelector<HTMLElement>('.cm-theme-font');
    expect(name?.textContent).toBe('Noto Serif');
    // Quoted for a name of several words, with one to fall back on so that an unavailable font still shows.
    expect(name?.style.fontFamily).toBe('"Noto Serif", serif');
    const other = mount(undefined, 0, "base:\n  font-family: Žluťoučký d'Or 2\n").dom.querySelector<HTMLElement>('.cm-theme-font');
    expect(other?.getAttribute('style')).toBe(`font-family: "Žluťoučký d'Or 2", serif;`);
  });

  it.each([String.raw`A\f;position:fixed;inset:0;background:url(/x.png);x:`, 'A;position:fixed', 'A}', String.raw`A\";position:fixed`, 'url(/x.png)'])('puts nothing of the name %s in a style', (name) => {
    const view = mount(undefined, 0, `base:\n  font-family: "${name}"\n`);
    expect(view.contentDOM.querySelector('[style*="font-family"], [style*="position"], .cm-theme-font')).toBeNull();
    expect(button(view, 'Change Text, font')).toBeDefined();
  });

  it('closes the explanation of the value when its control opens', () => {
    const text = 'heading:\n  font-color: 191970\n';
    const extensions = [createThemeKeyHover(() => []), createThemeValueWidgets(() => [], jest.fn())];
    const view = new EditorView({ state: EditorState.create({ doc: text, extensions }), parent: document.body });
    activateHover(view, text.indexOf('font-color'), 1);
    expect(hasHoverTooltips(view.state)).toBe(true);
    view.contentDOM.querySelector<HTMLButtonElement>('button')?.click();
    expect(hasHoverTooltips(view.state)).toBe(false);
    view.destroy();
  });

  it('opens the control of the value that is pressed, and leaves the cursor where it is', () => {
    const open = jest.fn();
    const view = mount(open, 3);
    const pressed = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button(view, 'Change Text, font').dispatchEvent(pressed);
    button(view, 'Change Text, font').click();
    expect(open.mock.calls).toEqual([['base.font-family']]);
    expect(pressed.defaultPrevented).toBe(true);
    expect(view.state.selection.main.head).toBe(3);
  });

  it.each([
    ['the start of the line', THEME.indexOf('  font-size'), ['base.font-size']],
    ['the end of the line', THEME.length - 1, ['base.font-size']],
    ['a line without a value', 2, []],
  ])('opens the control for Alt+Enter at %s', (_label, anchor, expected) => {
    const open = jest.fn();
    const view = mount(open, anchor);
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true }));
    expect(open.mock.calls.flat()).toEqual(expected);
  });

  it('follows what is typed', () => {
    const view = mount();
    const from = THEME.indexOf('333333');
    view.dispatch({ changes: { from, to: from + 6, insert: '1A4E8A' } });
    expect(button(view, 'Change Text, colour').querySelector<HTMLElement>('.cm-theme-colour-swatch')?.style.backgroundColor).toBe('rgb(26, 78, 138)');
  });

  it('keeps a button through a change elsewhere, so that a press on it is not lost', () => {
    const view = mount();
    const before = button(view, 'Change Text, colour');
    view.dispatch({ changes: { from: THEME.length, insert: 'page:\n  layout: portrait\n' } });
    expect(button(view, 'Change Text, colour')).toBe(before);
  });

  it('gives a panel the button to hang on, and the text to go back to', () => {
    const view = mount();
    const place = new DOMRect(10, 20, 30, 40);
    const target = button(view, 'Change Text, colour');
    jest.spyOn(target, 'getBoundingClientRect').mockReturnValue(place);
    const anchor = themeValueAnchor(view, 'base.font-color');
    expect(anchor.getBoundingClientRect()).toBe(place);
    expect(anchor.contains(target.firstChild)).toBe(true);
    expect(anchor.contains(document.body)).toBe(false);
    anchor.focus();
    expect(view.hasFocus).toBe(true);
  });

  it('gives a panel the place of a value that is scrolled away, or that of the editor', () => {
    const view = mount();
    jest.spyOn(view, 'coordsAtPos').mockReturnValue({ left: 5, right: 5, top: 7, bottom: 19 });
    for (const element of view.dom.querySelectorAll('button')) element.remove();
    expect(themeValueAnchor(view, 'base.font-color').getBoundingClientRect()).toMatchObject({ x: 5, y: 7, height: 12 });
    expect(themeValueAnchor(view, 'base.font-color').contains(document.body)).toBe(false);
    expect(themeValueAnchor(view, 'page.size').getBoundingClientRect()).toEqual(view.dom.getBoundingClientRect());
  });
});
