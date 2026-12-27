import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Stepper, StepperInput, StepperValue } from '@/components/ui/stepper';
import { Toolbar } from '@/components/ui/toolbar';
import { Button } from '@/components/ui/button';

function Size({ start = 14, inToolbar = false }: { start?: number; inToolbar?: boolean }) {
  const [size, setSize] = useState(start);
  const stepper = (
    <Stepper
      decrease={{ label: 'Smaller', onStep: () => setSize(size - 1), disabledReason: size <= 8 && 'Already the smallest size' }}
      increase={{ label: 'Larger', onStep: () => setSize(size + 1), disabledReason: size >= 32 && 'Already the largest size' }}
    >
      <StepperValue label="Size" value={size} min={8} max={32} text={`${size} px`} largeStep={5} onChange={setSize} />
    </Stepper>
  );
  if (!inToolbar) return stepper;
  return (
    <Toolbar label="Settings tools">
      <Button size="toolbar" variant="ghost">Before</Button>
      {stepper}
      <Button size="toolbar" variant="ghost">After</Button>
    </Toolbar>
  );
}

function value(): HTMLElement {
  return screen.getByRole('spinbutton', { name: 'Size' });
}

function press(key: string) {
  fireEvent.keyDown(value(), { key });
}

describe('Stepper', () => {
  test('steps with its two buttons and shows the value as a spinbutton', () => {
    render(<Size />);
    fireEvent.click(screen.getByRole('button', { name: 'Larger' }));
    expect(value()).toHaveTextContent('15 px');
    expect(value()).toHaveAttribute('aria-valuenow', '15');
    expect(value()).toHaveAttribute('aria-valuetext', '15 px');
    fireEvent.click(screen.getByRole('button', { name: 'Smaller' }));
    expect(value()).toHaveAttribute('aria-valuenow', '14');
  });

  test('keeps a step that cannot be taken focusable, saying why, and ignores it', () => {
    render(<Size start={32} />);
    const larger = screen.getByRole('button', { name: 'Larger' });
    expect(larger).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(larger);
    expect(value()).toHaveAttribute('aria-valuenow', '32');
  });

  test('moves by 1 on the arrows and by the large step on Page Up and Page Down, inside the range', () => {
    render(<Size />);
    press('ArrowUp');
    expect(value()).toHaveAttribute('aria-valuenow', '15');
    press('ArrowDown');
    press('ArrowDown');
    expect(value()).toHaveAttribute('aria-valuenow', '13');
    press('PageUp');
    expect(value()).toHaveAttribute('aria-valuenow', '18');
    press('PageDown');
    press('PageDown');
    press('PageDown');
    expect(value()).toHaveAttribute('aria-valuenow', '8');
  });

  test('goes to the ends of the range on Home and End outside a toolbar', () => {
    render(<Size />);
    press('End');
    expect(value()).toHaveAttribute('aria-valuenow', '32');
    press('Home');
    expect(value()).toHaveAttribute('aria-valuenow', '8');
  });

  test('is three stops of a toolbar, which keeps Left, Right, Home and End for moving between its controls', () => {
    render(<Size inToolbar />);
    act(() => screen.getByRole('button', { name: 'Smaller' }).focus());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowRight' });
    expect(value()).toHaveFocus();
    press('ArrowRight');
    expect(screen.getByRole('button', { name: 'Larger' })).toHaveFocus();
    act(() => value().focus());
    press('ArrowLeft');
    expect(screen.getByRole('button', { name: 'Smaller' })).toHaveFocus();
    act(() => value().focus());
    press('End');
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    expect(value()).toHaveAttribute('aria-valuenow', '14');
    act(() => value().focus());
    press('ArrowUp');
    expect(value()).toHaveAttribute('aria-valuenow', '15');
    expect(value()).toHaveFocus();
  });
});

const noStep = () => {};

/** A size with its unit, whose movements are counted. */
function Length({ onEnd = noStep, onCommit = noStep, max = 100 }: { onEnd?: () => void; onCommit?: (text: string) => void; max?: number }) {
  const [size, setSize] = useState(10);
  const stepBy = (by: number, from = `${size}pt`) => {
    setSize(Number.parseFloat(from) + by);
    return true;
  };
  return (
    <Stepper
      size="compact"
      decrease={{ label: 'Smaller', onStep: () => stepBy(-1), onStepEnd: onEnd }}
      increase={{ label: 'Larger', onStep: () => stepBy(1), onStepEnd: onEnd, disabledReason: size >= max && 'Already the largest size' }}
    >
      <StepperInput
        label="Size"
        value={`${size}pt`}
        number={size}
        onStep={stepBy}
        onStepEnd={onEnd}
        onCommit={(text) => {
          onCommit(text);
          setSize(Number.parseFloat(text));
        }}
      />
    </Stepper>
  );
}

const larger = () => screen.getByRole('button', { name: 'Larger' });

/** Press a mouse button down; the events of jsdom say nothing about which one it is. */
function pressDown(element: HTMLElement, button = 0) {
  const event = new MouseEvent('pointerdown', { bubbles: true, button });
  act(() => {
    element.dispatchEvent(event);
  });
}

/** Let time pass as it does in a browser, where the page is drawn between two steps. */
function wait(ms: number) {
  for (let passed = 0; passed < ms; passed += 10) act(() => jest.advanceTimersByTime(10));
}

describe('a stepper whose value is typed too', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('sets what was typed with Enter, on leaving and when it goes away, once each', () => {
    const onCommit = jest.fn();
    const { unmount } = render(<Length onCommit={onCommit} />);
    fireEvent.change(value(), { target: { value: '12pt' } });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.keyDown(value(), { key: 'Enter' });
    fireEvent.blur(value());
    expect(onCommit.mock.calls).toEqual([['12pt']]);
    fireEvent.change(value(), { target: { value: '13pt' } });
    fireEvent.blur(value());
    fireEvent.change(value(), { target: { value: '14pt' } });
    unmount();
    expect(onCommit.mock.calls).toEqual([['12pt'], ['13pt'], ['14pt']]);
  });

  test('steps with the arrow keys from what is typed, ten times as far with Shift or Page Up', () => {
    const onEnd = jest.fn();
    render(<Length onEnd={onEnd} />);
    press('ArrowUp');
    expect(value()).toHaveValue('11pt');
    expect(value()).toHaveAttribute('aria-valuenow', '11');
    expect(value()).toHaveAttribute('aria-valuetext', '11pt');
    press('PageUp');
    fireEvent.keyDown(value(), { key: 'ArrowDown', shiftKey: true });
    press('PageDown');
    expect(value()).toHaveValue('1pt');
    fireEvent.change(value(), { target: { value: '30pt' } });
    press('ArrowDown');
    expect(value()).toHaveValue('29pt');
    fireEvent.keyDown(value(), { key: 'ArrowDown', altKey: true });
    fireEvent.keyUp(value(), { key: 'x' });
    expect(onEnd).not.toHaveBeenCalled();
    fireEvent.keyUp(value(), { key: 'ArrowDown' });
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  test('shows the stepped value when it is the one from before the typing', () => {
    render(<Length />);
    fireEvent.change(value(), { target: { value: '9pt' } });
    press('ArrowUp');
    expect(value()).toHaveValue('10pt');
  });

  test('stops when a second finger on the button is lifted as well', () => {
    const onEnd = jest.fn();
    render(<Length onEnd={onEnd} />);
    pressDown(larger());
    wait(600);
    pressDown(larger());
    wait(600);
    fireEvent.pointerUp(larger());
    fireEvent.pointerUp(larger());
    const lifted = value().getAttribute('aria-valuenow');
    wait(2000);
    expect(value()).toHaveAttribute('aria-valuenow', lifted);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });

  test('steps on while a button is held, as one movement', () => {
    const onEnd = jest.fn();
    render(<Length onEnd={onEnd} />);
    pressDown(larger());
    wait(1000);
    const held = Number.parseFloat(value().getAttribute('aria-valuenow') ?? '');
    expect(held).toBeGreaterThan(12);
    expect(onEnd).not.toHaveBeenCalled();
    // A finger that is lifted leaves the button as well, before the click.
    fireEvent.pointerUp(larger());
    fireEvent.pointerLeave(larger());
    fireEvent.click(larger());
    wait(1000);
    expect(value()).toHaveValue(`${held}pt`);
    expect(onEnd).toHaveBeenCalledTimes(1);
    fireEvent.click(larger());
    expect(value()).toHaveValue(`${held + 1}pt`);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });

  test('takes a short press as one step, and the next press after the pointer left a held button', () => {
    render(<Length />);
    pressDown(larger());
    fireEvent.pointerUp(larger());
    fireEvent.click(larger());
    wait(1000);
    expect(value()).toHaveValue('11pt');
    pressDown(larger());
    wait(1000);
    fireEvent.pointerLeave(larger());
    const held = Number.parseFloat(value().getAttribute('aria-valuenow') ?? '');
    fireEvent.click(larger());
    expect(value()).toHaveValue(`${held + 1}pt`);
  });

  test('stops at the end of the range and with a button other than the first', () => {
    render(<Length max={13} />);
    pressDown(larger(), 2);
    wait(1000);
    expect(value()).toHaveValue('10pt');
    pressDown(larger());
    wait(3000);
    expect(value()).toHaveValue('13pt');
  });

  test('joins the presses of a held key, and ends when it comes up', () => {
    const onEnd = jest.fn();
    render(<Length onEnd={onEnd} />);
    for (let index = 0; index < 3; index += 1) {
      fireEvent.keyDown(larger(), { key: 'Enter' });
      fireEvent.click(larger());
    }
    expect(value()).toHaveValue('13pt');
    expect(onEnd).not.toHaveBeenCalled();
    fireEvent.keyUp(larger(), { key: 'Enter' });
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  test('ends the presses of a held key when the focus leaves before it comes up', () => {
    const onEnd = jest.fn();
    render(<Length onEnd={onEnd} />);
    fireEvent.blur(larger());
    expect(onEnd).not.toHaveBeenCalled();
    fireEvent.keyDown(larger(), { key: 'Enter' });
    fireEvent.click(larger());
    fireEvent.blur(larger());
    expect(onEnd).toHaveBeenCalledTimes(1);
    press('ArrowUp');
    fireEvent.blur(value());
    expect(onEnd).toHaveBeenCalledTimes(2);
  });
});
