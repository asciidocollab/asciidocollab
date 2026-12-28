import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { extensionThemeSettings, themeSettingFacts } from '@asciidocollab/shared/theme';
import { EditableDesign } from '../../../helpers/editable-design';
import { hoverTooltipOf, tooltipOf } from '../../../helpers/tooltip';

// They draw many settings at once, which takes several seconds on the shared computers of CI.
jest.setTimeout(60_000);

const BASED = 'extends: default\n';

function open(own = '', properties: Partial<React.ComponentProps<typeof EditableDesign>> = {}) {
  return render(<EditableDesign start={BASED + own} {...properties} />);
}
/** What the file has besides its first line. */
const file = () => screen.getByTestId('file').textContent?.slice(BASED.length);
const group = (name: string) => screen.getByRole('region', { name });
const groupNames = () => screen.getAllByRole('region').map((region) => within(region).queryByRole('heading', { level: 3 })?.textContent).filter(Boolean);
const press = (name: string | RegExp, within_: ReturnType<typeof within> | typeof screen = screen) => fireEvent.click(within_.getByRole('button', { name }));
/** The names of the settings in the list, by their place in the file. */
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-setting]')].filter((element) => element.closest('[inert]') === null).map((element) => element.dataset.setting);
const row = (key: string) => {
  const found = document.querySelector<HTMLElement>(`[data-setting="${key}"]`);
  if (found === null) throw new Error(`no row for ${key}`);
  return within(found);
};
function openMenu(key: string) {
  fireEvent.keyDown(row(key).getByRole('button', { name: /^More for/ }), { key: 'Enter' });
  return within(screen.getByRole('menu'));
}
function typeInto(field: HTMLElement, text: string) {
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

const nameOfSize = () => screen.getByRole('button', { name: 'About Page, size' });
const cardOfSize = () => screen.queryByRole('dialog', { name: 'About Page › Size' });
const wait = (ms: number) => act(() => jest.advanceTimersByTime(ms));
const headingParts = () => within(screen.getByRole('group', { name: 'Headings: which part' }));
const search = (query: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value: query } });

describe('the settings of this theme', () => {
  it('opens on exactly what the file sets, in the order of the document', () => {
    open('link:\n  font-color: 0B7285\npage:\n  margin: 1in\nbase_font_size: 12\n');
    expect(rows()).toEqual(['page.margin', 'base.font-size', 'link.font-color']);
    expect(groupNames()).toEqual(['Page', 'Text', 'Links']);
    expect(screen.getByRole('button', { name: 'In this theme (3)' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('changes a value in its own place and leaves the rest of the file as it is', () => {
    open('# ours\nbase:\n  font-size: 12 # big\nlink:\n  font-color: 0B7285\n');
    typeInto(row('base.font-size').getByRole('spinbutton'), '13');
    expect(file()).toBe('# ours\nbase:\n  font-size: 13 # big\nlink:\n  font-color: 0B7285\n');
  });

  it('offers the colours that the theme uses already', () => {
    open('link:\n  font-color: 0B7285\nbase:\n  font-color: 123456\n');
    press(/^Links, colour: 0B7285/);
    press(/123456/, within(screen.getByRole('dialog')));
    expect(file()).toBe("link:\n  font-color: '123456'\nbase:\n  font-color: 123456\n");
  });

  it('says that the theme changes nothing yet, and offers the common settings of every group', () => {
    open();
    expect(screen.getByText(/This theme changes nothing yet/)).toBeInTheDocument();
    expect(groupNames()).toContain('Page');
    expect(groupNames()).toContain('Tables');
    typeInto(row('base.font-size').getByRole('spinbutton'), '13');
    expect(file()).toBe('base:\n  font-size: 13\n');
  });

  it('keeps the common settings after the first change, until the member wants only those of the theme', () => {
    open();
    typeInto(row('base.font-size').getByRole('spinbutton'), '13');
    expect(rows()).toContain('page.size');
    expect(screen.queryByText(/This theme changes nothing yet/)).not.toBeInTheDocument();
    press('Show only what this theme sets');
    expect(rows()).toEqual(['base.font-size']);
    expect(screen.queryByRole('button', { name: 'Show only what this theme sets' })).not.toBeInTheDocument();
  });

  it('lists only the settings of a theme whose text arrives after the view is there', () => {
    open();
    colleague('page:\n  size: A5\n');
    expect(rows()).toEqual(['page.size']);
  });

  it('lists only the settings of the theme after a look at all of them', () => {
    open();
    typeInto(row('base.font-size').getByRole('spinbutton'), '13');
    press('All settings');
    press('In this theme (1)');
    expect(rows()).toEqual(['base.font-size']);
  });

  it('shows a value the PDF does not accept as written, with what happens to it', () => {
    open('page:\n  size: bananas\n');
    expect(row('page.size').getByText(/“bananas” is not accepted here.*The PDF uses A4 instead/)).toBeInTheDocument();
    expect(row('page.size').getByRole('combobox')).toHaveTextContent('bananas');
  });

  it('lists names the PDF does not know with their lines, and what to use instead', () => {
    const onShowInYaml = jest.fn();
    open('made-up: 1\npage:\n  size: A5\nadmonition:\n  label-font-color: FF0000\nkey:\n  border-colour: FF0000\n', { onShowInYaml });
    const list = within(screen.getByRole('region', { name: 'Settings that are not recognised' }));
    expect(list.getByText(/settings? (is|are) not recognised/)).toBeInTheDocument();
    expect(list.getByText('made-up: 1')).toBeInTheDocument();
    press('Show made-up in YAML', list);
    expect(onShowInYaml).toHaveBeenCalledWith(2);
  });

  it('names what to use instead, in words for one', () => {
    open('page:\n  margin-left: 12\n');
    const list = screen.getByRole('region', { name: 'Settings that are not recognised' });
    expect(list).toHaveTextContent('1 setting is not recognised. The PDF ignores it, unless this theme calculates with it.');
    expect(list).toHaveTextContent('page.margin-left: 12 Use page.margin instead.');
  });

  it('explains what cannot be read, leads to its line and offers no controls', () => {
    const onShowInYaml = jest.fn();
    open('base:\n  font-size: [12\n', { onShowInYaml });
    expect(screen.getByRole('alert')).toHaveTextContent(/Line \d+ cannot be read, so the controls wait/);
    expect(rows()).toEqual([]);
    press('Show in YAML');
    expect(onShowInYaml).toHaveBeenCalledWith(expect.any(Number));
    fireEvent.change(screen.getByLabelText('Somebody else'), { target: { value: `${BASED}base:\n  font-size: 12\n` } });
    expect(rows()).toEqual(['base.font-size']);
  });

  it('shows a member who may not change the theme its values, with the reason', () => {
    open('base:\n  font-size: 12\n', { disabledReason: 'You can read this theme but not change it.' });
    expect(screen.getByText('You can read this theme but not change it.')).toBeInTheDocument();
    expect(row('base.font-size').getByRole('spinbutton')).toHaveValue('12');
    expect(row('base.font-size').getByRole('spinbutton')).toHaveAttribute('readonly');
    expect(openMenu('base.font-size').getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual(['Show in YAML']);
  });

  it('points out a line that a later part of the file replaces', () => {
    const onShowInYaml = jest.fn();
    open('base_font_size: 11\nbase:\n  font-size: 12\n', { onShowInYaml });
    expect(row('base.font-size').getByText(/Line 2 also sets this, to “11”, but a later part of the file replaces it/)).toBeInTheDocument();
    press('Show line 2', row('base.font-size'));
    expect(onShowInYaml).toHaveBeenCalledWith(2);
  });
});

const colleague = (own: string) => fireEvent.change(screen.getByLabelText('Somebody else'), { target: { value: BASED + own } });
/** Put the focus in the field of a setting and type, without Enter. */
function beginToType(key: string, text: string) {
  const field = row(key).getByRole('spinbutton');
  act(() => field.focus());
  fireEvent.change(field, { target: { value: text } });
}

describe('while a colleague works in the same theme', () => {
  it('leaves the control the member is at in its place when the setting is reset', () => {
    open('base:\n  font-size: 12\nlink:\n  font-color: 0B7285\n');
    beginToType('base.font-size', '14');
    colleague('link:\n  font-color: 0B7285\n');
    const field = row('base.font-size').getByRole('spinbutton');
    expect(field).toHaveFocus();
    expect(field).toHaveValue('14');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(file()).toBe('link:\n  font-color: 0B7285\n');
    fireEvent.click(row('base.font-size').getByRole('button', { name: 'Use 14' }));
    expect(file()).toBe('link:\n  font-color: 0B7285\nbase:\n  font-size: 14\n');
  });

  it('lets it go once the member is somewhere else', () => {
    open('base:\n  font-size: 12\nlink:\n  font-color: 0B7285\n');
    act(() => row('base.font-size').getByRole('spinbutton').focus());
    colleague('link:\n  font-color: 0B7285\n');
    expect(rows()).toEqual(['base.font-size', 'link.font-color']);
    act(() => screen.getByRole('searchbox').focus());
    expect(rows()).toEqual(['link.font-color']);
  });

  it('leaves a new theme as it is while the member types the first value', () => {
    open();
    beginToType('base.font-size', '14');
    colleague('page:\n  size: A5\n');
    expect(row('base.font-size').getByRole('spinbutton')).toHaveFocus();
    expect(rows()).toEqual(['page.size', 'base.font-size']);
  });

  it('leaves the member at the part of the group they are at', () => {
    open('heading:\n  h2-font-size: 20\n');
    beginToType('heading.h2-font-size', '22');
    colleague('heading:\n  font-color: FF0000\n  h2-font-size: 20\n');
    expect(row('heading.h2-font-size').getByRole('spinbutton')).toHaveValue('22');
  });

  it('leaves a less common setting and a compared one where they are', () => {
    open();
    press('All settings');
    press(/^More settings/, within(group('Text')));
    act(() => row('base.font-kerning').getByRole('combobox').focus());
    const less = document.activeElement;
    colleague('base:\n  font-kerning: none\n');
    expect(less).toHaveFocus();

    press('In this theme (1)');
    colleague('heading:\n  font-color: FF0000\n');
    press('Compare Headings, All levels, colour');
    const level = row('heading.h2-font-color').getByRole('textbox');
    act(() => level.focus());
    colleague('link:\n  font-color: 0B7285\n');
    expect(level).toHaveFocus();
  });

  it('keeps what is typed while the file cannot be read, and goes on where the member was', () => {
    open('base:\n  font-size: 12\n');
    beginToType('base.font-size', '14');
    colleague('base:\n  font-size: 12\nlink: [\n');
    expect(screen.queryByRole('spinbutton')).toBeNull();
    // A browser takes the focus away from what cannot be used.
    act(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    colleague('base:\n  font-size: 12\nlink:\n  font-color: 0B7285\n');
    const field = row('base.font-size').getByRole('spinbutton');
    expect(field).toHaveFocus();
    expect(field).toHaveValue('14');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(file()).toBe('base:\n  font-size: 14\nlink:\n  font-color: 0B7285\n');
  });
});

/** Press a button that has the focus, as a keyboard user does. */
function pressFocused(name: string | RegExp) {
  const button = screen.getByRole('button', { name });
  act(() => button.focus());
  fireEvent.click(button);
}

describe('the focus when what had it goes away', () => {
  it('goes from the menu of a setting that is reset to the setting before', async () => {
    open('base:\n  font-size: 12\n  font-color: 123456\n');
    const [first, second] = rows();
    act(() => row(second ?? '').getByRole('button', { name: /^More for/ }).focus());
    fireEvent.click(openMenu(second ?? '').getByRole('menuitem', { name: /^Reset to default/ }));
    expect(rows()).toEqual([first]);
    // The menu gives the focus back a moment later, to a button that is not there any more.
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(row(first ?? '').getByRole('button', { name: /^More for/ })).toHaveFocus();
  });

  it('goes to the search field when there was nothing to find', () => {
    open();
    search('zzz');
    const [, below] = screen.getAllByRole('button', { name: 'Clear search' });
    act(() => below?.focus());
    fireEvent.click(below ?? document.body);
    expect(screen.getByRole('searchbox')).toHaveFocus();
  });

  it('stays before the settings that a search shows in addition', () => {
    open();
    search('colour');
    const before = rows().length;
    const more = screen.getAllByRole('button', { name: /more found$/ })[0];
    const last = [...(more?.closest('section')?.querySelectorAll<HTMLElement>('[data-setting]') ?? [])].at(-1);
    act(() => more?.focus());
    fireEvent.click(more ?? document.body);
    expect(rows().length).toBeGreaterThan(before);
    expect(last?.contains(document.activeElement)).toBe(true);
  });

  it('stays at the top when only the settings of the theme are left', () => {
    open();
    typeInto(row('base.font-size').getByRole('spinbutton'), '13');
    pressFocused('Show only what this theme sets');
    expect(screen.getByRole('combobox', { name: 'Based on' })).toHaveFocus();
  });

  it('stays at the parts of a group when all its settings are shown', () => {
    open('heading:\n  h2-font-size: 20\n');
    press('5', headingParts());
    pressFocused('Show all settings');
    expect(screen.getByRole('group', { name: 'Headings: which part' }).contains(document.activeElement)).toBe(true);
  });

  it('goes to what is before the equal values when all of them follow', () => {
    open('base:\n  font-size: 10.5\nlink:\n  font-color: 0B7285\n');
    press(/equal to/);
    fireEvent.click(screen.getByRole('checkbox'));
    pressFocused('Let 1 follow');
    expect(file()).toBe('link:\n  font-color: 0B7285\n');
    expect(row('link.font-color').getByRole('button', { name: /^More for/ })).toHaveFocus();
  });

  it('is left alone when the member has gone elsewhere before', () => {
    open('base:\n  font-size: 12\n  font-color: 123456\n');
    const more = row('base.font-color').getByRole('button', { name: /^More for/ });
    act(() => more.focus());
    act(() => more.blur());
    fireEvent.change(screen.getByLabelText('Somebody else'), { target: { value: `${BASED}base:\n  font-size: 12\n` } });
    expect(document.body).toHaveFocus();
  });
});

describe('all settings', () => {
  it('has the common ones first and the rest under small headings', () => {
    open();
    press('All settings');
    const page = within(group('Page'));
    expect(rows()).not.toContain('page.background-color');
    press(/^More settings \(\d+\)$/, page);
    expect(rows()).toContain('page.background-color');
    expect(page.getByRole('heading', { level: 4, name: 'Background' })).toBeInTheDocument();
    press('Fewer settings', page);
    expect(rows()).not.toContain('page.background-color');
  });

  it('draws nothing of a group that is closed', () => {
    open();
    press('All settings');
    press('Page');
    expect(within(group('Page')).getByRole('button', { name: 'Page' })).toHaveAttribute('aria-expanded', 'false');
    expect(rows().some((key) => key?.startsWith('page.'))).toBe(false);
    press('Page');
    expect(rows()).toContain('page.size');
  });

  it('does not list the themes this one is based on as a setting', () => {
    open();
    press('All settings');
    expect(rows()).not.toContain('extends');
  });
});

describe('where a value comes from', () => {
  it('is said by an icon with a tooltip and the same words for assistive technology', () => {
    open('page:\n  layout: landscape\n');
    press('All settings');
    expect(row('page.layout').getByText('Set in this theme')).toBeInTheDocument();
    const inherited = row('page.size').getByText('From the default theme').parentElement;
    if (inherited === null) throw new Error('no icon');
    expect(hoverTooltipOf(inherited)).toBe('From the default theme');
  });
});

describe('the menu of a setting', () => {
  it('takes a value back, says which one there is then, and tells it', () => {
    open('page:\n  size: A5\n  layout: landscape\n');
    const menu = openMenu('page.size');
    expect(menu.getByRole('menuitem', { name: /Reset to default \(A4\)/ })).toHaveTextContent('The value of the default theme');
    fireEvent.click(menu.getByRole('menuitem', { name: /Reset/ }));
    expect(file()).toBe('page:\n  layout: landscape\n');
    expect(screen.getByRole('status')).toHaveTextContent('Page, size: Now A4, the value of the default theme.');
  });

  it('keeps an inherited value whatever the parent does, and lets it follow again', () => {
    open('page:\n  layout: landscape\n');
    press('All settings');
    const menu = openMenu('page.size');
    expect(menu.getByRole('menuitem')).toHaveTextContent('Always use A4 in this themeEven if the default theme changes');
    fireEvent.click(menu.getByRole('menuitem'));
    expect(file()).toBe('page:\n  layout: landscape\n  size: A4\n');
    const equal = openMenu('page.size').getByRole('menuitem', { name: /Use the value of the default theme/ });
    expect(equal).toHaveTextContent('Follows that value whenever it changes');
    fireEvent.click(equal);
    expect(file()).toBe('page:\n  layout: landscape\n');
  });

  it('takes a value away from the text that has a role, and says what that means', () => {
    open('role:\n  heading-code:\n    font-size: 12\n    font-color: FF0000\n    text-align: left\n');
    fireEvent.click(openMenu('role.heading-code.font-color').getByRole('menuitem', { name: /^Use the colour of the text around it/ }));
    expect(file()).toBe('role:\n  heading-code:\n    font-size: 12\n    font-color: ~\n    text-align: left\n');
    expect(screen.getByRole('status')).toHaveTextContent('Now the colour of the text around it.');
    const colour = document.querySelector('[data-setting="role.heading-code.font-color"]');
    expect(colour).toHaveTextContent('This has the colour of the text around it, also in code and links.');
    // It does something, so it is not among the values that can go.
    expect(screen.queryByText(/same as/i)).toBeNull();
    expect(openMenu('role.heading-code.font-color').queryByRole('menuitem', { name: /around it/ })).toBeNull();
  });

  it('takes the sign for no value where a role is, and nowhere else', () => {
    open('role:\n  heading-code:\n    font-size: 12\nbase:\n  font-size: 11\n');
    typeInto(row('role.heading-code.font-size').getByRole('spinbutton'), '~');
    expect(file()).toContain('    font-size: ~\n');
    typeInto(row('base.font-size').getByRole('spinbutton'), '~');
    expect(file()).toContain('  font-size: 11\n');
    expect(row('base.font-size').getByText(/is not accepted here/)).toBeInTheDocument();
  });

  it('says of an empty value that it is none, or that the PDF needs one', () => {
    open('link:\n  font-color: ~\nbase:\n  font-size:\n');
    expect(row('link.font-color').getByText('This has no value here, as if no theme set it.')).toBeInTheDocument();
    expect(row('base.font-size').getByText(/^This needs a value\./)).toBeInTheDocument();
  });

  it('does not write the names of inherited fonts into the file, and takes a list of its own out again', () => {
    open('base:\n  font-size: 12\nfont:\n  catalog:\n    merge: true\n    Brand: brand.ttf\n');
    fireEvent.click(openMenu('font.catalog').getByRole('menuitem', { name: /^Reset to default/ }));
    expect(file()).toBe('base:\n  font-size: 12\n');
    press(/^All settings/);
    search('fonts of this theme');
    expect(row('font.catalog').getByRole('button', { name: /^More for/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('names the setting a value follows instead of the theme', () => {
    open('heading:\n  h2-font-color: FF0000\n');
    expect(openMenu('heading.h2-font-color').getByRole('menuitem', { name: /Reset to default/ })).toHaveTextContent('The value of “all levels”');
  });

  it('leads to the line in the file', () => {
    const onShowInYaml = jest.fn();
    open('page:\n  size: A5\n', { onShowInYaml });
    fireEvent.click(openMenu('page.size').getByRole('menuitem', { name: 'Show in YAML' }));
    expect(onShowInYaml).toHaveBeenCalledWith(3);
  });

  it('tells the same thing a second time', () => {
    open('page:\n  size: A5\nlink:\n  font-color: 0B7285\n');
    const told: (string | undefined)[] = [];
    while (told.length < 2) {
      fireEvent.click(openMenu('page.size').getByRole('menuitem', { name: /^Reset to default/ }));
      told.push(screen.getAllByRole('status').map(({ textContent }) => textContent).join(''));
      colleague('page:\n  size: A5\nlink:\n  font-color: 0B7285\n');
    }
    // A screen reader speaks only when the text differs, so it ends in a space that nobody sees.
    expect(told[0]).not.toBe('');
    expect(told[1]).toBe(`${told[0]}\u00A0`);
  });

  it('writes a calculated value with the digits that can make a difference', () => {
    open('page:\n  layout: landscape\n');
    press('All settings');
    fireEvent.click(openMenu('base.line-height').getByRole('menuitem'));
    expect(file()).toContain('line-height: 1.1429\n');
    expect(row('base.line-height').getByText(/to the same value as the default theme/)).toBeInTheDocument();
  });

  it('explains why a value cannot be taken back, until something changes', () => {
    render(<EditableDesign start={'base:\n  font-size: 12\n  border-width: $base-font-size\n'} />);
    fireEvent.click(openMenu('base.font-size').getByRole('menuitem', { name: /Reset/ }));
    expect(screen.getByTestId('file')).toHaveTextContent('font-size: 12');
    expect(row('base.font-size').getByRole('alert')).toHaveTextContent('The value is used for a calculation in line 3. Change that first.');
    typeInto(row('base.font-size').getByRole('spinbutton'), '13');
    expect(row('base.font-size').queryByRole('alert')).not.toBeInTheDocument();
  });

  it('removes what has no effect', () => {
    open('page:\n  size: A5\n', {});
    fireEvent.change(screen.getByLabelText('Somebody else'), { target: { value: 'extends: ./gone.yml\npage:\n  size: A5\n' } });
    expect(row('page.size').getByText('Set in this theme, but not used')).toBeInTheDocument();
    fireEvent.click(openMenu('page.size').getByRole('menuitem', { name: /Remove from this theme/ }));
    expect(screen.getByTestId('file')).toHaveTextContent(/^extends: \.\/gone\.yml$/);
  });

  it('has nothing to offer for a setting without a value, and says so', () => {
    open('page:\n  layout: landscape\n');
    press('All settings');
    expect(tooltipOf(row('link.text-decoration').getByRole('button', { name: /^More for/ }))).toBe('This setting has no value yet');
  });
});

describe('the explanation of a setting', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('opens from the name in one press and has the focus, with everything there is to know', () => {
    open('page:\n  size: A5\n');
    fireEvent.click(nameOfSize());
    expect(cardOfSize()).toHaveFocus();
    expect(cardOfSize()).toHaveTextContent('Accepts');
    expect(cardOfSize()).toHaveTextContent('If not setA4 (from the default theme)');
    expect(cardOfSize()).toHaveTextContent('In the filepage.size');
    expect(screen.getByRole('link', { name: /Asciidoctor PDF documentation/ })).toHaveAttribute('href', expect.stringMatching(/^https:\/\/docs\.asciidoctor\.org\//));
    fireEvent.click(nameOfSize());
    expect(cardOfSize()).not.toBeInTheDocument();
  });

  it('opens under a resting pointer without taking the focus, and stays while the pointer is on it', () => {
    open('page:\n  size: A5\n');
    fireEvent.pointerEnter(nameOfSize());
    wait(200);
    expect(cardOfSize()).not.toBeInTheDocument();
    wait(300);
    expect(cardOfSize()).toBeInTheDocument();
    expect(cardOfSize()).not.toHaveFocus();
    fireEvent.pointerLeave(nameOfSize());
    wait(100);
    const open_ = cardOfSize();
    if (open_ === null) throw new Error('closed too early');
    fireEvent.pointerEnter(open_);
    wait(1000);
    expect(cardOfSize()).toBeInTheDocument();
    fireEvent.pointerLeave(open_);
    wait(300);
    expect(cardOfSize()).not.toBeInTheDocument();
  });

  it('stays when pressed, until Escape', () => {
    open('page:\n  size: A5\n');
    fireEvent.pointerEnter(nameOfSize());
    wait(500);
    fireEvent.click(nameOfSize());
    expect(cardOfSize()).toHaveFocus();
    fireEvent.pointerLeave(nameOfSize());
    wait(1000);
    const kept = cardOfSize();
    if (kept === null) throw new Error('it went with the pointer');
    fireEvent.keyDown(kept, { key: 'Escape' });
    expect(cardOfSize()).not.toBeInTheDocument();
    expect(nameOfSize()).toHaveFocus();
  });

  it('does not open for a finger that passes, nor for a pointer that leaves at once', () => {
    open('page:\n  size: A5\n');
    // React hears of a pointer that enters by the event for "over", and jsdom gives none of them a kind.
    const finger = createEvent.pointerOver(nameOfSize());
    Object.defineProperty(finger, 'pointerType', { value: 'touch' });
    fireEvent(nameOfSize(), finger);
    wait(1000);
    expect(cardOfSize()).not.toBeInTheDocument();
    fireEvent.pointerEnter(nameOfSize());
    fireEvent.pointerLeave(nameOfSize());
    wait(1000);
    expect(cardOfSize()).not.toBeInTheDocument();
  });

  it('shows the text of an extension as text, and names the extension', () => {
    const size = themeSettingFacts().find(({ key }) => key === 'page.size');
    if (size === undefined) throw new Error('no size');
    const own = { ...size, key: 'chapter-banner.size', group: 'extensions' as const, label: 'Banner size', description: '<img src=x onerror=alert(1)> [link](https://evil.example)', contributedBy: 'Chapter banner', documentation: undefined };
    open('chapter-banner:\n  size: A5\n', { facts: [...themeSettingFacts(), own] });
    fireEvent.click(screen.getByRole('button', { name: 'About Extensions, banner size' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(dialog).toHaveTextContent('Added by the Chapter banner extension.');
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
    expect(dialog.querySelector('img')).toBeNull();
  });

  it('says what there is without this theme, also when that is nothing or another setting', () => {
    open("page:\n  background-image: 'image:paper.png[]'\nheading:\n  h2-font-color: FF0000\n");
    fireEvent.click(screen.getByRole('button', { name: 'About Page, background picture' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('If not setNot setIn the file');
    fireEvent.click(screen.getByRole('button', { name: 'About Headings, Level 2, colour' }));
    expect(screen.getByRole('dialog', { name: 'About Headings › Level 2 › Colour' })).toHaveTextContent('If not set333333 (same as “all levels”)');
  });

  it('says that nothing is known while a theme it is based on is missing', () => {
    render(<EditableDesign start={'extends: ./gone.yml\npage:\n  size: A5\n'} />);
    fireEvent.click(nameOfSize());
    expect(cardOfSize()).toHaveTextContent('If not setUnknown');
  });
});

describe('the parts of a group', () => {
  it('shows one part at a time, first the one the theme changes, and keeps the choice between the lists', () => {
    open('heading:\n  h2-font-color: FF0000\n');
    expect(headingParts().getByRole('button', { name: '2' })).toHaveAttribute('aria-pressed', 'true');
    expect(headingParts().getByRole('button', { name: '2' })).toHaveAccessibleDescription('Level 2: 1 set in this theme');
    expect(rows()).toEqual(['heading.h2-font-color']);
    press('3', headingParts());
    expect(screen.getByText('This theme sets nothing here.')).toBeInTheDocument();
    press('Show all settings');
    expect(headingParts().getByRole('button', { name: '3' })).toHaveAttribute('aria-pressed', 'true');
    expect(rows()).toContain('heading.h3-font-color');
    expect(rows()).not.toContain('heading.h2-font-color');
  });

  it('opens on the general part in the list of all settings', () => {
    open('heading:\n  h2-font-color: FF0000\n');
    press('All settings');
    expect(headingParts().getByRole('button', { name: 'All levels' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('has the pages of a header, and what concerns both header and footer above the switch', () => {
    open('header:\n  verso:\n    left:\n      content: Hello\n');
    expect(rows()).toEqual(['header.verso.left.content']);
    const pages = within(screen.getByRole('group', { name: 'Header and footer: which pages' }));
    expect(pages.getByRole('button', { name: 'Left-hand pages' })).toHaveAttribute('aria-pressed', 'true');
    press('Right-hand pages', pages);
    expect(rows()).toEqual([]);
    press('All settings');
    expect(rows()).toContain('header.recto.left.content');
  });

  it('compares a general setting with every part, in place', () => {
    open('heading:\n  font-color: 1A4E8A\n  h2-font-color: FF0000\n');
    expect(row('heading.font-color').getByText('Level 2 has its own value and will not change.')).toBeInTheDocument();
    press('Compare Headings, All levels, colour');
    expect(rows().filter((key) => key?.endsWith('font-color'))).toEqual(['heading.font-color', ...[1, 2, 3, 4, 5, 6].map((level) => `heading.h${level}-font-color`)]);
    typeInto(row('heading.h4-font-color').getByRole('textbox'), '00FF00');
    expect(file()).toContain('h4-font-color: 00FF00');
    press('Compare Headings, All levels, colour');
    expect(rows()).not.toContain('heading.h3-font-color');
  });

  it('has the size of every heading level side by side, as no general one decides it', () => {
    open('page:\n  size: A5\n');
    press('All settings');
    const sizes = within(screen.getByRole('group', { name: 'Size of each level' }));
    expect(sizes.getAllByRole('spinbutton')).toHaveLength(6);
    typeInto(sizes.getByRole('spinbutton', { name: 'Headings, Level 3, size' }), '19');
    expect(file()).toContain('h3-font-size: 19');
    press(/^In this theme/);
    expect(rows()).toEqual(['page.size', 'heading.h3-font-size']);
    press('All levels');
    expect(within(screen.getByRole('group', { name: 'Size of each level' })).getAllByRole('spinbutton')).toHaveLength(1);
  });

  it.each([true, false])('stays at the sizes of all levels while one of them is changed, with every setting listed: %s', (listsAll) => {
    open('heading:\n  font-color: 111111\n  h3-font-size: 19\n');
    if (listsAll) press('All settings');
    const size = screen.getByRole('spinbutton', { name: 'Headings, Level 3, size' });
    act(() => size.focus());
    expect(size).toBeInTheDocument();
    expect(size).toHaveFocus();
  });
});

describe('the search', () => {
  it('finds settings by every word, in all of them, and says how many and of which part', () => {
    open('page:\n  size: A5\n');
    search('level 2 colour heading');
    expect(rows()).toContain('heading.h2-font-color');
    expect(rows()).not.toContain('heading.h3-font-color');
    expect(screen.getByRole('status')).toHaveTextContent(/^\d+ settings found$/);
    expect(row('heading.h2-font-color').getByRole('button', { name: /^About/ })).toHaveTextContent('Level 2 › Colour');
    expect(screen.getByRole('button', { name: 'All settings' })).toHaveAttribute('aria-pressed', 'true');
  });

  it.each(['heading.h2-font-color', 'heading_h2_font_color', 'h2 font color'])('finds a setting by its name in the file: %s', (query) => {
    open();
    search(query);
    expect(rows()).toContain('heading.h2-font-color');
  });

  it('shows what it finds in a group that is closed', () => {
    open('page:\n  size: A5\n');
    press('Page');
    expect(rows()).toEqual([]);
    search('page size');
    expect(rows()).toContain('page.size');
    search('');
    expect(rows()).toEqual([]);
  });

  it('shows the first of many and the rest on request', () => {
    open();
    search('headings');
    const before = rows().length;
    press(/more found$/, within(group('Headings')));
    expect(rows().length).toBeGreaterThan(before);
  });

  it('keeps what is looked for with any key but Escape', () => {
    open();
    search('size');
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'a' });
    expect(screen.getByRole('searchbox')).toHaveValue('size');
  });

  it('offers to clear a search without a result, and goes back to the list there was', () => {
    open('page:\n  size: A5\n');
    search('zzz');
    expect(screen.getByText('No setting matches “zzz”.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('0 settings found');
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear search' })[1]);
    expect(rows()).toEqual(['page.size']);
  });

  it('is cleared by Escape and by its button, which gives the focus back to the field', () => {
    open('page:\n  size: A5\n');
    search('size');
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape', isComposing: true });
    expect(screen.getByRole('searchbox')).not.toHaveValue('');
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(screen.getByRole('searchbox')).toHaveValue('');
    search('size');
    press('Clear search');
    expect(screen.getByRole('searchbox')).toHaveFocus();
    expect(rows()).toEqual(['page.size']);
  });
});

const manifest = (id: string, displayName: string, key: string) => ({ origin: 'shipped', available: true, manifest: { id, displayName, description: '', targeting: '', sampleContent: '', themeKeys: [{ key, valueKind: 'colour', description: 'Colour of the stripe.' }] } }) as const;

describe('settings of extensions', () => {
  const facts = themeSettingFacts(extensionThemeSettings([manifest('banner', 'Page banner', 'banner.stripe-color'), manifest('watermark', 'Watermark', 'watermark.font-color')], ['banner', 'watermark']));

  it('stand under the name of their extension, and can be changed', () => {
    open('', { facts });
    press('All settings');
    const section = within(group('Extensions')).getByRole('group', { name: 'Page banner' });
    expect(within(section).queryByText('Watermark')).not.toBeInTheDocument();
    typeInto(within(section).getByRole('textbox'), '1A4E8A');
    expect(file()).toBe('banner:\n  stripe-color: 1A4E8A\n');
  });

  it('are found with the extension in front of them', () => {
    open('', { facts });
    search('watermark');
    expect(row('watermark.font-color').getByText('Watermark ›')).toBeInTheDocument();
  });
});

it('says that a theme in another folder cannot find a font of this one', () => {
  const styles = 'normal: fonts/n.ttf\n      bold: fonts/n.ttf\n      italic: fonts/n.ttf\n      bold_italic: fonts/n.ttf\n';
  open(`font:\n  catalog:\n    merge: true\n    Brand:\n      ${styles}base:\n  font-family: Brand\n`, {
    files: { 'docs/house-theme.yml': 'extends: ../my-theme.yml\n' },
    projectFonts: { isLoading: false, fonts: [], unusable: [], unread: [], isListMissing: false, files: new Set(['fonts/n.ttf']), load: () => {} },
  });
  expect(row('base.font-family').getByText(/^docs\/house-theme\.yml is based on this theme from another folder/)).toBeInTheDocument();
});
