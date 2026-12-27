import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ChoiceList, type ChoiceListProperties } from '@/components/ui/choice-list';

const OPTIONS = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Centre', description: 'Between the two' },
  { value: 'right', label: 'Right' },
  { value: 'last', label: 'Last line', unavailable: 'Not in this theme' },
];

function List({ start = 'center', onChange, ...properties }: { start?: string } & Partial<ChoiceListProperties<string>>) {
  const [value, setValue] = useState(start);
  return (
    <ChoiceList
      label="Alignment"
      options={OPTIONS}
      value={value}
      onChange={(next) => {
        onChange?.(next);
        setValue(next);
      }}
      {...properties}
    />
  );
}

const option = (name: string | RegExp) => screen.getByRole('option', { name });
const press = (key: string, more = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...more });

describe('ChoiceList', () => {
  it('shows every choice, with the present one marked and first in line for the focus', () => {
    render(<List />);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect(option(/Centre/)).toHaveAttribute('aria-selected', 'true');
    expect(option(/Centre/)).toHaveAttribute('data-initial-focus');
    expect(screen.getAllByRole('option').map((element) => element.tabIndex)).toEqual([-1, 0, -1, -1]);
  });

  it('takes a choice with one press', () => {
    const onChange = jest.fn();
    render(<List onChange={onChange} start="bananas" />);
    expect(screen.queryByRole('option', { selected: true })).toBeNull();
    fireEvent.click(option('Right'));
    expect(onChange.mock.calls).toEqual([['right']]);
    expect(option('Right')).toHaveAttribute('aria-selected', 'true');
  });

  it('moves with the arrow keys, Home and End, and changes nothing by that', () => {
    const onChange = jest.fn();
    render(<List onChange={onChange} />);
    act(() => option(/Centre/).focus());
    press('ArrowDown');
    expect(option('Right')).toHaveFocus();
    press('End');
    press('ArrowDown');
    expect(option('Last line')).toHaveFocus();
    press('Home');
    press('ArrowUp');
    expect(option('Left')).toHaveFocus();
    expect(option('Left')).toHaveAttribute('tabindex', '0');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('goes to the next choice that starts with a letter', () => {
    render(<List />);
    act(() => option(/Centre/).focus());
    press('l');
    expect(option('Last line')).toHaveFocus();
    press('L');
    expect(option('Left')).toHaveFocus();
    press('z');
    press('r', { ctrlKey: true });
    expect(option('Left')).toHaveFocus();
  });

  it('keeps the focus while options come, go and get a heading', () => {
    const fonts = [{ value: 'serif', label: 'Serif' }, { value: 'mono', label: 'Mono' }];
    const grouped = [...fonts.map((font) => ({ ...font, group: 'Theme' })), { value: 'looking', label: 'Looking', group: 'Project', unavailable: 'one moment' }];
    const { rerender } = render(<List start="mono" options={fonts} />);
    act(() => option('Mono').focus());
    rerender(<List start="mono" options={grouped} />);
    expect(option('Mono')).toHaveFocus();
    press('End');
    expect(option('Looking')).toHaveFocus();
    rerender(<List start="mono" options={fonts} />);
    expect(option('Mono')).toHaveFocus();
    expect(screen.getAllByRole('option').map((element) => element.tabIndex)).toEqual([-1, 0]);
  });

  it('does not take the focus when it was elsewhere', () => {
    const { rerender } = render(<List />);
    act(() => option('Right').focus());
    act(() => option('Right').blur());
    rerender(<List options={OPTIONS.slice(0, 2)} />);
    expect(document.body).toHaveFocus();
    expect(screen.getAllByRole('option').map((element) => element.tabIndex)).toEqual([-1, 0]);
  });

  it('leaves other keys and shortcuts alone', () => {
    render(<List />);
    act(() => option(/^Centre/).focus());
    for (const [key, more] of [['Shift', {}], ['F2', {}], ['l', { ctrlKey: true }], ['x', {}]] as const) press(key, more);
    expect(option(/^Centre/)).toHaveFocus();
  });

  it('takes no choice that is not available, nor any when it cannot be changed', () => {
    const onChange = jest.fn();
    const { rerender } = render(<List onChange={onChange} />);
    fireEvent.click(option('Last line'));
    rerender(<List onChange={onChange} disabledReason="You can only read this" />);
    fireEvent.click(option('Right'));
    expect(option('Right')).toHaveAttribute('aria-disabled', 'true');
    expect(onChange).not.toHaveBeenCalled();
  });
});
