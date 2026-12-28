import { act, fireEvent, render, screen } from '@testing-library/react';
import { Tooltip } from '@/components/ui/tooltip';

describe('Tooltip', () => {
  it.each([false, true])('does not come back by itself when its text went while it was open, coming and going: %s', (comesAndGoes) => {
    const button = (content: string | undefined) => (
      <Tooltip content={content} comesAndGoes={comesAndGoes}>
        <button type="button">Save</button>
      </Tooltip>
    );
    const { rerender } = render(button('Not connected'));
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => screen.getByRole('button').focus());
    expect(screen.getByRole('tooltip')).toHaveTextContent('Not connected');
    rerender(button(undefined));
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => screen.getByRole('button').blur());
    rerender(button('Not connected'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('is inside the panel of its control, as the browser draws a panel above everything outside it', () => {
    render(
      <div popover="manual" data-testid="panel">
        <Tooltip content="Not available here">
          <button type="button">Save</button>
        </Tooltip>
      </div>
    );
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => screen.getByRole('button', { hidden: true }).focus());
    expect(screen.getByTestId('panel')).toContainElement(screen.getByRole('tooltip', { hidden: true }));
  });
});
