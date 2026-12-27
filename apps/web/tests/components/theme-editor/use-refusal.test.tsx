import { act, renderHook } from '@testing-library/react';
import { useRefusal } from '@/components/theme-editor/use-refusal';

describe('why a change was refused', () => {
  it('is said until the file or the choice is another one', () => {
    const file = {};
    const { result, rerender } = renderHook(({ about }) => useRefusal(...about), { initialProps: { about: [file, 'a'] } });
    expect(result.current[0]).toBeUndefined();
    act(() => result.current[1]('It cannot be read.'));
    rerender({ about: [file, 'a'] });
    expect(result.current[0]).toBe('It cannot be read.');
    rerender({ about: [file, 'b'] });
    expect(result.current[0]).toBeUndefined();
    act(() => result.current[1]('Not this one either.'));
    expect(result.current[0]).toBe('Not this one either.');
    rerender({ about: [{}, 'b'] });
    expect(result.current[0]).toBeUndefined();
  });

  it('is gone once a change was made', () => {
    const { result } = renderHook(() => useRefusal('a'));
    act(() => result.current[1]('It cannot be read.'));
    act(() => result.current[1](undefined));
    expect(result.current[0]).toBeUndefined();
  });
});
