import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ColourArea } from '@/components/ui/colour-area';
import { ColourField, type ColourFieldProperties, type ColourState } from '@/components/ui/colour-field';
import { ADJUSTMENT_PAUSE_MS } from '@/hooks/use-adjustment';

const AREA = 'Text colour: strength and brightness';
const HUE = 'Text colour: hue';

/** jsdom has neither sizes nor pointer capture. */
function asDraggable(name: string): HTMLElement {
  const slider = screen.getByRole('slider', { name });
  let captured: number | undefined;
  slider.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  slider.setPointerCapture = (id) => {
    captured = id;
  };
  slider.hasPointerCapture = (id) => captured === id;
  return slider;
}

/** jsdom's pointer events carry no place. */
function pointer(element: HTMLElement, type: string, x = 0, y = 0, button = 0) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button });
  Object.defineProperty(event, 'pointerId', { value: 7 });
  act(() => {
    element.dispatchEvent(event);
  });
}

function Area({ start, onEnd = () => {}, swatches }: { start?: string; onEnd?: () => void; swatches?: () => string[] }) {
  const [colour, setColour] = useState(start);
  return (
    <>
      <ColourArea label="Text colour" value={colour} swatches={swatches} onChange={setColour} onChangeEnd={onEnd} />
      <output>{colour}</output>
      <input aria-label="From outside" onChange={(event) => setColour(event.target.value)} />
    </>
  );
}

const colourNow = () => screen.getByRole('status').textContent;

describe('ColourArea', () => {
  it('picks strength and brightness, and the hue, by dragging', () => {
    const onEnd = jest.fn();
    render(<Area start="FF0000" onEnd={onEnd} />);
    const area = asDraggable(AREA);
    pointer(area, 'pointermove', 50, 50);
    pointer(area, 'pointerdown', 50, 50, 2);
    expect(colourNow()).toBe('FF0000');
    pointer(area, 'pointerdown', 50, 0);
    expect(colourNow()).toBe('FF8080');
    pointer(area, 'pointermove', 400, 100);
    expect(colourNow()).toBe('000000');
    pointer(area, 'pointermove', 100, -10);
    expect(onEnd).not.toHaveBeenCalled();
    pointer(area, 'pointerup');
    expect(onEnd).toHaveBeenCalledTimes(1);
    pointer(asDraggable(HUE), 'pointerdown', 0);
    expect(colourNow()).toBe('FF0000');
  });

  it('keeps the hue through black and grey', () => {
    render(<Area start="0000FF" />);
    const area = asDraggable(AREA);
    pointer(area, 'pointerdown', 0, 50);
    expect(colourNow()).toBe('808080');
    pointer(area, 'pointermove', 100, 100);
    expect(colourNow()).toBe('000000');
    pointer(area, 'pointermove', 100, 0);
    expect(colourNow()).toBe('0000FF');
  });

  it('ends a movement when the focus leaves before the key comes up, and leaves a drag alone', () => {
    const onEnd = jest.fn();
    render(<Area start="FF0000" onEnd={onEnd} />);
    const area = screen.getByRole('slider', { name: AREA });
    fireEvent.blur(area);
    expect(onEnd).not.toHaveBeenCalled();
    fireEvent.keyDown(area, { key: 'ArrowLeft' });
    fireEvent.blur(area);
    fireEvent.blur(area);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('moves with the arrow keys, further with Shift, and says the value', () => {
    const onEnd = jest.fn();
    render(<Area start="FF0000" onEnd={onEnd} />);
    const area = screen.getByRole('slider', { name: AREA });
    fireEvent.keyDown(area, { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(area, { key: 'ArrowDown' });
    fireEvent.keyDown(area, { key: 'ArrowDown' });
    fireEvent.keyDown(area, { key: 'ArrowUp' });
    fireEvent.keyDown(area, { key: 'ArrowRight' });
    expect(area).toHaveAttribute('aria-valuetext', 'Strength 91%, brightness 99%');
    fireEvent.keyDown(area, { key: 'ArrowLeft', ctrlKey: true });
    fireEvent.keyDown(area, { key: 'Tab' });
    fireEvent.keyUp(area, { key: 'Tab' });
    expect(onEnd).not.toHaveBeenCalled();
    fireEvent.keyUp(area, { key: 'ArrowLeft' });
    expect(onEnd).toHaveBeenCalledTimes(1);
    const hue = screen.getByRole('slider', { name: HUE });
    fireEvent.keyDown(hue, { key: 'ArrowDown' });
    expect(hue).toHaveAttribute('aria-valuetext', '0 degrees');
    fireEvent.keyDown(hue, { key: 'ArrowRight', shiftKey: true });
    expect(hue).toHaveAttribute('aria-valuetext', '10 degrees');
  });

  it.each([
    ['333333', HUE, 'ArrowRight'],
    ['ff0000', AREA, 'ArrowRight'],
    ['000000', AREA, 'ArrowDown'],
  ])('picks nothing when a key leaves %s as it is', (value, name, key) => {
    const onChange = jest.fn();
    render(<ColourArea label="Text colour" value={value} onChange={onChange} onChangeEnd={jest.fn()} />);
    fireEvent.keyDown(screen.getByRole('slider', { name }), { key });
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ['333333', HUE, 50, 0],
    ['ff0000', AREA, 100, 0],
    ['000000', AREA, 50, 100],
  ])('picks nothing when a drag leaves %s as it is', (value, name, x, y) => {
    const onChange = jest.fn();
    render(<ColourArea label="Text colour" value={value} onChange={onChange} onChangeEnd={jest.fn()} />);
    pointer(asDraggable(name), 'pointerdown', x, y);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('slider', { name: HUE })).toHaveAttribute('aria-valuenow', name === HUE ? '180' : '0');
  });

  it('picks the first colour again when a drag comes back to it before the page is drawn', () => {
    const onChange = jest.fn();
    render(<ColourArea label="Text colour" value="FF0000" onChange={onChange} onChangeEnd={jest.fn()} />);
    const area = asDraggable(AREA);
    act(() => {
      pointer(area, 'pointerdown', 50, 0);
      pointer(area, 'pointermove', 100, 0);
    });
    expect(onChange.mock.calls).toEqual([['FF8080'], ['FF0000']]);
  });

  it('follows a colour that changes elsewhere, and keeps the hue when that is a grey', () => {
    render(<Area start="0000FF" />);
    fireEvent.change(screen.getByLabelText('From outside'), { target: { value: '00FF00' } });
    expect(screen.getByRole('slider', { name: HUE })).toHaveAttribute('aria-valuenow', '120');
    fireEvent.change(screen.getByLabelText('From outside'), { target: { value: '777777' } });
    expect(screen.getByRole('slider', { name: HUE })).toHaveAttribute('aria-valuenow', '120');
    expect(screen.getByRole('slider', { name: AREA })).toHaveAttribute('aria-valuenow', '0');
  });

  it('takes a colour of the theme with one press', () => {
    const onEnd = jest.fn();
    render(<Area swatches={() => ['1A4E8A']} onEnd={onEnd} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use 1A4E8A' }));
    expect(colourNow()).toBe('1A4E8A');
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

function show(state: ColourState, properties: Partial<ColourFieldProperties> = {}) {
  const calls = { onPick: jest.fn(), onText: jest.fn(), onNone: jest.fn() };
  render(<ColourField label="Text colour" state={state} text="" {...calls} {...properties} />);
  return calls;
}

const swatch = () => screen.getByRole('button', { name: /Pick a colour/ });

describe('ColourField', () => {
  it.each<[ColourState, string, string]>([
    [{ kind: 'colour', colour: '1A4E8A' }, '1A4E8A', '#1A4E8A'],
    [{ kind: 'none' }, 'none', ''],
    [{ kind: 'unset' }, 'not set', ''],
    [{ kind: 'not-accepted' }, 'not a colour', ''],
    [{ kind: 'calculated', colour: '333333' }, 'calculated', '#333333'],
    [{ kind: 'calculated' }, 'calculated', ''],
    [{ kind: 'colour', colour: 'red;background:url(x)' }, 'red;background:url(x)', ''],
  ])('says %j as %s, and paints a colour only', (state, words, paint) => {
    show(state);
    expect(swatch()).toHaveAccessibleName(`Text colour: ${words}. Pick a colour`);
    const probe = document.createElement('i');
    probe.style.background = paint;
    expect(swatch().style.background).toBe(probe.style.background);
  });

  it('opens the area with one press, ready for the keys, and picks once per movement', () => {
    const { onPick } = show({ kind: 'colour', colour: 'FF0000' }, { text: 'FF0000' });
    fireEvent.click(swatch());
    const area = screen.getByRole('slider', { name: AREA });
    expect(area).toHaveFocus();
    fireEvent.keyDown(area, { key: 'ArrowLeft' });
    fireEvent.keyDown(area, { key: 'ArrowLeft' });
    expect(screen.getByRole('textbox', { name: 'Text colour, code' })).toHaveValue('FF0505');
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.keyUp(area, { key: 'ArrowLeft' });
    expect(onPick.mock.calls).toEqual([['FF0505', expect.any(Symbol)]]);
  });

  it('picks when a drag holds still', () => {
    jest.useFakeTimers();
    const { onPick } = show({ kind: 'colour', colour: 'FF0000' }, { open: true });
    fireEvent.keyDown(screen.getByRole('slider', { name: AREA }), { key: 'ArrowLeft' });
    act(() => jest.advanceTimersByTime(ADJUSTMENT_PAUSE_MS));
    expect(onPick).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('closes the area with Escape and with a second press', () => {
    show({ kind: 'unset' });
    fireEvent.click(swatch());
    fireEvent.keyDown(screen.getByRole('slider', { name: AREA }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(swatch()).toHaveFocus();
    fireEvent.click(swatch());
    fireEvent.click(swatch());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the area at once inside a popup, with nothing left to open', () => {
    show({ kind: 'none' }, { open: true });
    expect(screen.getByRole('slider', { name: AREA })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Text colour: none' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('takes a typed code with Enter and offers no colour', () => {
    const { onText, onNone } = show({ kind: 'not-accepted' }, { text: 'bananas' });
    const code = screen.getByRole('textbox');
    expect(code).toHaveValue('bananas');
    expect(code).toBeInvalid();
    fireEvent.change(code, { target: { value: ' 00ff00 ' } });
    fireEvent.keyDown(code, { key: 'Enter' });
    fireEvent.blur(code);
    expect(onText.mock.calls).toEqual([['00ff00']]);
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(onNone).toHaveBeenCalledTimes(1);
  });

  it('brings the code back with Escape, and leaves the next Escape to what it is in', () => {
    const outside = jest.fn();
    const { onText } = show({ kind: 'colour', colour: '1A4E8A' }, { text: '1A4E8A' });
    document.addEventListener('keydown', outside, { once: true });
    const code = screen.getByRole('textbox');
    fireEvent.change(code, { target: { value: '12' } });
    fireEvent.keyDown(code, { key: 'Escape' });
    expect(code).toHaveValue('1A4E8A');
    expect(outside).not.toHaveBeenCalled();
    fireEvent.keyDown(code, { key: 'Escape' });
    expect(outside).toHaveBeenCalledTimes(1);
    fireEvent.blur(code);
    expect(onText).not.toHaveBeenCalled();
  });

  it('leaves the area closed once the colour can be changed again', () => {
    const field = (disabledReason?: string) => (
      <ColourField label="Text colour" state={{ kind: 'unset' }} text="" onPick={jest.fn()} onText={jest.fn()} disabledReason={disabledReason} />
    );
    const { rerender } = render(field());
    fireEvent.click(swatch());
    expect(screen.getByRole('slider', { name: AREA })).toBeInTheDocument();
    rerender(field('The connection is away'));
    rerender(field());
    expect(swatch()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('slider', { name: AREA })).toBeNull();
  });

  it('changes nothing for a reader', () => {
    const { onNone } = show({ kind: 'colour', colour: '1A4E8A' }, { disabledReason: 'You can read this theme but not change it' });
    expect(screen.queryByRole('button', { name: /Pick a colour/ })).toBeNull();
    expect(screen.getByRole('textbox')).toHaveAttribute('readonly');
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(onNone).not.toHaveBeenCalled();
  });
});
