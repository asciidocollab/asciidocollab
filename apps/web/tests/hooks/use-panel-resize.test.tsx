import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { usePanelResize } from '@/hooks/use-panel-resize';

const pointer = (clientX: number, button = 0) =>
  ({ clientX, button, pointerId: 1, preventDefault: jest.fn() }) as unknown as React.PointerEvent;
/** What a pointer does on the page. The test browser has no events of pointers, so the pointer is added. */
const moved = (type: string, { pointerId = 1, ...mouse }: MouseEventInit & { pointerId?: number } = {}) =>
  Object.assign(new MouseEvent(type, mouse), { pointerId });
const key = (k: string, shiftKey = false) =>
  ({ key: k, shiftKey, preventDefault: jest.fn() }) as unknown as React.KeyboardEvent;

beforeEach(() => localStorage.clear());

describe('usePanelResize', () => {
  it('starts at the initial width', () => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start' }));
    expect(result.current.width).toBe(200);
  });

  it('a start panel grows when the divider is dragged right', () => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start' }));
    act(() => result.current.onPointerDown(pointer(300)));
    act(() => { document.dispatchEvent(moved('pointermove', { clientX: 350, buttons: 1 })); });
    expect(result.current.width).toBe(250);
    act(() => { document.dispatchEvent(moved('pointerup')); });
    expect(result.current.isResizing).toBe(false);
  });

  it.each([
    ['the browser takes the pointer away', moved('pointercancel')],
    ['the divider goes away under the finger', moved('lostpointercapture')],
    ['the pointer moves without a button, as after a menu that kept the end of the press', moved('pointermove', { clientX: 380 })],
  ])('the drag is over when %s', (_case, end) => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start', storageKey: 'width' }));
    act(() => result.current.onPointerDown(pointer(300)));
    act(() => { document.dispatchEvent(moved('pointermove', { clientX: 350, buttons: 1 })); });
    act(() => { document.dispatchEvent(end); });
    act(() => { document.dispatchEvent(moved('pointermove', { clientX: 390, buttons: 1 })); });
    expect(result.current).toMatchObject({ width: 250, isResizing: false });
    expect(document.body.style.cursor).toBe('');
    expect(localStorage.getItem('width')).toBe('250');
  });

  it('another pointer neither leads the drag nor ends it', () => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start' }));
    act(() => result.current.onPointerDown(pointer(300)));
    act(() => {
      document.dispatchEvent(moved('pointermove', { pointerId: 2, clientX: 390, buttons: 0 }));
      document.dispatchEvent(moved('pointermove', { pointerId: 2, clientX: 390, buttons: 1 }));
      document.dispatchEvent(moved('pointerup', { pointerId: 2 }));
      document.dispatchEvent(moved('pointercancel', { pointerId: 2 }));
      document.dispatchEvent(moved('lostpointercapture', { pointerId: 2 }));
      result.current.onPointerDown({ ...pointer(310), pointerId: 2 });
      document.dispatchEvent(moved('pointermove', { pointerId: 2, clientX: 390, buttons: 1 }));
    });
    expect(result.current).toMatchObject({ width: 200, isResizing: true });
    act(() => { document.dispatchEvent(moved('pointermove', { clientX: 350, buttons: 1 })); });
    act(() => { document.dispatchEvent(moved('pointerup')); });
    expect(result.current).toMatchObject({ width: 250, isResizing: false });
  });

  it.each([1, 2])('a press with button %i starts no drag', (button) => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start' }));
    act(() => result.current.onPointerDown(pointer(300, button)));
    act(() => { document.dispatchEvent(moved('pointermove', { clientX: 350, buttons: 4 })); });
    expect(result.current).toMatchObject({ width: 200, isResizing: false });
  });

  it('an end panel grows when the divider is dragged left', () => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'end' }));
    act(() => result.current.onPointerDown(pointer(500)));
    act(() => { document.dispatchEvent(moved('pointermove', { clientX: 460, buttons: 1 })); });
    expect(result.current.width).toBe(240);
    act(() => { document.dispatchEvent(moved('pointerup')); });
  });

  it('clamps the width to [min, max]', () => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 150, max: 250, side: 'start' }));
    act(() => result.current.onPointerDown(pointer(0)));
    act(() => { document.dispatchEvent(moved('pointermove', { clientX: 5000, buttons: 1 })); });
    expect(result.current.width).toBe(250);
    act(() => { document.dispatchEvent(moved('pointermove', { clientX: -5000, buttons: 1 })); });
    expect(result.current.width).toBe(150);
    act(() => { document.dispatchEvent(moved('pointerup')); });
  });

  it('arrow keys resize (Shift = larger step), respecting the side', () => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start' }));
    act(() => result.current.onKeyDown(key('ArrowRight')));
    expect(result.current.width).toBe(208);
    act(() => result.current.onKeyDown(key('ArrowLeft', true)));
    expect(result.current.width).toBe(176);
  });

  it('ignores non-arrow keys', () => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start' }));
    act(() => result.current.onKeyDown(key('Enter')));
    expect(result.current.width).toBe(200);
  });

  it('works without a storageKey (no persistence)', () => {
    const { result } = renderHook(() => usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start' }));
    act(() => result.current.onPointerDown(pointer(100)));
    act(() => { document.dispatchEvent(moved('pointermove', { clientX: 130, buttons: 1 })); });
    act(() => { document.dispatchEvent(moved('pointerup')); });
    expect(result.current.width).toBe(230);
  });

  it('persists the width and restores it on a later mount', () => {
    const { result, unmount } = renderHook(() =>
      usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start', storageKey: 'k' }),
    );
    act(() => result.current.onKeyDown(key('ArrowRight')));
    expect(localStorage.getItem('k')).toBe('208');
    unmount();

    const { result: restored } = renderHook(() =>
      usePanelResize({ initialWidth: 200, min: 100, max: 400, side: 'start', storageKey: 'k' }),
    );
    expect(restored.current.width).toBe(208);
  });
});
