import { useEffect } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { DraftInput } from '@/components/ui/draft-input';
import { useAdjustment } from '@/hooks/use-adjustment';

/** What a field is in, with a file that is closed when it goes away. */
function Page({ log, children }: { readonly log: string[]; readonly children: React.ReactNode }) {
  useEffect(() => () => void log.push('closed'), [log]);
  return <div>{children}</div>;
}

function Slider({ onWrite }: { readonly onWrite: (value: number) => void }) {
  const { adjust } = useAdjustment(onWrite);
  return <button onClick={() => adjust(5)}>Move</button>;
}

describe('a field that goes away with the page it is in', () => {
  it('sets what was typed while there still is a file', () => {
    const log: string[] = [];
    const { unmount } = render(<Page log={log}><DraftInput aria-label="Size" value="12" onCommit={(text) => log.push(text)} /></Page>);
    fireEvent.change(screen.getByRole('textbox', { name: 'Size' }), { target: { value: '14' } });
    unmount();
    expect(log).toEqual(['14', 'closed']);
  });

  it('writes a movement while there still is a file', () => {
    const log: string[] = [];
    const { unmount } = render(<Page log={log}><Slider onWrite={(value) => log.push(String(value))} /></Page>);
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    unmount();
    expect(log).toEqual(['5', 'closed']);
  });
});
