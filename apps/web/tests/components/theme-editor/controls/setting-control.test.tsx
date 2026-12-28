import { act, fireEvent, render, screen } from '@testing-library/react';
import { effectiveSettings, readThemeSource, themeSettingFacts } from '@asciidocollab/shared/theme';
import { SettingControl } from '@/components/theme-editor/controls/setting-control';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { settingName } from '@/lib/theme-editing/setting-text';
import { EditableTheme } from '../../../helpers/editable-theme';

// They draw many settings at once, which takes several seconds on the shared computers of CI.
jest.setTimeout(60_000);

const BASED = 'extends: default\n';

function open(settingKey: string, own = '', properties: { inline?: boolean; disabledReason?: string } = {}) {
  return render(<EditableTheme settingKey={settingKey} start={BASED + own} {...properties} />);
}

/** What the file has besides its first line. */
const file = () => screen.getByTestId('file').textContent?.slice(BASED.length);

function type(field: HTMLElement, text: string) {
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

const field = (name: string | RegExp) => screen.getByRole('textbox', { name });
const amount = (name: string | RegExp) => screen.getByRole('spinbutton', { name });
const list = (name: string | RegExp) => screen.getByRole('combobox', { name });

const colleague = (own: string) => fireEvent.change(screen.getByLabelText('Somebody else'), { target: { value: BASED + own } });
const typed = (text: string) => fireEvent.change(amount('Text, size'), { target: { value: text } });
const leave = () => fireEvent.blur(amount('Text, size'));

describe('the control of a setting', () => {
  it('takes a colour as a code, in capitals or not and with or without a hash', () => {
    open('base.font-color', '# mine\nbase:\n  font-color: 333333 # grey\n');
    type(field('Text, colour, code'), '#1a4e8a');
    expect(file()).toBe('# mine\nbase:\n  font-color: 1a4e8a # grey\n');
    type(field('Text, colour, code'), '000');
    expect(file()).toBe("# mine\nbase:\n  font-color: '000' # grey\n");
  });

  it('refuses a colour the PDF would not accept, says why, and leaves the file alone', () => {
    open('base.font-color', 'base:\n  font-color: 333333\n');
    type(field('Text, colour, code'), 'bananas');
    expect(screen.getByRole('alert')).toHaveTextContent('“bananas” is not accepted here. Use a colour, such as 1A4E8A.');
    expect(field('Text, colour, code')).toHaveAccessibleDescription(/bananas/);
    expect(file()).toBe('base:\n  font-color: 333333\n');
    type(field('Text, colour, code'), '444444');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('forgets what was refused when somebody else changes the value', () => {
    open('base.font-size');
    type(amount('Text, size'), 'big');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Somebody else'), { target: { value: `${BASED}base:\n  font-size: 13\n` } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(amount('Text, size')).toHaveValue('13');
  });

  it('says why what was typed is refused, also when somebody else changed the value in between', () => {
    open('base.font-size', 'base:\n  font-size: 10\n');
    typed('abc');
    colleague('base:\n  font-size: 12\n');
    leave();
    expect(screen.getByRole('alert')).toHaveTextContent('“abc” is not accepted here.');
    expect(file()).toBe('base:\n  font-size: 12\n');
  });

  it.each(['ArrowUp', 'PageDown'])('keeps a calculation that is being typed when %s finds no number to step from', (key) => {
    open('base.font-size', 'base:\n  font-size: 12\n');
    typed('$base-line-height * 10');
    fireEvent.keyDown(amount('Text, size'), { key });
    fireEvent.keyUp(amount('Text, size'), { key });
    expect(amount('Text, size')).toHaveValue('$base-line-height * 10');
    expect(file()).toBe('base:\n  font-size: 12\n');
  });

  describe('while somebody else changes the same value', () => {
    it('keeps what is being typed, and asks before it replaces the new value', () => {
      open('base.font-size', 'base:\n  font-size: 12\n');
      typed('14');
      colleague('base:\n  font-size: 13\n');
      expect(amount('Text, size')).toHaveValue('14');
      leave();
      expect(file()).toBe('base:\n  font-size: 13\n');
      expect(amount('Text, size')).toHaveValue('13');
      expect(screen.getByRole('alert')).toHaveTextContent('This changed to 13 while you entered 14.');
      fireEvent.click(screen.getByRole('button', { name: 'Use 14' }));
      expect(file()).toBe('base:\n  font-size: 14\n');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('lets the member take the new value', () => {
      open('base.font-size', 'base:\n  font-size: 12\n');
      typed('14');
      colleague('base:\n  font-size: 13\n');
      leave();
      fireEvent.click(screen.getByRole('button', { name: 'Keep 13' }));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(file()).toBe('base:\n  font-size: 13\n');
    });

    it('says that the value was reset', () => {
      open('base.font-size', 'base:\n  font-size: 12\n');
      typed('14');
      colleague('');
      leave();
      expect(file()).toBe('');
      expect(screen.getByRole('alert')).toHaveTextContent('This was reset while you entered 14.');
      expect(screen.getByRole('button', { name: 'Keep it reset' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Use 14' }));
      expect(file()).toBe('base:\n  font-size: 14\n');
    });

    it('goes on asking while the new value is still being typed', () => {
      open('base.font-size', 'base:\n  font-size: 12\n');
      typed('14');
      colleague('base:\n  font-size: 1\n');
      leave();
      colleague('base:\n  font-size: 13\n');
      expect(screen.getByRole('alert')).toHaveTextContent('This changed to 13 while you entered 14.');
      colleague('base:\n  font-size: 14\n');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('asks nothing when only something else changed, or when both chose the same', () => {
      open('base.font-size', 'base:\n  font-size: 12\n');
      typed('14');
      colleague('base:\n  font-size: 12\n  font-color: FF0000\n');
      leave();
      expect(file()).toBe('base:\n  font-size: 14\n  font-color: FF0000\n');
      typed('15');
      colleague('base:\n  font-size: 15\n');
      leave();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(file()).toBe('base:\n  font-size: 15\n');
    });

    it('keeps what was typed when the value is now one of another kind', () => {
      open('base.font-size', 'base:\n  font-size: 12\n');
      typed('14');
      colleague('base:\n  font-size: 6 * 2\n');
      expect(file()).toBe('base:\n  font-size: 6 * 2\n');
      expect(screen.getByRole('alert')).toHaveTextContent('This changed to 6 * 2 while you entered 14.');
    });

    it('asks also when the value is stepped and not typed', () => {
      open('base.font-size', 'base:\n  font-size: 12\n');
      fireEvent.keyDown(amount('Text, size'), { key: 'ArrowUp' });
      colleague('base:\n  font-size: 9\n');
      fireEvent.keyUp(amount('Text, size'), { key: 'ArrowUp' });
      expect(file()).toBe('base:\n  font-size: 9\n');
      expect(screen.getByRole('alert')).toHaveTextContent('This changed to 9 while you entered 12.5.');
    });

    it('does not take what the same movement wrote for a change by somebody else', () => {
      jest.useFakeTimers();
      open('base.font-size', 'base:\n  font-size: 12\n');
      fireEvent.keyDown(amount('Text, size'), { key: 'ArrowUp' });
      const field = amount('Text, size');
      // The pause and the next step come before the page is drawn again.
      act(() => {
        jest.advanceTimersByTime(1000);
        fireEvent.keyDown(field, { key: 'ArrowUp' });
      });
      fireEvent.keyDown(field, { key: 'ArrowUp' });
      fireEvent.keyUp(field, { key: 'ArrowUp' });
      jest.useRealTimers();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(Number(field.getAttribute('value'))).toBeGreaterThan(12.5);
    });

    it('does not ask about a step of its own when typing goes on before the key is up', () => {
      open('base.font-size', 'base:\n  font-size: 12\n');
      const size = amount('Text, size');
      fireEvent.keyDown(size, { key: 'ArrowUp' });
      fireEvent.change(size, { target: { value: '20' } });
      fireEvent.keyUp(size, { key: 'ArrowUp' });
      fireEvent.keyDown(size, { key: 'Enter' });
      expect(screen.queryByRole('alert')).toBeNull();
      expect(file()).toBe('base:\n  font-size: 20\n');
    });

    it('sets what was typed after a step, also when the step was not written yet', () => {
      jest.useFakeTimers();
      open('base.font-size', 'base:\n  font-size: 12\n');
      const size = amount('Text, size');
      fireEvent.keyDown(size, { key: 'ArrowUp' });
      type(size, '20');
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      fireEvent.keyUp(size, { key: 'ArrowUp' });
      jest.useRealTimers();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(file()).toBe('base:\n  font-size: 20\n');
    });

    it('asks when a colleague changes the value after the step and while another is typed', () => {
      open('base.font-size', 'base:\n  font-size: 12\n');
      const size = amount('Text, size');
      fireEvent.keyDown(size, { key: 'ArrowUp' });
      fireEvent.change(size, { target: { value: '20' } });
      fireEvent.keyUp(size, { key: 'ArrowUp' });
      colleague('base:\n  font-size: 9\n');
      fireEvent.keyDown(size, { key: 'Enter' });
      expect(file()).toBe('base:\n  font-size: 9\n');
      expect(screen.getByRole('alert')).toHaveTextContent('This changed to 9 while you entered 20.');
    });

    it('forgets half of a pair when there is another pair', () => {
      open('page.size', 'page:\n  size: A4\n');
      fireEvent.keyDown(list('Page, size'), { key: 'End' });
      type(amount('Page, size, width'), '500');
      expect(amount('Page, size, width')).toHaveValue('500');
      colleague('page:\n  size: [400, 700]\n');
      expect(amount('Page, size, width')).toHaveValue('400');
      type(amount('Page, size, height'), '800');
      expect(file()).toBe('page:\n  size: [400, 800]\n');
    });

    it('takes one side of a margin as a value of its own', () => {
      open('page.margin', 'page:\n  margin: [10, 20, 30, 40]\n');
      const left = amount('Page, margins, left');
      fireEvent.change(left, { target: { value: '45' } });
      colleague('page:\n  margin: [11, 20, 30, 40]\n');
      fireEvent.blur(left);
      expect(file()).toBe('page:\n  margin: [11, 20, 30, 45]\n');
      fireEvent.change(left, { target: { value: '50' } });
      colleague('page:\n  margin: [11, 20, 30, 46]\n');
      fireEvent.blur(left);
      expect(screen.getByRole('alert')).toHaveTextContent('This changed to 46 while you entered 50.');
      fireEvent.click(screen.getByRole('button', { name: 'Use 50' }));
      expect(file()).toBe('page:\n  margin: [11, 20, 30, 50]\n');
    });
  });

  it('keeps what was typed while the theme cannot be changed for a moment', () => {
    const start = `${BASED}base:\n  font-size: 12\n`;
    const { rerender } = open('base.font-size', 'base:\n  font-size: 12\n');
    fireEvent.change(amount('Text, size'), { target: { value: '14' } });
    rerender(<EditableTheme settingKey="base.font-size" start={start} disabledReason="Not connected" />);
    expect(amount('Text, size')).toHaveValue('12');
    fireEvent.blur(amount('Text, size'));
    expect(file()).toBe('base:\n  font-size: 12\n');
    rerender(<EditableTheme settingKey="base.font-size" start={start} />);
    expect(file()).toBe('base:\n  font-size: 14\n');
  });

  it('writes no colour when a key along the hues leaves an inherited grey as it is', () => {
    open('base.font-color', '', { inline: true });
    const hue = screen.getByRole('slider', { name: /: hue$/ });
    fireEvent.keyDown(hue, { key: 'ArrowRight' });
    fireEvent.keyUp(hue, { key: 'ArrowRight' });
    expect(file()).toBe('');
  });

  it('offers no colour where the setting accepts that, and shows it as None', () => {
    open('table.background-color', 'table:\n  background-color: FFEE00\n');
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(file()).toBe('table:\n  background-color: transparent\n');
    expect(field(/code$/)).toHaveValue('None');
    type(field(/code$/), 'FFEE00');
    type(field(/code$/), 'none');
    expect(file()).toBe('table:\n  background-color: transparent\n');
  });

  it('paints a print colour and shows it as written', () => {
    open('base.font-color', 'base:\n  font-color: [0, 100, 100, 0]\n');
    expect(field(/code$/)).toHaveValue('[0, 100, 100, 0]');
    expect(screen.getByRole('button', { name: 'Text, colour: print colour. Pick a colour' })).toHaveStyle({ background: '#FF0000' });
  });

  it('shows a calculated value with its result, and replaces it by a plain one', () => {
    open('heading.h2-font-size', 'base:\n  font-size: 10\nheading:\n  h2-font-size: $base-font-size * 2\n');
    const calculated = field('Headings, Level 2, size, calculated');
    expect(calculated).toHaveValue('$base-font-size * 2');
    expect(screen.getByText('= 20')).toBeInTheDocument();
    type(calculated, '18');
    expect(file()).toBe('base:\n  font-size: 10\nheading:\n  h2-font-size: 18\n');
    expect(amount('Headings, Level 2, size')).toHaveValue('18');
  });

  it('shows a calculated colour and the result on the swatch', () => {
    open('heading.font-color', 'base:\n  font-color: 112233\nheading:\n  font-color: $base-font-color\n');
    expect(screen.getByRole('button', { name: /calculated\. Pick a colour/ })).toHaveStyle({ background: '#112233' });
    type(field(/code$/), '$base-nothing');
    expect(screen.getByRole('alert')).toHaveTextContent('“$base-nothing” is not accepted here');
  });

  it('steps a size in the unit it has, once for each movement', () => {
    open('page.margin-inner', 'page:\n  margin-inner: 0.5in\n');
    const size = amount('Page, inner margin for print');
    fireEvent.keyDown(size, { key: 'ArrowUp' });
    fireEvent.keyDown(size, { key: 'ArrowUp' });
    expect(size).toHaveValue('0.7in');
    expect(file()).toBe('page:\n  margin-inner: 0.5in\n');
    fireEvent.keyUp(size, { key: 'ArrowUp' });
    expect(file()).toBe('page:\n  margin-inner: 0.7in\n');
    fireEvent.click(screen.getByRole('button', { name: /^Less/ }));
    expect(file()).toBe('page:\n  margin-inner: 0.6in\n');
  });

  it('makes a size larger with its button', () => {
    open('base.font-size', 'base:\n  font-size: 12\n');
    fireEvent.click(screen.getByRole('button', { name: /^More/ }));
    expect(amount('Text, size')).toHaveValue('12.5');
  });

  it('stops a size at 0, and says pt for a number alone', () => {
    open('base.font-size', 'base:\n  font-size: 0.5\n');
    expect(screen.getByText('pt')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Less/ }));
    expect(amount('Text, size')).toHaveValue('0');
    expect(screen.getByRole('button', { name: /^Less/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('does not step a text that is no size', () => {
    open('base.font-size', 'base:\n  font-size: bananas\n');
    expect(amount('Text, size')).toHaveValue('bananas');
    expect(amount('Text, size')).toBeInvalid();
    fireEvent.click(screen.getByRole('button', { name: /^More/ }));
    fireEvent.keyDown(amount('Text, size'), { key: 'ArrowUp' });
    expect(file()).toBe('base:\n  font-size: bananas\n');
  });

  it('picks a word by its plain name', () => {
    open('base.text-align');
    fireEvent.keyDown(list('Text, alignment'), { key: 'c' });
    expect(file()).toBe('base:\n  text-align: center\n');
    expect(list('Text, alignment')).toHaveTextContent('Centre');
  });

  it('shows a wrong word as written, with nothing chosen, until another is picked', () => {
    open('page.layout', 'page:\n  layout: bananas\n', { inline: true });
    expect(screen.queryByRole('option', { selected: true })).toBeNull();
    expect(screen.getByText(/“bananas” is not accepted here\. Use one of portrait or landscape\./)).toBeInTheDocument();
    expect(file()).toBe('page:\n  layout: bananas\n');
    fireEvent.click(screen.getByRole('option', { name: 'Landscape' }));
    expect(file()).toBe('page:\n  layout: landscape\n');
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Landscape');
  });

  it('knows a word in the spelling the PDF accepts', () => {
    open('page.size', 'page:\n  size: letter\n');
    expect(list('Page, size')).toHaveTextContent('Letter');
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('calculates a word as a text', () => {
    open('heading.font-style', 'base:\n  font-style: bold\nheading:\n  font-style: $base-font-style\n');
    expect(field(/calculated$/)).toHaveValue('$base-font-style');
    expect(screen.getByText('= bold')).toBeInTheDocument();
  });

  it('turns something on and off', () => {
    open('title-page', '', { inline: true });
    fireEvent.click(screen.getByRole('option', { name: 'On' }));
    expect(file()).toBe('title-page: true\n');
    fireEvent.click(screen.getByRole('option', { name: 'Off' }));
    expect(file()).toBe('title-page: false\n');
  });

  it('offers the fonts of the theme and shows one it does not have as not available', () => {
    open('base.font-family', 'base:\n  font-family: Papyrus\n');
    expect(list('Text, font')).toHaveTextContent('Papyrus (not available)');
    fireEvent.keyDown(list('Text, font'), { key: 'n' });
    expect(file()).toBe('base:\n  font-family: Noto Serif\n');
    expect(list('Text, font')).toHaveTextContent('Noto Serif');
  });

  it('takes text as it is, with its spaces', () => {
    open('kbd.separator');
    type(field(/sign between keys/), ' : ');
    expect(file()).toBe("kbd:\n  separator: ' : '\n");
  });

  it('names the fonts of the theme, and says how to add one and to take one out', () => {
    open('font.catalog');
    expect(screen.getByText(/^Noto Serif, /)).toBeInTheDocument();
    expect(screen.getByText(/To add a font of the project, choose it in any setting for a font.*in the YAML/)).toBeInTheDocument();
  });

  it.each([['Brand #2', "'Brand #2'"], ['2024', "!!str '2024'"]])('chooses a font by its name, whatever that would mean as a value: %s', (name, written) => {
    const catalogue = `font:\n  catalog:\n    merge: true\n    '${name}': brand.ttf\n`;
    open('base.font-family', catalogue, { inline: true });
    fireEvent.click(screen.getByRole('option', { name }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(file()).toBe(`${catalogue}base:\n  font-family: ${written}\n`);
  });

  it('says so when a theme has no fonts of its own', () => {
    render(<EditableTheme settingKey="font.catalog" start={'font:\n  catalog: {}\n'} />);
    expect(screen.getByText('No fonts yet')).toBeInTheDocument();
  });

  it('shows a text of several lines and leaves it to the YAML', () => {
    const lines = 'footer:\n  recto-right-content: |\n    Page {page-number}\n    of {page-count}\n';
    open('footer.recto.right.content', lines);
    const text = screen.getByRole('textbox', { name: /Right-hand pages, right/ });
    expect(text).toHaveValue('Page {page-number} of {page-count} ');
    expect(text).toHaveAttribute('readonly');
    expect(file()).toBe(lines);
  });

  it('says why nothing can be changed', () => {
    open('page.margin', '', { disabledReason: 'You can read this theme but not change it' });
    fireEvent.click(screen.getByRole('radio', { name: 'Each side' }));
    const top = amount('Page, margins, top');
    expect(top).toHaveAttribute('readonly');
    fireEvent.keyDown(top, { key: 'ArrowUp' });
    fireEvent.keyUp(top, { key: 'ArrowUp' });
    expect(file()).toBe('');
  });

  it('says why the file could not be changed', () => {
    open('base.font-size', 'a: &same\n  font-size: 10\nbase: *same\n');
    type(amount('Text, size'), '11');
    expect(screen.getByRole('alert')).toHaveTextContent(/sets this together with other settings/);
  });
});

describe('a setting with several sides', () => {
  it('has one field while all are equal, and one for each on request', () => {
    open('page.margin', 'page:\n  margin: 1in\n');
    type(amount('Page, margins'), '2in');
    expect(file()).toBe('page:\n  margin: 2in\n');
    fireEvent.click(screen.getByRole('radio', { name: 'Each side' }));
    type(amount('Page, margins, left'), '3in');
    expect(file()).toBe('page:\n  margin: [2in, 2in, 2in, 3in]\n');
  });

  it('takes a side of a value that is still empty in the file', () => {
    open('page.margin', 'page:\n  margin:\n');
    fireEvent.click(screen.getByRole('radio', { name: 'Each side' }));
    type(amount('Page, margins, top'), '5');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(file()).toBe('page:\n  margin: [5, 0, 0, 0]\n');
  });

  it('takes for one side what one side can be, and not a list of sides', () => {
    open('page.margin', 'page:\n  margin: [1in, 2in, 3in, 4in]\n');
    type(amount(/top$/), '[1, 2]');
    expect(file()).toBe('page:\n  margin: [1in, 2in, 3in, 4in]\n');
    expect(screen.getByRole('alert')).toHaveTextContent(/\[1, 2\]/);
    expect(screen.getByRole('alert')).not.toHaveTextContent(/list/);
  });

  it('says that a wrong width of one side stops the PDF, although one for all sides does not', () => {
    open('code.border-width', 'code:\n  border-width: 1\n');
    type(amount(/Code/), 'big');
    expect(screen.getByRole('alert')).not.toHaveTextContent(/cannot be made/);
    fireEvent.click(screen.getByRole('radio', { name: 'Each side' }));
    type(amount(/top$/), 'big');
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot be made/);
    expect(file()).toBe('code:\n  border-width: 1\n');
  });

  it('takes the four shares of a print colour for one side', () => {
    open('table.border-color', 'table:\n  border-color: [FF0000, 00FF00, FF0000, FF0000]\n');
    type(field(/top, code$/), '[10, 20, 30, 40]');
    expect(file()).toBe('table:\n  border-color: [[10, 20, 30, 40], 00FF00, FF0000, FF0000]\n');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows each side however the file writes them', () => {
    open('page.margin', 'page:\n  margin: [1in, 2in]\n');
    expect(['top', 'right', 'bottom', 'left'].map((side) => amount(`Page, margins, ${side}`))).toEqual([
      expect.objectContaining({ value: '1in' }),
      expect.objectContaining({ value: '2in' }),
      expect.objectContaining({ value: '1in' }),
      expect.objectContaining({ value: '2in' }),
    ]);
    fireEvent.click(screen.getByRole('radio', { name: 'All sides' }));
    expect(screen.getByRole('radio', { name: 'Each side' })).toBeChecked();
  });

  it('keeps one field for each side when their values become the same, until one field is asked for', () => {
    open('page.margin', 'page:\n  margin: [2in, 2in, 2in, 3in]\n');
    const left = amount('Page, margins, left');
    type(left, '2in');
    expect(amount('Page, margins, left')).toBe(left);
    fireEvent.click(screen.getByRole('radio', { name: 'All sides' }));
    expect(amount('Page, margins')).toHaveValue('2in');
  });

  it('has colours and words for sides too', () => {
    open('table.border-color', 'table:\n  border-color: [111111, 222222, 333333, 444444]\n');
    type(field(/bottom, code$/), 'none');
    expect(file()).toContain('transparent');
  });

  it.each(['ArrowDown', 'PageDown'])('writes nothing when %s cannot make it smaller, set or not', (key) => {
    for (const setting of ['base.text-decoration-width', 'prose.text-indent']) {
      const { unmount } = open(setting, '');
      const before = file();
      fireEvent.keyDown(amount(/./), { key });
      fireEvent.keyUp(amount(/./), { key });
      fireEvent.blur(amount(/./));
      expect(file()).toBe(before);
      unmount();
    }
  });

  it.each([
    ['0', '0'],
    ['', '0'],
    ['0in', '0in'],
  ])('sets 0 when “%s” was typed over a size and a key cannot make it smaller', (text, written) => {
    open('base.font-size', 'base:\n  font-size: 12\n');
    fireEvent.change(amount('Text, size'), { target: { value: text } });
    fireEvent.keyDown(amount('Text, size'), { key: 'ArrowDown' });
    fireEvent.keyUp(amount('Text, size'), { key: 'ArrowDown' });
    expect(file()).toBe(`base:\n  font-size: ${written}\n`);
  });

  it('sets a 0 that was typed where nothing is set', () => {
    open('image.width', '');
    fireEvent.change(amount(/./), { target: { value: '0' } });
    fireEvent.keyDown(amount(/./), { key: 'ArrowDown' });
    fireEvent.keyUp(amount(/./), { key: 'ArrowDown' });
    expect(file()).toContain('width: 0');
  });

  it('marks only the side that is wrong', () => {
    open('table.border-color', 'table:\n  border-color: [red, 00FF00, 0000FF, CCCCCC]\n');
    expect(['top', 'right', 'bottom', 'left'].map((side) => field(new RegExp(`${side}, code$`)).getAttribute('aria-invalid') === 'true')).toEqual([true, false, false, false]);
    expect(screen.getAllByRole('button', { name: /not a colour/ })).toHaveLength(1);
  });

  it('marks every side of a value that is wrong as a whole', () => {
    open('code.border-width', 'code:\n  border-width: [1, 2, 3, 4, 5]\n');
    expect(amount(/top$/)).toHaveAttribute('aria-invalid', 'true');
    expect(amount(/left$/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('marks only the wrong one of a width and a height', () => {
    open('page.size', 'page:\n  size: [bananas, 800]\n');
    expect(amount(/width$/)).toHaveAttribute('aria-invalid', 'true');
    expect(amount(/height$/)).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('picks a word for one side', () => {
    open('table.grid-style', 'table:\n  grid-style: solid\n', { inline: true });
    fireEvent.click(screen.getByRole('option', { name: 'Dashed' }));
    expect(file()).toBe('table:\n  grid-style: dashed\n');
    fireEvent.click(screen.getByRole('radio', { name: 'Each' }));
    fireEvent.keyDown(list(/columns$/), { key: 's' });
    expect(file()).toBe('table:\n  grid-style: [dashed, solid]\n');
  });

  it('says which side the PDF does not use', () => {
    open('header.margin', 'header:\n  margin: [1, 2, 3, 4]\n');
    expect(amount(/bottom$/)).toHaveAttribute('readonly');
    expect(amount(/top$/)).not.toHaveAttribute('readonly');
  });
});

describe('a list whose numbers have many digits', () => {
  it('shows each side as it is written, and does not take different ones for equal', () => {
    open('page.margin', 'page:\n  margin: [10.121, 10.122, 10.121, 10.122]\n');
    expect(amount(/top$/)).toHaveValue('10.121');
    expect(amount(/right$/)).toHaveValue('10.122');
    fireEvent.click(screen.getByRole('button', { name: /^More: .*top$/ }));
    expect(file()).toMatch(/margin: \[10\.\d+, 10\.122, 10\.121, 10\.122\]/);
  });

  it('leaves the width as it is written when the height changes', () => {
    open('page.size', "page:\n  size: [595.276, '841.89']\n");
    type(amount('Page, size, height'), '800');
    expect(file()).toBe('page:\n  size: [595.276, 800]\n');
    type(amount('Page, size, width'), '500.125');
    expect(file()).toBe('page:\n  size: [500.125, 800]\n');
  });
});

describe('a setting with words and other values', () => {
  it('sets own values together when none is missing', () => {
    open('page.size', '', { inline: true });
    fireEvent.click(screen.getByRole('option', { name: 'Own values…' }));
    type(amount('Page, size, width'), '10cm');
    expect(file()).toBe('');
    expect(amount('Page, size, width')).toHaveValue('10cm');
    type(amount('Page, size, height'), '20cm');
    expect(file()).toBe('page:\n  size: [10cm, 20cm]\n');
    type(amount('Page, size, height'), '25cm');
    expect(file()).toBe('page:\n  size: [10cm, 25cm]\n');
    fireEvent.click(screen.getByRole('option', { name: 'A5' }));
    expect(file()).toBe('page:\n  size: A5\n');
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('takes a size in place of a word', () => {
    open('heading.min-height-after', 'heading:\n  min-height-after: auto\n', { inline: true });
    fireEvent.click(screen.getByRole('option', { name: 'A size…' }));
    expect(file()).toBe('heading:\n  min-height-after: auto\n');
    type(amount(/./), '40');
    expect(file()).toBe('heading:\n  min-height-after: 40\n');
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('A size…');
  });

  it('shows the word again when the size is taken back', () => {
    open('heading.min-height-after', 'heading:\n  min-height-after: auto\n', { inline: true });
    fireEvent.click(screen.getByRole('option', { name: 'A size…' }));
    type(amount(/./), '40');
    colleague('heading:\n  min-height-after: auto\n');
    expect(screen.getByRole('option', { selected: true })).not.toHaveTextContent('A size…');
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('has a field for each of four quotation marks', () => {
    open('quotes', 'quotes: ["«", "»", "‹", "›"]\n');
    type(field(/double open$/), '„');
    expect(file()).toBe('quotes: ["„", "»", "‹", "›"]\n');
  });

  it('shows the marks that the PDF fills in where a list leaves them out', () => {
    open('quotes', 'quotes: ["«", "»", ~]\n');
    expect([/double open$/, /double close$/, /single open$/, /single close$/].map((name) => field(name))).toEqual(
      ['«', '»', '‘', '’'].map((mark) => expect.objectContaining({ value: mark })),
    );
    expect(screen.queryByText(/PDF/)).toBeNull();
    type(field(/single open$/), '‹');
    expect(file()).toBe(`quotes: ["«", "»", '‹', '’']\n`);
  });

  it('takes a quotation mark away, and changes the others beside one that is empty', () => {
    open('quotes', 'quotes: ["«", "»", "‹", "›"]\n');
    type(field(/single open$/), '');
    expect(file()).toBe('quotes: ["«", "»", "", "›"]\n');
    type(field(/single close$/), '!');
    expect(file()).toBe('quotes: ["«", "»", "", "!"]\n');
  });
});

describe('every setting of the renderer', () => {
  const own = 'extends: default\nrole:\n  mark:\n    font-color: 112233\n';
  const chain = projectThemeChain('my-theme.yml', own, {});
  const settings = effectiveSettings({ source: readThemeSource(own), chain });
  const theme = { families: [{ name: 'Noto Serif', styles: {} }], path: 'my-theme.yml', basedOnThis: [], palette: [] };
  const onEdit = jest.fn(() => ({ done: true as const }));

  it.each([false, true])('has a control that shows its value and changes nothing by itself, open: %s', (inline) => {
    expect(settings.size).toBeGreaterThan(themeSettingFacts().filter(({ key }) => !key.includes('<')).length);
    for (const [key, setting] of settings) {
      const { container, unmount } = render(<SettingControl settingKey={key} setting={setting} theme={theme} inline={inline} onEdit={onEdit} />);
      const named = container.querySelectorAll(`[aria-label*="${settingName(setting)}"]`);
      if (key !== 'font.catalog' && named.length === 0) throw new Error(`${key} has no control with its name`);
      expect(screen.queryByRole('alert')).toBeNull();
      act(() => unmount());
    }
    expect(onEdit).not.toHaveBeenCalled();
  });
});
