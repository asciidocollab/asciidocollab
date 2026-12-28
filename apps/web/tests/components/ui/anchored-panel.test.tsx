import { useRef, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AnchoredPanel } from '@/components/ui/anchored-panel';
import { Button } from '@/components/ui/button';

/** A page with a button that opens a panel, and something else to press or focus. */
function Page() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={button} opens="panel" onClick={() => setOpen((shown) => !shown)}>Agents</Button>
      {open && (
        <AnchoredPanel anchor={button} label="Agents here" onClose={() => setOpen(false)}>
          <Button>Pause</Button>
        </AnchoredPanel>
      )}
      <Button>Elsewhere</Button>
    </>
  );
}

function openPanel(): HTMLElement {
  render(<Page />);
  fireEvent.click(screen.getByRole('button', { name: 'Agents' }));
  return screen.getByRole('dialog', { name: 'Agents here' });
}

/** A place in a text, 20 px high. */
function anchorAt(top: number) {
  return { getBoundingClientRect: () => new DOMRect(20, top, 40, 20), contains: () => false, focus: jest.fn() };
}

/** Open a panel at a place, with content of a height. */
function openAt(top: number, contentHeight: number) {
  jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(contentHeight);
  const anchor = { current: anchorAt(top) };
  const content = () => (
    <AnchoredPanel anchor={anchor} label="Colour" width="narrow" onClose={() => {}}>
      <Button>First</Button>
      <Button data-initial-focus="">Second</Button>
    </AnchoredPanel>
  );
  const { rerender } = render(content());
  return { anchor, panel: screen.getByRole('dialog'), rerender: () => rerender(content()) };
}

describe('AnchoredPanel', () => {
  it('takes the focus when it opens, from a button with a chevron', () => {
    expect(openPanel()).toHaveFocus();
    const button = screen.getByRole('button', { name: 'Agents' });
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button.querySelector('[data-opens-menu]')).not.toBeNull();
    expect(button.querySelector('[data-opens-dialog]')).toBeNull();
  });

  it('closes on Escape and gives the focus back to its button', () => {
    fireEvent.keyDown(openPanel(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Agents' })).toHaveFocus();
  });

  it('closes on a press elsewhere, not on one inside', () => {
    openPanel();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes when its button is pressed again', () => {
    openPanel();
    const button = screen.getByRole('button', { name: 'Agents' });
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes when the focus moves on, and stays while it moves inside', () => {
    openPanel();
    screen.getByRole('button', { name: 'Pause' }).focus();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.blur(screen.getByRole('button', { name: 'Pause' }), { relatedTarget: screen.getByRole('button', { name: 'Elsewhere' }) });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is drawn above everything, and stays when the window itself loses the focus', () => {
    const showPopover = jest.fn();
    HTMLElement.prototype.showPopover = showPopover;
    const panel = openPanel();
    expect(showPopover).toHaveBeenCalled();
    fireEvent.blur(panel, { relatedTarget: null });
    fireEvent.blur(panel, { relatedTarget: screen.getByRole('button', { name: 'Agents' }) });
    fireEvent.keyDown(panel, { key: 'a' });
    expect(panel).toBeInTheDocument();
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
  });

  describe('its place', () => {
    afterEach(() => jest.restoreAllMocks());

    it('is below a place in a text, and above it when it fits there only', () => {
      // The window of the tests is 768 px high.
      expect(openAt(100, 300).panel).toHaveStyle({ top: '126px', bottom: 'auto', left: '20px' });
      cleanup();
      expect(openAt(700, 300).panel).toHaveStyle({ top: 'auto', bottom: '74px', maxHeight: '688px' });
    });

    it('stays below when there is even less room above', () => {
      expect(openAt(100, 900).panel).toHaveStyle({ top: '126px', maxHeight: '636px' });
    });

    it('follows its anchor when anything scrolls', () => {
      const { anchor, panel } = openAt(100, 300);
      anchor.current = anchorAt(40);
      fireEvent.scroll(document.body);
      expect(panel).toHaveStyle({ top: '66px' });
    });

    it('follows its anchor when what is around it is drawn again', () => {
      const { anchor, panel, rerender } = openAt(100, 300);
      anchor.current = anchorAt(260);
      rerender();
      expect(panel).toHaveStyle({ top: '286px' });
    });

    it('gives the focus to the element that asks for it, and back to the place', () => {
      const { anchor, panel } = openAt(100, 300);
      expect(screen.getByRole('button', { name: 'Second' })).toHaveFocus();
      fireEvent.keyDown(panel, { key: 'Escape' });
      expect(anchor.current.focus).toHaveBeenCalled();
    });
  });
});
