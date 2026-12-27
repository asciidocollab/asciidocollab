import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SearchSelect, type SearchSelectProperties } from '@/components/ui/search-select';
import { tooltipOf } from '../../helpers/tooltip';

const OPTIONS = [
  { value: 'brand', label: 'brand', group: 'In this theme', sample: <b>Sample</b> },
  { value: 'warning', label: 'warning', group: 'In this theme', description: 'Not used' },
  { value: 'big', label: 'big', group: 'From the default theme' },
  { value: 'lead', label: 'lead', group: 'From the default theme', unavailable: 'Not now' },
];

function Choice(properties: Partial<SearchSelectProperties>) {
  const [value, setValue] = useState('warning');
  return (
    <>
      <SearchSelect
        label="Role"
        searchLabel="Search roles"
        options={OPTIONS}
        value={value}
        {...properties}
        onChange={(next) => {
          properties.onChange?.(next);
          setValue(next);
        }}
      />
      <button type="button">After</button>
    </>
  );
}

const box = (name = 'Role: warning') => screen.getByRole('button', { name });
const field = () => screen.getByRole('combobox', { name: 'Search roles' });
const names = () => screen.queryAllByRole('option').map((option) => option.querySelector('span span')?.textContent);
const marked = () => document.querySelector(`[id="${field().getAttribute('aria-activedescendant')}"]`)?.textContent;
const key = (name: string) => fireEvent.keyDown(field(), { key: name });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });

describe('a choice with a search field', () => {
  it('takes nothing with the Enter that ends the composing of a character', () => {
    const onChange = jest.fn();
    render(<Choice onChange={onChange} />);
    fireEvent.click(box());
    type('b');
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(field(), { key: 'Escape', isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('brand');
  });

  it('opens at the present choice, with the focus in the search field', () => {
    render(<Choice />);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    fireEvent.click(box());
    expect(field()).toHaveFocus();
    expect(marked()).toContain('warning');
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('warning');
    expect(within(screen.getByRole('group', { name: 'In this theme (2)' })).getAllByRole('option')).toHaveLength(2);
    expect(screen.getByRole('group', { name: 'From the default theme (2)' })).toBeInTheDocument();
  });

  it('keeps its place at a name while the names change around it', () => {
    const onChange = jest.fn();
    const { rerender } = render(<Choice onChange={onChange} />);
    fireEvent.click(box());
    key('ArrowDown');
    expect(marked()).toBe('big');
    rerender(<Choice onChange={onChange} options={[{ value: 'accent', label: 'accent', group: 'In this theme' }, ...OPTIONS]} />);
    expect(marked()).toBe('big');
    rerender(<Choice onChange={onChange} options={OPTIONS.filter(({ value }) => value !== 'big')} />);
    expect(field()).not.toHaveAttribute('aria-activedescendant');
    key('Enter');
    expect(onChange).not.toHaveBeenCalled();
    key('ArrowDown');
    expect(marked()).toContain('brand');
  });

  it('moves with the arrow keys and takes a choice with Enter', () => {
    const onChange = jest.fn();
    render(<Choice onChange={onChange} />);
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    key('ArrowDown');
    expect(marked()).toBe('big');
    key('ArrowUp');
    key('ArrowUp');
    key('ArrowUp');
    expect(marked()).toContain('brand');
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('brand');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(box('Role: brand')).toHaveFocus();
  });

  it('goes over many at once with the page keys', () => {
    render(<Choice options={Array.from({ length: 300 }, (_, index) => ({ value: `r${index}`, label: `role ${index}` }))} value="r0" />);
    fireEvent.click(box('Role: role 0'));
    key('PageDown');
    key('PageDown');
    key('PageUp');
    expect(marked()).toBe('role 10');
  });

  it('finds by a part of the name, whatever its capitals', () => {
    render(<Choice />);
    fireEvent.click(box());
    type(' B');
    expect(names()).toEqual(['brand', 'big']);
    expect(marked()).toContain('brand');
    expect(screen.getByRole('group', { name: 'In this theme (1)' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('2 found');
  });

  it('has a name and a list also before anything is chosen, and without groups', () => {
    render(<Choice value="gone" options={[{ value: 'a', label: 'One', icon: <i>*</i> }, { value: 'b', label: 'Two' }]} />);
    fireEvent.click(box('Role: none'));
    expect(names()).toEqual(['One', 'Two']);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    // Otherwise the first press would only leave the search field.
    expect(fireEvent.pointerDown(screen.getByRole('option', { name: /Two/ }))).toBe(false);
  });

  it('says that nothing was found, and takes nothing then', () => {
    const onChange = jest.fn();
    render(<Choice onChange={onChange} />);
    fireEvent.click(box());
    type('zzz');
    expect(screen.getByRole('status')).toHaveTextContent('Nothing matches “zzz”.');
    key('ArrowDown');
    key('Enter');
    expect(onChange).not.toHaveBeenCalled();
    expect(field()).not.toHaveAttribute('aria-activedescendant');
  });

  it('takes a choice with a press, and not one that is unavailable', () => {
    const onChange = jest.fn();
    render(<Choice onChange={onChange} />);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole('option', { name: /lead/ }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerMove(screen.getByRole('option', { name: 'big' }));
    expect(marked()).toBe('big');
    fireEvent.click(screen.getByRole('option', { name: 'big' }));
    expect(onChange).toHaveBeenCalledWith('big');
  });

  it('changes nothing with Escape, and starts a new search the next time', () => {
    const onChange = jest.fn();
    render(<Choice onChange={onChange} />);
    fireEvent.click(box());
    type('big');
    key('Escape');
    expect(box()).toHaveFocus();
    fireEvent.click(box());
    expect(field()).toHaveValue('');
    fireEvent.click(box());
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('says why it cannot be changed', async () => {
    render(<Choice disabledReason="You can view this theme." />);
    fireEvent.click(box());
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(await tooltipOf(box())).toBe('You can view this theme.');
  });
});
