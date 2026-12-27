import { fireEvent, render, screen, within } from '@testing-library/react';
import { EditableDesign } from '../../../helpers/editable-design';
import { tooltipOf } from '../../../helpers/tooltip';

// They draw many settings at once, which takes several seconds on the shared computers of CI.
jest.setTimeout(60_000);

const BASED = 'extends: default\n';
const TWO_ROLES = 'role:\n  brand:\n    font-color: 1A4E8A\n  warning:\n    font-color: CC0000\n';

function open(own = '', properties: Partial<React.ComponentProps<typeof EditableDesign>> = {}) {
  return render(<EditableDesign start={BASED + own} {...properties} />);
}
const file = () => screen.getByTestId('file').textContent?.slice(BASED.length);
const group = (name: string) => within(screen.getByRole('region', { name }));
const roles = () => group('Roles');
const press = (name: string | RegExp, within_: ReturnType<typeof within> | typeof screen = screen) => fireEvent.click(within_.getByRole('button', { name }));
const showAll = () => press('All settings');
/** The names of the settings shown for the chosen name, by their place in the file. */
const rows = (name = 'Roles') => [...screen.getByRole('region', { name }).querySelectorAll<HTMLElement>('[data-setting]')].map((element) => element.dataset.setting);
const kind = () => screen.getByRole('button', { name: /^Kind: / });
const picker = () => screen.getByRole('button', { name: /^Role: / });
const optionNames = () => screen.getAllByRole('option').map((option) => option.querySelector('span span')?.textContent);
function choose(name: string) {
  fireEvent.click(picker());
  fireEvent.click(screen.getByRole('option', { name: new RegExp(`^${name}`) }));
}
function colleagueWrites(text: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Somebody else' }), { target: { value: BASED + text } });
}
const nameField = () => screen.getByRole('textbox', { name: /name/i });
const typeName = (name: string) => fireEvent.change(nameField(), { target: { value: name } });
const enter = () => fireEvent.submit(nameField());
function setSize(key: string, size: string) {
  const field = within(screen.getByRole('region', { name: 'Roles' })).getByRole('spinbutton', { name: `Roles, ${key}, size` });
  fireEvent.change(field, { target: { value: size } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

describe('the roles of a theme', () => {
  it('are shown one at a time, first one that the theme changes, with only what it sets', () => {
    open(TWO_ROLES);
    expect(picker()).toHaveAccessibleName('Role: brand');
    expect(rows()).toEqual(['role.brand.font-color']);
    expect(roles().getByText('[.brand]#text#')).toBeInTheDocument();
  });

  it('are in one list, each once, by where they come from', () => {
    open('role_lead_font_color: 1A4E8A\nrole:\n  Zebra:\n    font-color: CC0000\n  brand:\n    font-color: 1A4E8A\n  lead:\n    font-size: 14\n');
    fireEvent.click(picker());
    expect(within(screen.getByRole('group', { name: 'In this theme (3)' })).getAllByRole('option').map((option) => option.querySelector('span span')?.textContent)).toEqual(['brand', 'lead', 'Zebra']);
    expect(screen.getByRole('group', { name: /^From the default theme/ })).toBeInTheDocument();
    expect(optionNames().filter((name) => name === 'lead')).toHaveLength(1);
  });

  it('show the common settings as well once a role is chosen, and the rest on request', () => {
    open(TWO_ROLES);
    choose('warning');
    expect(rows()).toEqual(['role.warning.font-size', 'role.warning.font-color', 'role.warning.font-style', 'role.warning.background-color']);
    press(/^More settings/, roles());
    expect(rows()).toContain('role.warning.border-radius');
    expect(roles().getByRole('group', { name: 'Border' })).toBeInTheDocument();
  });

  it('can get a value that no theme sets yet', () => {
    open(TWO_ROLES);
    choose('warning');
    setSize('warning', '14');
    expect(file()).toContain('  warning:\n    font-color: CC0000\n    font-size: 14\n');
    expect(picker()).toHaveAccessibleName('Role: warning');
  });

  it('are not listed with the own settings of a theme that changes none, but with all settings', () => {
    open('base:\n  font-size: 12\n');
    expect(screen.queryByRole('region', { name: 'Roles' })).not.toBeInTheDocument();
    showAll();
    expect(roles().getByRole('button', { name: /^Role: / })).toBeInTheDocument();
  });

  it('look in the list as in the PDF', () => {
    open('role:\n  brand:\n    font-color: 1A4E8A\n    background-color: [0, 0, 100, 0]\n    font-style: bold_italic\n    text-decoration: underline\n    text-transform: uppercase\n');
    fireEvent.click(picker());
    expect(within(screen.getByRole('option', { name: 'brand' })).getByText('Sample')).toHaveStyle({ color: '#1A4E8A', backgroundColor: '#FFFF00', fontWeight: 'bold', fontStyle: 'italic', textDecorationLine: 'underline', textTransform: 'uppercase' });
  });

  it('look so on the colour of the page, and go by their picture when they have no colour', () => {
    open(`page:\n  background-color: 102030\nadmonition:\n  icon:\n    exercise:\n      stroke-color: AA5500\n${TWO_ROLES}`);
    fireEvent.click(picker());
    expect(screen.getByRole('option', { name: /^brand/ }).querySelector('.rounded.border')).toHaveStyle({ color: 'rgb(26, 78, 138)', backgroundColor: 'rgb(16, 32, 48)' });
    fireEvent.click(picker());
    showAll();
    press('One kind');
    fireEvent.click(kind());
    expect(screen.getByRole('option', { name: /^exercise/ }).querySelector('.rounded.border')).toHaveStyle({ color: 'rgb(170, 85, 0)' });
  });

  it('stay on the one the member is at while a colleague adds and removes others', () => {
    open(TWO_ROLES);
    fireEvent.focus(roles().getByRole('textbox', { name: 'Roles, brand, colour, code' }));
    colleagueWrites(`role:\n  alpha:\n    font-size: 9\n  brand:\n    font-color: 1A4E8A\n`);
    expect(picker()).toHaveAccessibleName('Role: brand');
    colleagueWrites('role:\n  alpha:\n    font-size: 9\n');
    expect(picker()).toHaveAccessibleName('Role: brand');
    expect(rows()).toContain('role.brand.font-color');
    // The member has moved on.
    fireEvent.focus(picker());
    expect(picker()).toHaveAccessibleName('Role: alpha');
  });

  it('point out a block that a later one replaces', () => {
    const onShowInYaml = jest.fn();
    open('role:\n  warning:\n    border-width: 1\n  warning:\n    font-color: CC0000\n', { onShowInYaml });
    expect(roles().getByText(/Line 3 begins another block for this role, which the PDF does not use/)).toBeInTheDocument();
    press('Show line 3', roles());
    expect(onShowInYaml).toHaveBeenCalledWith(3);
  });

  it('are listed with a warning when the PDF cannot use their name, and can be renamed', () => {
    open('role:\n  my_role:\n    font-color: CC0000\n');
    expect(roles().getByText(/The PDF ignores this role\. The PDF cannot use an underscore/)).toBeInTheDocument();
    fireEvent.click(picker());
    expect(screen.getByRole('option', { name: /^my_role/ })).toHaveTextContent('Use a hyphen');
    fireEvent.click(screen.getByRole('option', { name: /^my_role/ }));
    press('Rename my_role');
    typeName('my-role');
    enter();
    expect(file()).toBe('role:\n  my-role:\n    font-color: CC0000\n');
    expect(picker()).toHaveAccessibleName('Role: my-role');
  });
});

describe('a new role', () => {
  it('gets its name at the heading of the group, and is in the file with its first value', () => {
    open(TWO_ROLES);
    press('Add role');
    expect(nameField()).toHaveFocus();
    typeName('note-small');
    expect(roles().getByText('[.note-small]#text#')).toBeInTheDocument();
    enter();
    expect(file()).toBe(TWO_ROLES);
    expect(picker()).toHaveAccessibleName('Role: note-small');
    expect(picker()).toHaveFocus();
    expect(rows()).toContain('role.note-small.font-size');
    fireEvent.click(picker());
    expect(within(screen.getByRole('group', { name: 'Not in the file (1)' })).getByRole('option')).toHaveTextContent('note-small');
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search roles' }), { key: 'Escape' });
    setSize('note-small', '8');
    expect(file()).toBe(`${TWO_ROLES}  note-small:\n    font-size: 8\n`);
    expect(rows()).toContain('role.note-small.font-color');
  });

  it('opens a closed group', () => {
    open(TWO_ROLES);
    press('Roles', roles());
    expect(roles().queryByRole('button', { name: /^Role: / })).not.toBeInTheDocument();
    press('Add role');
    expect(nameField()).toBeInTheDocument();
  });

  it.each([
    ['one of this theme', 'Brand', 'This theme already has it.'],
    ['one of its parent', 'lead', 'It is in the list already. Choose it there to change it.'],
    ['an underscore', 'my_role', 'The PDF cannot use an underscore in this name. Use a hyphen.'],
    ['a space', 'my role', 'Use up to 64 letters, digits and hyphens, and start with a letter.'],
  ])('is refused with the reason while it is typed: %s', (_, name, reason) => {
    open(TWO_ROLES);
    press('Add role');
    expect(tooltipOf(screen.getByRole('button', { name: 'Add' }))).toBe('Type a name first');
    typeName(name);
    expect(nameField()).toBeInvalid();
    expect(roles().getByText(reason)).toBeInTheDocument();
    enter();
    expect(nameField()).toBeInTheDocument();
  });

  it('is given up with Escape or Cancel, and the focus goes back', () => {
    open(TWO_ROLES);
    press('Add role');
    fireEvent.keyDown(nameField(), { key: 'a' });
    expect(nameField()).toHaveFocus();
    fireEvent.keyDown(nameField(), { key: 'Escape', isComposing: true });
    expect(nameField()).toBeInTheDocument();
    fireEvent.keyDown(nameField(), { key: 'Escape' });
    expect(picker()).toHaveFocus();
    press('Add role');
    press('Cancel');
    expect(picker()).toHaveAccessibleName('Role: brand');
  });

  it('is not added once the member may not change the theme any more', async () => {
    const { rerender } = open(TWO_ROLES);
    press('Add role');
    typeName('extra');
    rerender(<EditableDesign start="" disabledReason="You can view this theme." />);
    expect(screen.getByRole('button', { name: 'Add' })).toHaveAttribute('aria-disabled', 'true');
    enter();
    expect(file()).toBe(TWO_ROLES);
    expect(nameField()).toHaveValue('extra');
  });

  it('can be the first of a theme that is based on nothing', () => {
    render(<EditableDesign start={'page:\n  size: A4\n'} />);
    showAll();
    expect(roles().getByText('No theme has a role yet.')).toBeInTheDocument();
    press('Add role');
    fireEvent.keyDown(nameField(), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Add role' })).toHaveFocus();
    press('Add role');
    typeName('brand');
    enter();
    expect(picker()).toHaveAccessibleName('Role: brand');
  });
});

describe('the name of a role', () => {
  it('is changed everywhere in the file, with what does not change', () => {
    open(`${TWO_ROLES}link:\n  font-color: $role-warning-font-color\n`);
    choose('warning');
    press('Rename warning');
    expect(nameField()).toHaveValue('warning');
    expect(roles().getByText(/Documents and themes based on this one keep the old name/)).toBeInTheDocument();
    typeName('danger');
    enter();
    expect(file()).toBe(`${TWO_ROLES.replace('warning', 'danger')}link:\n  font-color: $role-danger-font-color\n`);
    expect(picker()).toHaveAccessibleName('Role: danger');
    expect(screen.getAllByRole('status').some((status) => status.textContent?.includes('warning is now danger. Undo brings the old name back.'))).toBe(true);
    // As an undo does.
    colleagueWrites(TWO_ROLES);
    expect(picker()).toHaveAccessibleName('Role: warning');
  });

  it('leaves nothing of the old name in the list, also when the role was added just before', () => {
    open(TWO_ROLES);
    press('Add role');
    typeName('house');
    enter();
    const added = `${TWO_ROLES}  house:\n    font-color: 112233\n`;
    colleagueWrites(added);
    press('Rename house');
    typeName('home');
    enter();
    expect(file()).toBe(added.replace('house', 'home'));
    fireEvent.click(picker());
    expect(screen.getByRole('option', { name: /^home/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /^house/ })).not.toBeInTheDocument();
  });

  it('stays when it is entered unchanged', () => {
    open(TWO_ROLES);
    press('Rename brand');
    enter();
    expect(file()).toBe(TWO_ROLES);
    expect(screen.queryByRole('textbox', { name: /name/i })).not.toBeInTheDocument();
  });

  it('is not changed when a calculation could not name the new one, and the line is said', () => {
    open(`${TWO_ROLES}link:\n  font-color: $role-brand-font-color\n`);
    press('Rename brand');
    typeName('our-brand');
    enter();
    expect(roles().getByRole('alert')).toHaveTextContent('line 8');
    typeName('house');
    expect(roles().queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is not given to another role when a colleague has removed this one', () => {
    open(TWO_ROLES);
    press('Rename brand');
    colleagueWrites('role:\n  warning:\n    font-color: CC0000\n');
    typeName('house');
    expect(roles().getByText('This theme does not have brand any more.')).toBeInTheDocument();
    enter();
    expect(file()).toBe('role:\n  warning:\n    font-color: CC0000\n');
  });

  it('belongs to the parent for a role that comes from it', () => {
    open(TWO_ROLES);
    choose('lead');
    expect(tooltipOf(screen.getByRole('button', { name: 'Rename lead' }))).toBe('This role comes from the default theme, which gives it its name');
    expect(tooltipOf(screen.getByRole('button', { name: 'Remove lead' }))).toBe('This role comes from the default theme, and this theme changes nothing of it');
  });
});

describe('removing a role', () => {
  it('takes everything of it out of the file, and says how to get it back', () => {
    open(TWO_ROLES);
    press('Remove brand');
    expect(file()).toBe('role:\n  warning:\n    font-color: CC0000\n');
    expect(picker()).toHaveAccessibleName('Role: warning');
    expect(picker()).toHaveFocus();
    expect(screen.getAllByRole('status').some((status) => status.textContent?.includes('brand is removed. Undo brings it back.'))).toBe(true);
  });

  it('takes only one with a double press', () => {
    open(TWO_ROLES);
    press('Remove brand');
    fireEvent.click(screen.getByRole('button', { name: 'Remove warning' }), { detail: 2 });
    expect(file()).toBe('role:\n  warning:\n    font-color: CC0000\n');
  });

  it('is refused while a calculation needs it', () => {
    open(`${TWO_ROLES}link:\n  font-color: $role-brand-font-color\n`);
    press('Remove brand');
    expect(roles().getByRole('alert')).toHaveTextContent('line 8');
    choose('warning');
    expect(roles().queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is a reset for one that the parent has too', () => {
    open('role:\n  lead:\n    font-color: 1A4E8A\n');
    expect(screen.queryByRole('button', { name: 'Remove lead' })).not.toBeInTheDocument();
    choose('lead');
    press('Reset lead');
    expect(file()).toBe('');
    expect(picker()).toHaveAccessibleName('Role: lead');
  });

  it('has nothing to do for a new one without a value', () => {
    open(TWO_ROLES);
    press('Add role');
    typeName('house');
    enter();
    expect(tooltipOf(screen.getByRole('button', { name: 'Remove house' }))).toBe('It is not in the file yet');
    expect(tooltipOf(screen.getByRole('button', { name: 'Rename house' }))).toBe('It is not in the file yet');
  });

  it('is not offered to a member who may not change the theme', () => {
    open(TWO_ROLES, { disabledReason: 'You can read this theme but not change it.' });
    for (const name of ['Add role', 'Rename brand', 'Remove brand']) expect(tooltipOf(screen.getByRole('button', { name }))).toBe('You can read this theme but not change it.');
  });
});

describe('kinds of admonitions', () => {
  it('are the part “One kind” of their group, with those that every document has', () => {
    open();
    showAll();
    press('One kind', group('Admonitions'));
    expect(kind()).toHaveAccessibleName('Kind: caution');
    fireEvent.click(kind());
    expect(within(screen.getByRole('group', { name: 'In every document (5)' })).getAllByRole('option')).toHaveLength(5);
    fireEvent.click(screen.getByRole('option', { name: 'tip' }));
    expect(rows('Admonitions')).toContain('admonition.icon.tip.stroke-color');
    expect(tooltipOf(screen.getByRole('button', { name: 'Rename tip' }))).toBe('Every document has this kind under this name');
  });

  it('take a new one from any part, with an underscore in its name and not a hyphen', () => {
    open('admonition:\n  background-color: EEEEEE\n');
    press('Add admonition');
    expect(screen.getByText(/Documents need an extension that adds this kind/)).toBeInTheDocument();
    typeName('house-rule');
    expect(screen.getByText('The PDF cannot use a hyphen in this name. Use an underscore.')).toBeInTheDocument();
    typeName('house_rule');
    enter();
    expect(kind()).toHaveAccessibleName('Kind: house_rule');
  });

  it('go back to what every document has when the theme sets something for one of those', () => {
    open('admonition:\n  label:\n    tip:\n      font-color: 0B7285\n');
    expect(kind()).toHaveAccessibleName('Kind: tip');
    press('Reset tip');
    expect(file()).toBe('');
  });
});
