import * as sandbox from '@/lib/asciidoc/sandbox-path';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EditableDesign } from '../../../helpers/editable-design';
import { openOptions } from '../../../helpers/select';
import { tooltipOf } from '../../../helpers/tooltip';

// They draw many settings at once, which takes several seconds on the shared computers of CI.
jest.setTimeout(60_000);

const HOUSE = 'extends: default\nbase:\n  font-size: 14\nlink:\n  font-color: 0B7285\n';

function open(start: string, properties: Partial<React.ComponentProps<typeof EditableDesign>> = {}) {
  return render(<EditableDesign start={start} files={{ 'house-theme.yml': HOUSE }} {...properties} />);
}
const file = () => screen.getByTestId('file').textContent;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const basedOn = () => screen.getByRole('combobox', { name: 'Based on' });
const dialog = () => within(screen.getByRole('dialog'));
const optionCalled = (label: string) => openOptions(basedOn()).find(({ textContent }) => textContent?.startsWith(label));
function choose(label: string) {
  fireEvent.keyDown(optionCalled(label) ?? basedOn(), { key: 'Enter' });
}
const list = (name: string) => screen.getByRole('button', { name });
const names = () => screen.getAllByRole('checkbox').map((box) => box.closest('label')?.textContent);
const typeAsColleague = (text: string) => fireEvent.change(screen.getByLabelText('Somebody else'), { target: { value: text } });

describe('the theme that this one is based on', () => {
  it('shows what another one changes before it is chosen', async () => {
    open('extends: default\nbase:\n  font-size: 12\n');
    expect(basedOn()).toHaveTextContent('Default theme');
    choose('house-theme.yml');
    expect(file()).toBe('extends: default\nbase:\n  font-size: 12\n');
    expect(dialog().getByRole('status')).toHaveTextContent('2 values change in the PDF. What this theme sets itself stays as it is.');
    expect(dialog().getByRole('row', { name: 'Links › Colour 428BCA 0B7285' })).toBeInTheDocument();
    press('Base it on this');
    expect(file()).toBe("extends: './house-theme.yml'\nbase:\n  font-size: 12\n");
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(basedOn()).toHaveTextContent('house-theme.yml');
  });

  it.each(['ArrowDown', 'End', 'h'])('opens the list for the key %s on the closed box, and asks nothing yet', (key) => {
    open('extends: default\n');
    fireEvent.keyDown(basedOn(), { key });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says before it is chosen that the PDF will not find its fonts from here', () => {
    const files = { 'themes/house-theme.yml': 'extends: default\nfont:\n  catalog:\n    merge: true\n    House:\n      normal: House.ttf\n      bold: House.ttf\n      italic: House.ttf\n      bold_italic: House.ttf\nbase:\n  font-family: House\n' };
    open('extends: default\n', { files, projectPaths: [...Object.keys(files), 'themes/House.ttf'] });
    choose('house-theme.yml');
    expect(dialog().getByText(/^House\.ttf is not found from the folder of this theme.*into one folder/)).toBeInTheDocument();
  });

  it('names a font that no text has as well, since the PDF loads it, and none that is found', () => {
    const files = { 'house-theme.yml': 'extends: default\nfont:\n  catalog:\n    merge: true\n    House: House.ttf\n    Spare: Spare.ttf\nbase:\n  font-family: House\n' };
    open('extends: default\n', { files, projectPaths: [...Object.keys(files), 'House.ttf'] });
    choose('house-theme.yml');
    expect(dialog().getByText('Spare.ttf is not in the project. The PDF cannot be made without it.')).toBeInTheDocument();
  });

  it('says that moving the themes together helps, also for a font after many that are nowhere', () => {
    const fonts = Array.from({ length: 400 }, (_, index) => `    F${index}: ${index}.ttf\n`).join('');
    const files = { 'themes/house-theme.yml': `extends: default\nfont:\n  catalog:\n    merge: true\n${fonts}    Last: last.ttf\n` };
    open('extends: default\n', { files, projectPaths: [...Object.keys(files), 'themes/last.ttf'] });
    choose('house-theme.yml');
    expect(dialog().getByText(/^last\.ttf is not found from the folder of this theme.*into one folder/)).toBeInTheDocument();
    expect(dialog().getByText('380 more font files are not found.')).toBeInTheDocument();
  });

  it('looks for and names only the first of very many fonts, and each folder once', () => {
    const lookUps = jest.spyOn(sandbox, 'resolveSandboxedPath');
    try {
      const fonts = Array.from({ length: 60 }, (_, index) => `    F${index}: lost/${index}.ttf\n`).join('');
      const files = { 'house-theme.yml': `extends: [${'./x.yml, '.repeat(300)}default]\nfont:\n  catalog:\n    merge: true\n${fonts}`, 'x.yml': 'base: {}\n' };
      open('extends: default\n', { files, projectPaths: Object.keys(files) });
      choose('house-theme.yml');
      expect(dialog().getByText(/^lost\/0\.ttf, .*lost\/19\.ttf are not in the project/)).toBeInTheDocument();
      expect(dialog().getByText('40 more font files are not found.')).toBeInTheDocument();
      expect(lookUps.mock.calls.filter(([, target]) => target === 'lost/0.ttf').length).toBeLessThan(50);
    } finally {
      lookUps.mockRestore();
    }
  });

  it('stops looking when the paths are far too long, and still says how many are missing', () => {
    const lookUps = jest.spyOn(sandbox, 'resolveSandboxedPath');
    try {
      const fonts = Array.from({ length: 3000 }, (_, index) => `    F${index}: $long/${index}.ttf\n`).join('');
      const parents = Array.from({ length: 9 }, (_, index) => `p${index}/x.yml`);
      const files = { ...Object.fromEntries(parents.map((path) => [path, 'base: {}\n'])), 'house-theme.yml': `extends: [${parents.map((path) => `./${path}`).join(', ')}]\nlong: ${'a'.repeat(4000)}\nfont:\n  catalog:\n${fonts}` };
      open('extends: default\n', { files, projectPaths: Object.keys(files) });
      choose('house-theme.yml');
      expect(dialog().getByText(/more font files are not found\.$/)).toBeInTheDocument();
      const lookedUp = lookUps.mock.calls.filter(([from, target]) => from === 'p0/x.yml' && target.endsWith('.ttf')).length;
      expect(lookedUp).toBeGreaterThan(0);
      expect(lookedUp).toBeLessThan(2000);
    } finally {
      lookUps.mockRestore();
    }
  });

  it('does not blame the chosen theme for a font that this one lacks itself', () => {
    open('extends: default\nfont:\n  catalog:\n    merge: true\n    Brand: brand.ttf\n', { projectPaths: ['house-theme.yml'] });
    choose('house-theme.yml');
    expect(dialog().getByText('brand.ttf is not in the project. The PDF cannot be made without it.')).toBeInTheDocument();
    expect(dialog().queryByText(/into one folder/)).not.toBeInTheDocument();
  });

  it('refuses one at which the PDF stops, and shows no values for it', () => {
    open('extends: default\n', { files: { 'house-theme.yml': 'v: true\nz: -$v\n' } });
    choose('house-theme.yml');
    expect(dialog().getByRole('alert')).toHaveTextContent('house-theme.yml has a value at which the PDF stops, in line 2. With it, the PDF would use the default theme and nothing from this one.');
    expect(dialog().queryByRole('row')).not.toBeInTheDocument();
    expect(list('Base it on this')).toHaveAttribute('aria-disabled', 'true');
  });

  it('counts from the default theme while the PDF stops at the present one', () => {
    open('extends: ./house-theme.yml\n', { files: { 'house-theme.yml': 'v: true\nz: -$v\n' } });
    expect(screen.getByText(/Until that is corrected, the PDF uses the default theme/)).toBeInTheDocument();
    choose('Default theme');
    expect(dialog().getByRole('status')).toHaveTextContent('Nothing in the PDF changes.');
    expect(dialog().getByText(/At present the PDF uses the default theme and nothing from this one/)).toBeInTheDocument();
  });

  it('does not say that nothing changes when only the fonts for other characters do', () => {
    open('extends: default\n');
    choose('Default theme with more characters');
    expect(dialog().getByRole('status')).toHaveTextContent('No value changes in the PDF, but some text gets another font.');
  });

  it('changes nothing when the member cancels', () => {
    open('extends: default\n');
    choose('house-theme.yml');
    press('Cancel');
    expect(file()).toBe('extends: default\n');
  });

  it('cannot be a theme that the PDF could not use, and says why', () => {
    open('extends: default\n', { files: { 'broken.yml': 'base: [\n' } });
    choose('broken.yml');
    expect(dialog().getByRole('alert')).toHaveTextContent(/broken\.yml cannot be read because of a mistake.*nothing from this one/);
    expect(dialog().getByRole('button', { name: 'Base it on this' })).toHaveAttribute('aria-disabled', 'true');
  });

  describe('that is only too large to be shown here', () => {
    const LARGE = `extends: default\n# ${'x'.repeat(300 * 1024)}\n`;
    const TOO_LARGE = 'This theme and those it is based on are too large together to be shown here. The PDF can still use them.';

    it('can be chosen, and nothing is claimed about what changes', () => {
      open(LARGE, { files: { 'house-theme.yml': LARGE } });
      choose('house-theme.yml');
      expect(dialog().getByText(`${TOO_LARGE} What changes is not known here. What this theme sets itself stays as it is.`)).toBeInTheDocument();
      expect(dialog().queryByRole('alert')).not.toBeInTheDocument();
      expect(dialog().queryByRole('row')).not.toBeInTheDocument();
      press('Base it on this');
      expect(file()).toContain("extends: './house-theme.yml'\n");
    });

    it('is not called a mistake while this theme is based on it, and can be left', () => {
      open(LARGE.replace('default', './house-theme.yml'), { files: { 'house-theme.yml': LARGE } });
      expect(screen.getByText(TOO_LARGE)).toBeInTheDocument();
      expect(screen.queryByText(/the PDF uses the default theme/)).not.toBeInTheDocument();
      choose('Default theme');
      expect(dialog().getByText(/^Not every theme that this one is based on at present can be shown here/)).toBeInTheDocument();
      expect(dialog().queryByText(/At present the PDF uses the default theme/)).not.toBeInTheDocument();
      press('Base it on this');
      expect(file()).toContain('extends: default\n');
    });
  });

  it('says that one theme replaces several', () => {
    open('extends: [default, ./house-theme.yml]\n');
    expect(basedOn()).toHaveTextContent('Default theme, then house-theme.yml');
    choose('Default theme');
    expect(dialog().getByText(/based on 2 others: Default theme, then house-theme\.yml\. This one replaces them all/)).toBeInTheDocument();
    press('Base it on this');
    expect(file()).toBe('extends: default\n');
  });

  it('explains a missing parent, and offers others', () => {
    open('extends: ./gone.yml\nbase:\n  font-size: 17\n');
    expect(screen.getByText(/gone\.yml is not in this project\. Until that is corrected, the PDF uses the default theme and nothing from this one/)).toBeInTheDocument();
    expect(basedOn()).toHaveTextContent('gone.yml');
    choose('Default theme');
    expect(dialog().getByText(/At present the PDF uses the default theme/)).toBeInTheDocument();
    expect(dialog().getByRole('row', { name: /Text › Size 10\.5.* 17/ })).toBeInTheDocument();
  });

  it('does not call a parent missing that has only not been loaded, nor say what another one changes', () => {
    open('extends: ./later.yml\nbase:\n  font-size: 17\n', { projectPaths: ['later.yml', 'house-theme.yml', 'half.yml'], files: { 'house-theme.yml': HOUSE, 'half.yml': 'extends: ./later.yml\n' } });
    expect(screen.queryByText(/is not in this project/)).not.toBeInTheDocument();
    expect(screen.getByText(/later\.yml has not been loaded yet.*tried again by itself/)).toBeInTheDocument();
    choose('house-theme.yml');
    expect(dialog().getByText(/later\.yml has not been loaded yet, so it cannot be shown here what changes/)).toBeInTheDocument();
    expect(dialog().queryByRole('status')).not.toBeInTheDocument();
    expect(dialog().queryByText(/At present the PDF uses the default theme/)).not.toBeInTheDocument();
    press('Base it on this');
    expect(file()).toContain("extends: './house-theme.yml'");
  });

  it('cannot be one whose own parent has not been loaded, for as long as that lasts', () => {
    open('extends: default\n', { projectPaths: ['later.yml', 'half.yml'], files: { 'half.yml': 'extends: ./later.yml\n' } });
    choose('half.yml');
    expect(dialog().getByRole('alert')).toHaveTextContent('later.yml has not been loaded yet. It is tried again by itself.');
    expect(list('Base it on this')).toHaveAttribute('aria-disabled', 'true');
  });

  it('is refused only until another one is chosen', () => {
    const effective = { current: false };
    open('extends: default\n', { files: { 'house-theme.yml': HOUSE, 'other-theme.yml': HOUSE }, refuses: () => !effective.current });
    choose('house-theme.yml');
    press('Base it on this');
    expect(dialog().getByRole('alert')).toBeInTheDocument();
    fireEvent.keyDown(openOptions(dialog().getByRole('combobox', { name: 'Based on' })).find(({ textContent }) => textContent?.startsWith('other-theme.yml')) ?? basedOn(), { key: 'Enter' });
    expect(dialog().queryByRole('alert')).not.toBeInTheDocument();
    effective.current = true;
    press('Base it on this');
    expect(file()).toContain('other-theme.yml');
  });

  it('explains two themes that are based on each other', () => {
    open('extends: ./house-theme.yml\nbase:\n  font-size: 17\n', { files: { 'house-theme.yml': 'extends: ./my-theme.yml\nlink:\n  font-color: 0B7285\n', 'my-theme.yml': 'extends: ./house-theme.yml\n' } });
    expect(screen.getByText(/house-theme\.yml is based on this theme as well\. The PDF reads each theme once/)).toBeInTheDocument();
  });

  it('can be one that is based on this theme as well, which is said before', () => {
    open('extends: default\n', { files: { 'house-theme.yml': 'extends: ./my-theme.yml\nlink:\n  font-color: 0B7285\n' } });
    choose('house-theme.yml');
    expect(dialog().getByText('house-theme.yml is based on this theme as well. The PDF then reads each of them once.')).toBeInTheDocument();
    expect(dialog().getByRole('status')).toHaveTextContent(/values change in the PDF/);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(file()).toBe('extends: default\n');
  });

  it('is changed only by a file that can still be written when the member decides', () => {
    open('extends: default\n', { files: { 'house-theme.yml': 'extends: default\nlink:\n  font-color: bananas\n' } });
    choose('house-theme.yml');
    expect(dialog().getByRole('row', { name: /Links › Colour 428BCA bananas/ })).toHaveTextContent('The PDF does not accept this then');
  });

  it('offers the default theme to a full copy that is based on none', () => {
    open('base:\n  font-size: 10.5\n');
    expect(screen.getByText(/based on no other, so every value in it counts as its own/)).toBeInTheDocument();
    press('Base it on the default theme');
    press('Base it on this');
    expect(file()).toBe('extends: default\nbase:\n  font-size: 10.5\n');
    expect(screen.getByRole('button', { name: '1 value equal to the default theme' })).toBeInTheDocument();
  });

  it('cannot be decided once the member may not change the theme any more', () => {
    const { rerender } = open('extends: default\n');
    choose('house-theme.yml');
    rerender(<EditableDesign start="" files={{ 'house-theme.yml': HOUSE }} disabledReason="You can view this theme." />);
    press('Base it on this');
    expect(file()).toBe('extends: default\n');
  });

  it('cannot be changed by a viewer', async () => {
    open('base:\n  font-size: 12\n', { disabledReason: 'You can view this theme.' });
    expect(basedOn()).toHaveAttribute('aria-disabled', 'true');
    expect(await tooltipOf(basedOn())).toBe('You can view this theme.');
    expect(screen.queryByRole('button', { name: 'Base it on the default theme' })).not.toBeInTheDocument();
  });

  it('says why when a colleague made the file unreadable meanwhile', () => {
    open('extends: default\n');
    choose('house-theme.yml');
    typeAsColleague('base: [\n');
    press('Base it on this');
    expect(dialog().getByRole('alert')).toBeInTheDocument();
    expect(file()).toBe('base: [\n');
  });
});

function letOneFollow() {
  press('1 value equal to house-theme.yml');
  press('Select all');
  press('Let 1 follow');
}

describe('equal values from which others are calculated', () => {
  /** What looks the same as 14, and makes a difference once it is multiplied. */
  const NEARLY = 'extends: ./house-theme.yml\nbase:\n  font-size: 14.00004\nheading:\n  h1-font-size: $base_font_size * 10000\n';
  it('follow only after the member has seen what would change', () => {
    open(NEARLY);
    letOneFollow();
    expect(file()).toBe(NEARLY);
    expect(screen.getByRole('dialog', { name: 'Let 1 value follow?' })).toHaveTextContent('1 value changes in the PDF. Others in this theme are calculated from them.');
    expect(dialog().getByRole('row', { name: /Level 1 › Size 140000\.4 pt 140000 pt/ })).toBeInTheDocument();
    press('Let them follow');
    expect(file()).not.toContain('14.00004');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stay when the member may no longer change the theme', () => {
    const { rerender } = open(NEARLY);
    letOneFollow();
    rerender(<EditableDesign start={NEARLY} files={{ 'house-theme.yml': HOUSE }} disabledReason="You can view this theme." />);
    expect(list('Let them follow')).toHaveAttribute('aria-disabled', 'true');
    press('Let them follow');
    expect(file()).toBe(NEARLY);
  });

  it('stay when the member cancels', () => {
    open(NEARLY);
    letOneFollow();
    press('Cancel');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    press('Let 1 follow');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(file()).toBe(NEARLY);
  });

  it('leave out one that a colleague changes while the member reads what would change', () => {
    const both = `${NEARLY}link:\n  font-color: 0B7285\n`;
    open(both);
    press('2 values equal to house-theme.yml');
    press('Select all');
    press('Let 2 follow');
    typeAsColleague(both.replace('0B7285', 'FF0000').replace('10000', '20000'));
    expect(screen.getByRole('dialog', { name: 'Let 1 value follow?' })).toBeInTheDocument();
    expect(dialog().getByRole('row', { name: /Level 1 › Size 280000\.8 pt 280000 pt/ })).toBeInTheDocument();
    press('Let them follow');
    expect(file()).not.toContain('14.00004');
    expect(file()).toContain('font-color: FF0000');
  });

  it('are not asked about again by themselves once a colleague has changed them', () => {
    const both = `${NEARLY}link:\n  font-color: 0B7285\n`;
    open(both);
    press('2 values equal to house-theme.yml');
    fireEvent.click(screen.getByRole('checkbox', { name: /Text › Size/ }));
    press('Let 1 follow');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    typeAsColleague(both.replace('14.00004', '12'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Somebody changed what was to follow, so nothing was done.');
    typeAsColleague(both);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('are asked about no more when a colleague changed them all', () => {
    const both = `${NEARLY}link:\n  font-color: 0B7285\n`;
    open(both);
    press('2 values equal to house-theme.yml');
    fireEvent.click(screen.getByRole('checkbox', { name: /^Text › Size/ }));
    press('Let 1 follow');
    typeAsColleague(both.replace('14.00004', '15'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(file()).toContain('font-size: 15');
  });

  it('stay when a colleague has shared one of them meanwhile', () => {
    open(NEARLY);
    letOneFollow();
    const shared = `${NEARLY.replace('14.00004', '&size 14.00004')}  h2-font-size: *size\n`;
    typeAsColleague(shared);
    press('Let them follow');
    expect(screen.getByRole('alert')).toHaveTextContent('Line 3 sets this together with other settings');
    expect(file()).toBe(shared);
  });

  it('stay when no other theme has a value to calculate with', () => {
    const none = 'heading:\n  font-color: FF0000\n  h2-font-color: FF0000\n  h3-font-color: $heading_h2_font_color\n';
    open(none);
    press(/values? equal to/);
    fireEvent.click(screen.getByRole('checkbox', { name: /Level 2 › Colour/ }));
    press('Let 1 follow');
    expect(screen.getByRole('alert')).toHaveTextContent('The value is used for a calculation in line 4. Change that first.');
    expect(file()).toBe(none);
  });
});

describe('values equal to those of the parent', () => {
  const EQUAL = 'extends: ./house-theme.yml\nbase:\n  font-size: 14\n  align: center\nlink:\n  font-color: 0B7285\n';

  it('are counted, and listed on request', () => {
    open(EQUAL);
    expect(list('2 values equal to house-theme.yml')).toHaveAttribute('aria-expanded', 'false');
    press('2 values equal to house-theme.yml');
    expect(names()).toEqual([expect.stringMatching(/^Text › Size14/), 'Links › Colour0B7285']);
    expect(screen.getByText(/stay as they are, even when house-theme\.yml changes/)).toBeInTheDocument();
  });

  it('follow the parent when the member says so, and the others stay', () => {
    open(EQUAL);
    press('2 values equal to house-theme.yml');
    expect(list('Let them follow')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('checkbox', { name: /^Links › Colour/ }));
    press('Let 1 follow');
    expect(file()).toBe('extends: ./house-theme.yml\nbase:\n  font-size: 14\n  align: center\n');
    expect(screen.getByText('1 value now follows house-theme.yml.')).toBeInTheDocument();
    expect(list('1 value equal to house-theme.yml')).toBeInTheDocument();
  });

  it('can all be chosen at once', () => {
    open(EQUAL);
    press('2 values equal to house-theme.yml');
    press('Select all');
    press('Select none');
    expect(list('Let them follow')).toBeInTheDocument();
    press('Select all');
    press('Let 2 follow');
    expect(file()).toBe('extends: ./house-theme.yml\nbase:\n  align: center\n');
    expect(screen.queryByRole('button', { name: /equal to/ })).not.toBeInTheDocument();
  });

  it('say why they cannot follow when another value is written from one of them', () => {
    const shared = 'extends: ./house-theme.yml\nbase:\n  font-size: &size 14\nheading:\n  h1-font-size: *size\n';
    open(shared);
    press('1 value equal to house-theme.yml');
    press('Select all');
    press('Let 1 follow');
    expect(screen.getByRole('alert')).toHaveTextContent('Line 3 sets this together with other settings, which would change too.');
    expect(file()).toBe(shared);
  });

  it('are those of several themes in words for several', () => {
    open('extends: [default, ./house-theme.yml]\nbase:\n  font-size: 14\n');
    press(/^1 value equal to/);
    expect(screen.getByText(/stay as they are, even when the themes .* change\./)).toBeInTheDocument();
  });

  it('leave out one that a colleague changed after it was chosen', () => {
    open(EQUAL);
    press('2 values equal to house-theme.yml');
    press('Select all');
    typeAsColleague(EQUAL.replace('font-size: 14', 'font-size: 15'));
    press('Let 1 follow');
    expect(file()).toContain('font-size: 15');
    expect(file()).not.toContain('0B7285');
  });

  it('are those the PDF has by itself in a theme based on none', () => {
    open('base:\n  text-align: left\n');
    press('1 value equal to the built-in values');
    expect(screen.getByText(/stay as they are, even when the built-in values change\./)).toBeInTheDocument();
  });

  it('are not counted when the parent cannot be used', () => {
    open('extends: ./gone.yml\nbase:\n  font-size: 14\n');
    expect(screen.queryByRole('button', { name: /equal to/ })).not.toBeInTheDocument();
  });

  it('cannot be chosen by a viewer', () => {
    open(EQUAL, { disabledReason: 'You can view this theme.' });
    press('2 values equal to house-theme.yml');
    expect(screen.getAllByRole('checkbox')[0]).toBeDisabled();
  });
});
