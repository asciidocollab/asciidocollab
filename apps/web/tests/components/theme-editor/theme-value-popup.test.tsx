import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { ThemeEditor } from '@/components/theme-editor/theme-editor';
import { useThemePreview } from '@/components/theme-editor/use-theme-preview';

jest.mock('@/components/theme-editor/use-theme-preview', () => ({ useThemePreview: jest.fn() }));
jest.mock('@/components/pdf-preview-panel', () => ({ PdfPreviewPanel: () => null }));
jest.mock('@/hooks/use-editor-preferences', () => ({
  useEditorPreferences: () => ({ fontSize: 15, theme: 'default', softWrap: true, minimapEnabled: false, setFontSize: jest.fn(), setTheme: jest.fn(), setSoftWrap: jest.fn(), setMinimapEnabled: jest.fn() }),
}));

const THEME = 'extends: default\npage:\n  size: bananas\nlink:\n  font-color: 1A4E8A # ours\nheading:\n  font-size: 20\n  h1-font-size: $heading-font-size * 2\n';

beforeEach(() => {
  jest.mocked(useThemePreview).mockReturnValue({ isRendering: false, diagnostics: [] });
});

function open(content = THEME, own: { canEdit?: boolean; connectionState?: 'offline'; projectOptions?: Record<string, string> } = {}): EditorView {
  render(<ThemeEditor content={content} canEdit={own.canEdit ?? true} path="/themes/a-theme.yml" connectionState={own.connectionState} projectOptions={own.projectOptions} />);
  const view = EditorView.findFromDOM(screen.getByTestId('theme-editor-source'));
  if (view === null) throw new Error('no editor');
  return view;
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Change ${name}` }));
const popup = () => screen.getByRole('dialog');
const field = () => within(popup()).getByRole('spinbutton');
const text = (view: EditorView) => view.state.doc.toString();

describe('the control of a value in the YAML', () => {
  it('opens with the choices, the name, the description, what is wrong and the documentation', () => {
    open();
    press('Page, size');
    expect(popup()).toHaveAccessibleName('Page › Size');
    expect(within(popup()).getByRole('option', { name: 'A5' })).toBeInTheDocument();
    // The fields for a width and a height would have nothing of it to show.
    expect(within(popup()).queryByRole('spinbutton')).toBeNull();
    expect(within(popup()).getByText(/“bananas” is not accepted here/)).toBeInTheDocument();
    expect(within(popup()).getByRole('link', { name: /documentation/ })).toHaveAttribute('href', 'https://docs.asciidoctor.org/pdf-converter/latest/theme/page/#page');
  });

  it.each([
    ['Page, size', 'option'],
    ['Text, size', 'spinbutton'],
    ['Links, colour', 'slider'],
  ])('has the focus on the choice at once: %s', (name, role) => {
    open(`${THEME}base:\n  font-size: 11\n`);
    press(name);
    expect(within(popup()).getAllByRole(role)).toContain(document.activeElement);
  });

  it('changes only the value, and stays for another choice', () => {
    const view = open();
    press('Page, size');
    fireEvent.click(within(popup()).getByRole('option', { name: 'A5' }));
    expect(text(view)).toBe(THEME.replace('bananas', 'A5'));
    fireEvent.click(within(popup()).getByRole('option', { name: 'Letter' }));
    expect(text(view)).toBe(THEME.replace('bananas', 'LETTER'));
    expect(within(popup()).queryByText(/not accepted/)).toBeNull();
  });

  it('stays open for the list of one of several values', () => {
    const view = open('extends: default\ntable:\n  grid-style: [dashed, solid]\n');
    press('Tables, Whole table, inner line style');
    const columns = within(popup()).getByRole('combobox', { name: /columns$/ });
    act(() => columns.focus());
    fireEvent.keyDown(columns, { key: 'Enter' });
    // What is outside of the popup is drawn below it, and closes it when it gets the focus.
    fireEvent.keyDown(within(popup()).getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.keyDown(within(popup()).getByRole('combobox', { name: /columns$/ }), { key: 'Enter' });
    fireEvent.keyDown(within(popup()).getByRole('option', { name: 'Dotted' }), { key: 'Enter' });
    expect(text(view)).toContain('grid-style: [dashed, dotted]');
    expect(popup()).toBeInTheDocument();
  });

  it('says beforehand what overrides it', () => {
    open(THEME, { projectOptions: { 'pdf-page-size': 'Letter' } });
    press('Page, size');
    expect(within(popup()).getByText(/PDF options set the size to Letter, so its exports use that/)).toBeInTheDocument();
  });

  it('goes back to the default, and to the text', () => {
    const view = open();
    press('Page, size');
    fireEvent.click(within(popup()).getByRole('button', { name: 'Reset to default (A4)' }));
    expect(text(view)).toBe(THEME.replace('page:\n  size: bananas\n', ''));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(view.hasFocus).toBe(true);
  });

  it('says why the default cannot be used', () => {
    const view = open('brand:\n  size: 9\nbase:\n  font-size-small: 8\ncode:\n  font-size: $base-font-size-small * 2\n');
    press('Text, small size');
    fireEvent.click(within(popup()).getByRole('button', { name: /^Reset to default/ }));
    expect(within(popup()).getByRole('alert')).toHaveTextContent('The value is used for a calculation in line 6.');
    expect(text(view)).toContain('font-size-small: 8');
  });

  it.each([
    ['Escape', () => fireEvent.keyDown(popup(), { key: 'Escape' })],
    ['its own button', () => fireEvent.click(within(popup()).getByRole('button', { name: 'Close' }))],
  ])('closes with %s and gives the cursor back', (_label, close) => {
    const view = open();
    act(() => view.dispatch({ selection: { anchor: 9 } }));
    press('Page, size');
    close();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(view.hasFocus).toBe(true);
    expect(view.state.selection.main.head).toBe(9);
  });

  it('closes with a second press on the button, and moves to another value with one press', () => {
    open();
    press('Page, size');
    press('Page, size');
    expect(screen.queryByRole('dialog')).toBeNull();
    press('Page, size');
    press('Links, colour');
    expect(popup()).toHaveAccessibleName('Links › Colour');
  });

  it('closes when the value goes away, such as by a colleague', () => {
    const view = open();
    press('Page, size');
    act(() => view.dispatch({ changes: { from: THEME.indexOf('page:'), to: THEME.indexOf('link:') } }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(view.hasFocus).toBe(true);
  });

  it('shows the last values and changes nothing while the text cannot be read', () => {
    const view = open();
    press('Page, size');
    act(() => view.dispatch({ changes: { from: text(view).length, insert: 'code: [\n' } }));
    expect(within(popup()).getByRole('status')).toHaveTextContent(/must be corrected in the YAML first/);
    const before = text(view);
    fireEvent.click(within(popup()).getByRole('option', { name: 'A5' }));
    expect(text(view)).toBe(before);
  });

  it('opens in a text that cannot be read, with the values of before', () => {
    const view = open();
    act(() => view.dispatch({ changes: { from: text(view).indexOf('1A4E8A'), to: text(view).indexOf('1A4E8A') + 6, insert: '0B7285' } }));
    act(() => view.dispatch({ changes: { from: text(view).length, insert: 'code: [\n' } }));
    press('Links, colour');
    expect(within(popup()).getByRole('textbox')).toHaveValue('0B7285');
    expect(within(popup()).getByRole('status')).toHaveTextContent(/must be corrected in the YAML first/);
  });

  it('opens in a file that could never be read, with what can be read of it', () => {
    open(`${THEME}code: [\n`);
    press('Links, colour');
    expect(within(popup()).getByRole('textbox')).toHaveValue('1A4E8A');
  });

  it('lets a viewer read everything and change nothing', () => {
    const view = open(THEME, { canEdit: false });
    press('Page, size');
    fireEvent.click(within(popup()).getByRole('option', { name: 'A5' }));
    fireEvent.click(within(popup()).getByRole('button', { name: /^Reset to default/ }));
    expect(text(view)).toBe(THEME);
    expect(within(popup()).getByRole('status')).toHaveTextContent('You can read this theme but not change it.');
  });

  it('changes nothing in a text that is not the live one, and says so', () => {
    const view = open(THEME, { connectionState: 'offline' });
    press('Page, size');
    fireEvent.click(within(popup()).getByRole('option', { name: 'A5' }));
    fireEvent.click(within(popup()).getByRole('button', { name: /^Reset to default/ }));
    expect(text(view)).toBe(THEME);
    expect(within(popup()).getByRole('status')).toHaveTextContent(/Not connected/);
  });

  it('keeps what is being typed while the connection is away', () => {
    const editor = (connectionState?: 'offline') => <ThemeEditor content={`${THEME}base:\n  font-size: 11\n`} canEdit path="/themes/a-theme.yml" connectionState={connectionState} />;
    const { rerender } = render(editor());
    press('Text, size');
    fireEvent.change(field(), { target: { value: '31' } });
    rerender(editor('offline'));
    fireEvent.keyDown(field(), { key: 'Enter' });
    // The file's own value, until there is a file to write to again.
    expect(field()).toHaveValue('11');
    rerender(editor());
    expect(field()).toHaveValue('31');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(EditorView.findFromDOM(screen.getByTestId('theme-editor-source'))?.state.doc.toString()).toContain('  font-size: 31\n');
  });

  it('stays at its value when a colleague adds lines above it', () => {
    const view = open();
    let top = 100;
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function place(this: HTMLElement) {
      return new DOMRect(20, this.dataset.setting === 'link.font-color' ? top : 0, 40, 20);
    });
    press('Links, colour');
    expect(popup()).toHaveStyle({ top: '126px' });
    top = 160;
    act(() => view.dispatch({ changes: { from: 0, insert: '# one\n# two\n# three\n' } }));
    expect(popup()).toHaveStyle({ top: '186px' });
    jest.restoreAllMocks();
  });
});
