import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ProjectFontChoices } from '@/hooks/use-project-fonts';
import type { ProjectFont } from '@/lib/theme-editing/project-fonts';
import type { ThemeChangeResult } from '@/lib/theme-editing/apply-theme-edit';
import { EditableTheme } from '../../../helpers/editable-theme';
import { openOptions, pickOption } from '../../../helpers/select';

const BRAND: ProjectFont = {
  name: 'Brand',
  paths: { normal: 'fonts/n.ttf', bold: 'fonts/b.ttf', italic: 'fonts/n.ttf', boldItalic: 'fonts/b.ttf' },
  replaced: [{ style: 'italic', by: 'normal' }, { style: 'boldItalic', by: 'bold' }],
};
const DECLARED = 'extends: default\nfont:\n  catalog:\n    merge: true\n    Brand:\n      normal: fonts/n.ttf\n      bold: fonts/b.ttf\n      italic: fonts/n.ttf\n      bold_italic: fonts/b.ttf\nbase:\n  font-family: Brand\n';
const NOTE = 'No file for italic or bold italic. Text in italic is shown in normal. Text in bold italic is shown in bold.';

const load = jest.fn();
const choices = (own: Partial<ProjectFontChoices> = {}): ProjectFontChoices => ({ isLoading: false, fonts: [BRAND], unusable: [], unread: [], isListMissing: false, files: new Set(['fonts/n.ttf', 'fonts/b.ttf']), load, ...own });

function open(start: string, projectFonts?: ProjectFontChoices, inline = false) {
  render(<EditableTheme settingKey="base.font-family" start={start} projectFonts={projectFonts} inline={inline} />);
}

const box = () => screen.getByRole('combobox', { name: 'Text, font' });
const builtIn = () => within(screen.getByRole('group', { name: 'Built-in fonts' })).getAllByRole('option').map((option) => option.textContent?.replace(/For Western.*/, ''));
const file = () => screen.getByTestId('file').textContent;

beforeEach(() => load.mockClear());

describe('choosing a font', () => {
  it('looks into the files of the project only when somebody comes to choose', () => {
    open('extends: default\n', choices());
    expect(load).not.toHaveBeenCalled();
    fireEvent.focus(box());
    expect(load).toHaveBeenCalled();
  });

  it('offers the fonts of the project apart from those of the theme, with the styles they lack', () => {
    open('extends: default\n', choices());
    openOptions(box());
    expect(within(screen.getByRole('group', { name: 'Fonts of this theme' })).getByRole('option', { name: 'Noto Serif' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Fonts in this project' })).getByRole('option', { name: 'Brand' })).toHaveAccessibleDescription(NOTE);
  });

  it('declares a font of the project and uses it, and goes on saying what stands in for what', () => {
    open('extends: default\n', choices());
    pickOption(box(), 'Brand');

    expect(file()).toBe(DECLARED);
    expect(box()).toHaveTextContent('Brand');
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    openOptions(box());
    // It is one of the theme now, and is not offered a second time.
    expect(screen.getAllByRole('option', { name: 'Brand' })).toHaveLength(1);
    expect(screen.queryByRole('group', { name: 'Fonts in this project' })).toBeNull();
  });

  it('asks before a font of the project replaces one that a colleague chose at the same moment', () => {
    const start = 'extends: default\nbase:\n  font-family: Noto Serif\n';
    const onEdit = jest.fn((): ThemeChangeResult => ({ done: true }));
    onEdit.mockReturnValueOnce({ refused: { reason: 'changed', text: 'Courier' } });
    render(<EditableTheme settingKey="base.font-family" start={start} projectFonts={choices()} onEdit={onEdit} />);
    pickOption(box(), 'Brand');
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'use-project-font', seen: { text: 'Noto Serif' } }), undefined);
    fireEvent.change(screen.getByRole('textbox', { name: 'Somebody else' }), { target: { value: start.replace('Noto Serif', 'Courier') } });
    expect(screen.getByRole('alert')).toHaveTextContent('This changed to Courier while you entered Brand.');

    fireEvent.click(screen.getByRole('button', { name: 'Use Brand' }));
    expect(onEdit).toHaveBeenLastCalledWith({ kind: 'use-project-font', key: 'base.font-family', font: BRAND, seen: undefined }, undefined);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says nothing of styles for a font that has them all, nor of a project it does not know', () => {
    const whole: ProjectFont = { ...BRAND, name: 'Whole', replaced: [] };
    const { unmount } = render(<EditableTheme settingKey="base.font-family" start={'extends: default\n'} projectFonts={choices({ fonts: [whole] })} />);
    openOptions(box());
    expect(screen.getByRole('option', { name: 'Whole' })).not.toHaveAccessibleDescription();
    unmount();
    open('extends: default\n');
    openOptions(box());
    expect(screen.queryByRole('group', { name: 'Fonts in this project' })).toBeNull();
  });

  it('offers the built-in fonts for text, and says which letters the standard ones have', () => {
    open('extends: default\n', choices());
    openOptions(box());
    expect(builtIn()).toEqual(['Noto Sans', 'Helvetica', 'Times-Roman', 'Courier']);
    expect(screen.getByRole('option', { name: 'Helvetica' })).toHaveAccessibleDescription('For Western European text. The PDF shows other letters as “¬”.');
  });

  it('declares Noto Sans as it is picked, and keeps the fonts there are', () => {
    open('extends: default\n');
    pickOption(box(), 'Noto Sans');
    expect(file()).toBe(
      'extends: default\nfont:\n  catalog:\n    merge: true\n    Noto Sans:\n      normal: GEM_FONTS_DIR/notosans-regular-subset.ttf\n      bold: GEM_FONTS_DIR/notosans-bold-subset.ttf\n      italic: GEM_FONTS_DIR/notosans-italic-subset.ttf\n      bold_italic: GEM_FONTS_DIR/notosans-bold_italic-subset.ttf\nbase:\n  font-family: Noto Sans\n',
    );
    expect(box()).toHaveTextContent(/^Noto Sans$/);
    openOptions(box());
    expect(screen.getByRole('option', { name: 'Noto Serif' })).toBeInTheDocument();
    expect(screen.getAllByRole('option', { name: 'Noto Sans' })).toHaveLength(1);
    expect(builtIn()).toEqual(['Helvetica', 'Times-Roman', 'Courier']);
  });

  it('has Noto Sans among the fonts of a theme whose parent declares it', () => {
    open('extends: default-sans\n');
    openOptions(box());
    expect(within(screen.getByRole('group', { name: 'Fonts of this theme' })).getByRole('option', { name: 'Noto Sans' })).toBeInTheDocument();
    expect(builtIn()).not.toContain('Noto Sans');
  });

  it('only names a standard font, and shows it as chosen', () => {
    open('extends: default\n', choices());
    pickOption(box(), 'Times-Roman');
    expect(file()).toBe('extends: default\nbase:\n  font-family: Times-Roman\n');
    openOptions(box());
    expect(screen.getByRole('option', { name: 'Times-Roman' })).toHaveAttribute('data-state', 'checked');
  });

  it('lists a font once that a theme declares under the name of a standard one', () => {
    open("extends: default\nfont:\n  catalog:\n    merge: true\n    Courier: fonts/n.ttf\n", choices());
    openOptions(box());
    expect(screen.getAllByRole('option', { name: 'Courier' })).toHaveLength(1);
    expect(builtIn()).not.toContain('Courier');
  });

  it('says which copy of a font each one is', () => {
    open('extends: default\n', choices({ fonts: [{ ...BRAND, source: 'fonts/2023' }, { ...BRAND, name: 'Brand 2', replaced: [], source: 'fonts/2025' }] }));
    openOptions(box());
    expect(screen.getByRole('option', { name: 'Brand' })).toHaveAccessibleDescription(`From fonts/2023. ${NOTE}`);
    expect(screen.getByRole('option', { name: 'Brand 2' })).toHaveAccessibleDescription('From fonts/2025.');
  });

  it.each(['End', 'B'])('declares none while the key %s passes the closed box, and opens the list there', (key) => {
    const text = 'extends: default\nbase:\n  font-family: M+ 1mn\n';
    open(text, choices({ fonts: [BRAND, { ...BRAND, name: 'Second' }] }));
    fireEvent.keyDown(box(), { key: 'ArrowUp' });
    const moved = file();
    expect(moved).not.toBe(text);
    expect(box()).toHaveAttribute('aria-expanded', 'false');

    fireEvent.keyDown(box(), { key });
    expect(file()).toBe(moved);
    expect(screen.getByRole('option', { name: 'Brand' })).toBeInTheDocument();
  });

  it('works in a popup, where the letters and arrows still move through the whole list', () => {
    open('extends: default\n', choices(), true);
    const first = screen.getByRole('option', { name: 'Noto Serif' });
    first.focus();
    fireEvent.keyDown(first, { key: 'End' });
    const brand = screen.getByRole('option', { name: /^Brand/ });
    expect(brand).toHaveFocus();
    fireEvent.click(brand);
    expect(file()).toBe(DECLARED);
  });

  it('names files that cannot be used, and says when it is still looking', () => {
    open('extends: default\n', choices({ fonts: [], unusable: ['fonts/cut.ttf'], unread: ['fonts/slow.ttf'] }));
    openOptions(box());
    expect(screen.getByRole('option', { name: 'fonts/slow.ttf (could not be loaded)' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('option', { name: 'fonts/cut.ttf (cannot be used in a PDF)' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  });

  it('says when the files of the project are not known', () => {
    open('extends: default\n', choices({ fonts: [], isListMissing: true }));
    openOptions(box());
    expect(screen.getByRole('option', { name: 'The files of this project (could not be loaded)' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('takes a font that every PDF reader has for one that is there', () => {
    open('extends: base\nbase:\n  font-family: Helvetica\n');
    expect(box()).toHaveTextContent(/^Helvetica$/);
  });

  it('says when it is still looking', () => {
    open('extends: default\n', choices({ fonts: [], isLoading: true }));
    openOptions(box());
    expect(screen.getByRole('option', { name: /Looking for fonts/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it.each([
    [['fonts/n.ttf'], 'fonts/b.ttf is not in the project. The PDF cannot be made without it.'],
    [[], 'fonts/n.ttf, fonts/b.ttf are not in the project. The PDF cannot be made without them.'],
  ])('shows a font as not available when only %j of its files are left', (files, message) => {
    open(DECLARED, choices({ files: new Set(files), fonts: [] }));
    expect(box()).toHaveTextContent('Brand (not available)');
    expect(screen.getByText(message)).toBeInTheDocument();
    openOptions(box());
    expect(screen.getByRole('option', { name: 'Brand (file missing)' })).toHaveAttribute('aria-disabled', 'true');
    expect(file()).toBe(DECLARED);
  });

  it.each([
    [['docs/a-theme.yml'], /^docs\/a-theme\.yml is based on this theme from another folder.*Put this theme and it into one folder\.$/],
    [['docs/a-theme.yml', 'more/b-theme.yml'], /^docs\/a-theme\.yml, more\/b-theme\.yml are based on this theme/],
  ])('says that %j cannot find the font', (basedOnThis, message) => {
    render(<EditableTheme settingKey="base.font-family" start={'extends: default\n'} projectFonts={choices()} basedOnThis={basedOnThis} />);
    expect(screen.queryByText(message)).toBeNull();
    pickOption(box(), 'Brand');
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it('calls no font missing while the files are not known', () => {
    open(DECLARED, choices({ files: undefined }));
    expect(box()).toHaveTextContent(/^Brand$/);
  });

  it('says why a font could not be declared', () => {
    open('a: &a\n  merge: true\nfont:\n  catalog: *a\n', choices());
    pickOption(box(), 'Brand');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(file()).not.toContain('Brand');
  });
});
