import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { Awareness } from 'y-protocols/awareness';
import { Doc } from 'yjs';
import { COLLAB_YTEXT_KEY } from '@/components/editor/editor-collab-extensions';
import { ThemeEditor } from '@/components/theme-editor/theme-editor';
import { useThemePreview } from '@/components/theme-editor/use-theme-preview';
import { openOptions } from '../../helpers/select';

// They draw many settings at once, which takes several seconds on the shared computers of CI.
jest.setTimeout(60_000);

// The real one reaches the PDF worker, which cannot be loaded here.
jest.mock('@/components/theme-editor/use-theme-preview', () => ({ useThemePreview: jest.fn() }));
jest.mock('@/components/pdf-preview-panel', () => ({ PdfPreviewPanel: () => null }));

const mockPreview = jest.mocked(useThemePreview);
const THEME = 'extends: default\n# ours\nbase:\n  font-size: 12\nheading:\n  h2-font-color: FF0000\n';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  globalThis.fetch = jest.fn(() => new Promise<Response>(() => {}));
  mockPreview.mockReturnValue({ isRendering: false, diagnostics: [] });
});

function open(properties: Partial<React.ComponentProps<typeof ThemeEditor>> = {}) {
  render(<ThemeEditor content={THEME} canEdit path="/themes/my-theme.yml" {...properties} />);
}
const show = (view: 'Design' | 'YAML') => fireEvent.click(screen.getByRole('tab', { name: view }));
const yaml = () => screen.getByTestId('theme-editor-source');
function editor(): EditorView {
  const content = yaml().querySelector<HTMLElement>('.cm-content');
  const view = content === null ? null : EditorView.findFromDOM(content);
  if (view === null) throw new Error('no editor');
  return view;
}
const file = () => editor().state.doc.toString();
const lineOfCursor = () => editor().state.doc.lineAt(editor().state.selection.main.head).text;
const size = () => screen.getByRole('spinbutton', { name: 'Text, size' });
function setSize(text: string) {
  fireEvent.change(size(), { target: { value: text } });
  fireEvent.keyDown(size(), { key: 'Enter' });
}

const levelColour = () => screen.queryByRole('textbox', { name: 'Headings, Level 2, colour, code' });
const button = (name: string) => screen.getByRole('button', { name });
const failed = (pdf?: Uint8Array) => mockPreview.mockReturnValue({ isRendering: false, diagnostics: [], error: new Error('undefined method') as never, ...(pdf === undefined ? {} : { pdf: pdf as never }) });

describe('the two views of a theme', () => {
  it('opens in Design and comes back in the view chosen last', () => {
    open();
    expect(screen.getByRole('tab', { name: 'Design' })).toHaveAttribute('aria-selected', 'true');
    expect(size()).toHaveValue('12');
    show('YAML');
    expect(screen.queryByRole('spinbutton', { name: 'Text, size' })).not.toBeInTheDocument();
    expect(yaml()).not.toHaveClass('hidden');
    expect(JSON.parse(localStorage.getItem('asciidocollab:editor-preferences') ?? '{}')).toMatchObject({ themeEditorView: 'yaml' });
  });

  it('changes nothing in the file when the view is switched, and keeps the same editor', () => {
    const onChange = jest.fn();
    open({ onChange });
    const before = editor();
    show('YAML');
    show('Design');
    expect(editor()).toBe(before);
    expect(file()).toBe(THEME);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('undoes and redoes a change of a control, in either view', () => {
    open();
    expect(button('Undo')).toHaveAttribute('aria-disabled', 'true');
    setSize('14');
    expect(file()).toContain('font-size: 14');
    show('YAML');
    fireEvent.click(button('Undo'));
    expect(file()).toBe(THEME);
    show('Design');
    expect(size()).toHaveValue('12');
    fireEvent.click(button('Redo'));
    expect(size()).toHaveValue('14');
    expect(button('Redo')).toHaveAttribute('aria-disabled', 'true');
  });

  it('keeps what was opened in Design while the YAML is looked at', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    show('YAML');
    show('Design');
    expect(screen.getByRole('button', { name: 'All settings' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('goes from a setting to its line in the YAML', () => {
    open();
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for Headings, Level 2, colour' }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show in YAML' }));
    expect(yaml()).not.toHaveClass('hidden');
    const { from, to } = editor().state.selection.main;
    expect(file().slice(from, to)).toBe('  h2-font-color: FF0000');
  });

  it.each([
    ['a setting', 'heading:\n  h2-font-color: FF0000\n'],
    ['a wrong value', 'heading:\n  h2-font-color: bananas\n'],
  ])('shows no explanation of %s over its control, also when the member presses the button at once', (_which, own) => {
    jest.useFakeTimers();
    try {
      open({ content: `extends: default\n${own}` });
      show('YAML');
      act(() => jest.advanceTimersByTime(2000));
      const explanation = () => document.querySelector('.cm-tooltip-hover');
      const pointAt = (name: string) => {
        fireEvent.mouseMove(button(name));
        return button(name);
      };

      pointAt('Change Headings, Level 2, colour');
      act(() => jest.advanceTimersByTime(1000));
      expect(explanation()).toBeVisible();
      fireEvent.click(button('Change Headings, Level 2, colour'));
      expect(explanation()).not.toBeInTheDocument();
      fireEvent.click(button('Change Headings, Level 2, colour'));

      fireEvent.click(pointAt('Change Headings, Level 2, colour'));
      act(() => jest.advanceTimersByTime(1000));
      expect(screen.getByTestId('theme-value-popup')).toBeInTheDocument();
      expect(explanation()).not.toBeVisible();

      fireEvent.click(button('Change Headings, Level 2, colour'));
      expect(screen.queryByTestId('theme-value-popup')).not.toBeInTheDocument();
      expect(explanation()).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  describe('a line that is asked for from elsewhere, such as a search result', () => {
    it('is shown in the YAML when the theme opens', () => {
      open({ initialLine: 6 });
      expect(yaml()).not.toHaveClass('hidden');
      expect(lineOfCursor()).toBe('  h2-font-color: FF0000');
    });

    it('is shown in the theme that is open, again and again', () => {
      const { rerender } = render(<ThemeEditor content={THEME} canEdit path="/my-theme.yml" />);
      const ask = (line: number, nonce: number) => rerender(<ThemeEditor content={THEME} canEdit path="/my-theme.yml" initialLine={line} revealRequest={{ line, nonce }} />);
      ask(4, 1);
      expect(yaml()).not.toHaveClass('hidden');
      expect(lineOfCursor()).toBe('  font-size: 12');
      show('Design');
      ask(4, 2);
      expect(yaml()).not.toHaveClass('hidden');
      ask(6, 3);
      expect(lineOfCursor()).toBe('  h2-font-color: FF0000');
    });

    it('is shown once the text is there', () => {
      const { rerender } = render(<ThemeEditor content="" canEdit path="/my-theme.yml" connectionState="connecting" initialLine={4} />);
      const doc = new Doc();
      doc.getText(COLLAB_YTEXT_KEY).insert(0, THEME);
      const collab = { doc, awareness: new Awareness(doc), yjsStateId: 'state' };
      rerender(<ThemeEditor content="" canEdit path="/my-theme.yml" connectionState="synced" initialLine={4} collab={collab} />);
      expect(lineOfCursor()).toBe('  font-size: 12');
    });

    it.each([[0, 'extends: default'], [1000, '']])('is the nearest line there is (%s)', (line, shown) => {
      open({ initialLine: line });
      expect(lineOfCursor()).toBe(shown);
    });

    it('leaves the view that was chosen when nothing is asked for', () => {
      open();
      expect(yaml()).toHaveClass('hidden');
    });
  });

  it('goes from a value in the YAML to its place in Design', () => {
    Element.prototype.scrollIntoView = jest.fn();
    open();
    show('YAML');
    fireEvent.click(button('Change Headings, Level 2, colour'));
    fireEvent.click(button('Show in Design'));
    expect(screen.queryByTestId('theme-value-popup')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Design' })).toHaveAttribute('aria-selected', 'true');
    expect(document.querySelector('[data-setting="heading.h2-font-color"]')).toHaveClass('animate-row-flash');
    expect(screen.getByRole('textbox', { name: 'Headings, Level 2, colour, code' })).toHaveFocus();
  });

  it.each([
    ['of a role', 'role.big.font-size', 'role:\n  other:\n    font-size: 9\n  big:\n    font-size: 20\n'],
    ['of a side of the page', 'footer.recto.left.content', 'footer:\n  recto:\n    left:\n      content: Ours\n'],
    ['that is seldom used', 'heading.text-decoration', 'heading:\n  text-decoration: underline\n'],
    ['equal to that of the parent', 'page.size', 'page:\n  size: A4\n'],
    ['of a picture behind the page', 'page.background-image', "page:\n  background-image: 'image:paper.png[]'\n"],
  ])('finds the place in Design of a value %s, and puts the focus in it', (_which, key, own) => {
    Element.prototype.scrollIntoView = jest.fn();
    open({ content: `extends: default\n${own}` });
    show('YAML');
    const [last] = screen.getAllByRole('button', { name: /^Change / }).slice(-1);
    fireEvent.click(last);
    fireEvent.click(button('Show in Design'));
    const row = document.querySelector(`[data-setting="${key}"]`);
    expect(row).toHaveClass('animate-row-flash');
    expect(row?.contains(document.activeElement)).toBe(true);
  });

  it('opens a closed group for it', () => {
    Element.prototype.scrollIntoView = jest.fn();
    open();
    fireEvent.click(button('Headings'));
    expect(levelColour()).not.toBeInTheDocument();
    show('YAML');
    fireEvent.click(button('Change Headings, Level 2, colour'));
    fireEvent.click(button('Show in Design'));
    expect(levelColour()).toHaveFocus();
  });

  it('works out what comes from the other themes of the project', () => {
    const files = { 'themes/house-theme.yml': 'extends: default\nbase:\n  font-size: 17\n' };
    open({ content: 'extends: ./house-theme.yml\n', themeFiles: { getAuxiliaryFiles: () => files, auxiliaryVersion: 1, projectPaths: Object.keys(files), whenAuxiliaryFilesLoaded: jest.fn(), loadAuxiliaryFile: jest.fn(), readAuxiliaryFile: async () => undefined, loadThemeParents: jest.fn() } });
    expect(size()).toHaveValue('17');
  });

  it('waits with a change until the connection is back', async () => {
    const collab = { doc: new Doc(), awareness: new Awareness(new Doc()), yjsStateId: 'state' };
    collab.doc.getText(COLLAB_YTEXT_KEY).insert(0, THEME);
    const properties = { canEdit: true, path: '/themes/my-theme.yml', content: THEME } as const;
    const { rerender } = render(<ThemeEditor {...properties} collab={collab} connectionState="synced" />);
    fireEvent.change(size(), { target: { value: '14' } });
    rerender(<ThemeEditor {...properties} collab={null} connectionState="offline" />);
    expect(size()).toHaveAttribute('readonly');
    expect(size()).toHaveValue('12');
    expect(screen.getByText(/^Not connected/)).toBeInTheDocument();
    fireEvent.blur(size());
    expect(collab.doc.getText(COLLAB_YTEXT_KEY).toString()).toBe(THEME);
    rerender(<ThemeEditor {...properties} collab={collab} connectionState="synced" />);
    await waitFor(() => expect(collab.doc.getText(COLLAB_YTEXT_KEY).toString()).toBe(THEME.replace('12', '14')));
  });

  it('changes nothing more once the member may not', () => {
    const { rerender } = render(<ThemeEditor content={THEME} canEdit path="/themes/my-theme.yml" />);
    fireEvent.change(size(), { target: { value: '14' } });
    rerender(<ThemeEditor content={THEME} canEdit={false} path="/themes/my-theme.yml" />);
    fireEvent.blur(size());
    expect(size()).toHaveValue('12');
    expect(file()).toBe(THEME);
    expect(screen.getByText('You can read this theme but not change it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('lets a member who may not change the theme look at both, without undo', () => {
    open({ canEdit: false });
    expect(size()).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    show('YAML');
    expect(editor().state.readOnly).toBe(true);
  });

  it('explains a file that cannot be read once, and leads to the line', async () => {
    mockPreview.mockReturnValue({ isRendering: false, diagnostics: [], parseProblem: { message: 'Broken', line: 3 } });
    open({ content: 'extends: default\nbase:\n  font-size: [12\n' });
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot be read/);
    expect(screen.queryByText(/Line 3: Broken/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show in YAML' }));
    await waitFor(() => expect(screen.getByText(/Line 3: Broken/)).toBeInTheDocument());
  });
});

describe('a value with which no PDF can be made', () => {
  it('is named beside the sample, with the way to it', () => {
    failed(new Uint8Array([1]));
    open({ content: 'extends: default\npage:\n  size: A5\nheading:\n  h3-font-color: bananas\n' });
    show('YAML');
    const message = screen.getByRole('alert');
    expect(message).toHaveTextContent('Headings › Level 3 › Colour: “bananas” is not accepted here.');
    expect(message).toHaveTextContent('This is the last sample that worked.');
    jest.useFakeTimers();
    try {
      const scrolled = jest.fn();
      Element.prototype.scrollIntoView = scrolled;
      fireEvent.click(within(message).getByRole('button', { name: 'Go to this setting' }));
      expect(screen.getByRole('tab', { name: 'Design' })).toHaveAttribute('aria-selected', 'true');
      const row = document.querySelector('[data-setting="heading.h3-font-color"]');
      expect(row).toHaveClass('animate-row-flash');
      expect(scrolled).toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(2000));
      expect(row).not.toHaveClass('animate-row-flash');
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not speak of an earlier sample when there is none', () => {
    failed();
    open({ content: 'extends: default\nheading:\n  h3-font-color: bananas\n' });
    const message = screen.getByRole('alert');
    expect(message).toHaveTextContent('“bananas” is not accepted here.');
    expect(message).not.toHaveTextContent('last sample');
  });

  it('is not made up when the theme has none', () => {
    failed();
    open();
    expect(screen.getByRole('alert')).toHaveTextContent('The sample could not be rendered with this theme: undefined method');
    expect(screen.queryByRole('button', { name: 'Go to this setting' })).not.toBeInTheDocument();
  });
});

describe('the theme that this one is based on, from the YAML', () => {
  it('waits while the file cannot be read, and gives the focus back to Design when it was opened there', async () => {
    open({ content: 'base:\n  font-size: 12\n' });
    fireEvent.click(button('Base it on the default theme'));
    act(() => editor().dispatch({ changes: { from: 0, insert: 'code: [\n' } }));
    expect(button('Base it on this')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(editor().hasFocus).toBe(false);
  });

  it('opens the same dialog as in Design, and puts the caret back in the text', async () => {
    open();
    show('YAML');
    fireEvent.click(yaml().querySelector('[data-setting="extends"]') ?? yaml());
    const dialog = await screen.findByRole('dialog', { name: 'Base this theme on another one' });
    expect(within(dialog).getByRole('button', { name: 'Base it on this' })).toHaveAttribute('aria-disabled', 'true');
    const base = openOptions(within(dialog).getByRole('combobox', { name: 'Based on' })).find(({ textContent }) => textContent?.startsWith('Base theme'));
    fireEvent.keyDown(base ?? dialog, { key: 'Enter' });
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Base this theme on another one' })).getByRole('button', { name: 'Base it on this' }));
    expect(file()).toMatch(/^extends: base\n# ours/);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toHaveClass('cm-content'));
  });
});
