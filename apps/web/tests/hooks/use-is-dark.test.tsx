import { act, renderHook } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { useIsDark } from '@/hooks/use-is-dark';

/** Writes the answer down. */
function Shown() {
  return String(useIsDark());
}

afterEach(() => document.documentElement.classList.remove('dark'));

describe('whether the app is dark', () => {
  it('follows the root element, whoever changes it', async () => {
    const { result } = renderHook(() => useIsDark());
    expect(result.current).toBe(false);
    await act(async () => document.documentElement.classList.add('dark'));
    expect(result.current).toBe(true);
    await act(async () => document.documentElement.classList.remove('dark'));
    expect(result.current).toBe(false);
  });

  it('is light where there is no page to look at', () => {
    document.documentElement.classList.add('dark');
    expect(renderToString(<Shown />)).toBe('false');
  });
});
