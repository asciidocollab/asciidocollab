import { inTurnOf } from '@/lib/in-turn';
import { pause } from '@/lib/steps';

describe('work that waits for its turn', () => {
  it('runs in its order, and never more of it at once than there is room for', async () => {
    const inTurn = inTurnOf(2);
    const started: number[] = [];
    const ends: ((result: number) => void)[] = [];
    const all = Array.from({ length: 5 }, (_, index) => inTurn(() => {
      started.push(index);
      return new Promise<number>((resolve) => { ends.push(resolve); });
    }));
    await pause();
    expect(started).toEqual([0, 1]);
    ends[1](1);
    await pause();
    expect(started).toEqual([0, 1, 2]);
    for (const at of [0, 2]) ends[at](at);
    await pause();
    for (const at of [3, 4]) ends[at](at);
    expect(await Promise.all(all)).toEqual([0, 1, 2, 3, 4]);
  });

  it('goes on behind work that fails', async () => {
    const inTurn = inTurnOf(1);
    const failed = inTurn(() => Promise.reject(new Error('gone')));
    const next = inTurn(() => Promise.resolve('here'));
    await expect(failed).rejects.toThrow('gone');
    expect(await next).toBe('here');
    expect(await inTurn(() => Promise.resolve('again'))).toBe('again');
  });
});
