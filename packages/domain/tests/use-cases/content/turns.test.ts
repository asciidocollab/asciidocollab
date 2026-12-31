import { inTurns } from '../../../src/use-cases/content/turns';

describe('inTurns', () => {
  it('lets others run when a turn is over, and only then', async () => {
    let now = 1000;
    const clock = jest.spyOn(performance, 'now').mockImplementation(() => now);
    const pauses = jest.spyOn(globalThis, 'setTimeout');
    try {
      const nextPart = inTurns();
      now += 24;
      await nextPart();
      expect(pauses).not.toHaveBeenCalled();
      now += 1;
      await nextPart();
      expect(pauses).toHaveBeenCalledTimes(1);
      now += 24;
      await nextPart();
      expect(pauses).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
      pauses.mockRestore();
    }
  });
});
