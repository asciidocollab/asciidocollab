import { STAMP_SETTLES_AFTER_MS, tokenOfReadText, tokenOfStamps } from '../../src/text/text-token';

const at = 1_000_000;
const stamp = (value: string, changedAt = 0) => ({ value, changedAt, size: 1 });

describe('the token of a text that some files hold', () => {
  it('is the same as long as the files are, and another one when any of them is another', () => {
    const token = tokenOfStamps([stamp('state 1'), stamp('file 1')], at, 'x');
    expect(token).not.toBeNull();
    expect(tokenOfStamps([stamp('state 1'), stamp('file 1')], at + 5000, 'x')).toBe(token);
    const others = [
      tokenOfStamps([stamp('state 2'), stamp('file 1')], at, 'x'),
      tokenOfStamps([stamp('state 1'), stamp('file 2')], at, 'x'),
      tokenOfStamps([stamp('state 1'), null], at, 'x'),
      tokenOfStamps([null, stamp('file 1')], at, 'x'),
      tokenOfStamps([stamp('state 1'), stamp('file 1')], at, 'y'),
    ];
    expect(new Set([token, ...others]).size).toBe(6);
  });

  it('is not given while a file is so young that a later write could leave the same stamp', () => {
    expect(tokenOfStamps([stamp('a', at - STAMP_SETTLES_AFTER_MS + 1), stamp('b')], at)).toBeNull();
    expect(tokenOfStamps([stamp('a'), stamp('b', at - STAMP_SETTLES_AFTER_MS + 1)], at)).toBeNull();
    expect(tokenOfStamps([stamp('a', at - STAMP_SETTLES_AFTER_MS)], at)).not.toBeNull();
    // A clock that runs behind that of the disk.
    expect(tokenOfStamps([stamp('a', at + 60_000)], at)).toBeNull();
  });
});

describe('the token of a text that was read', () => {
  it('is that of its files when they stayed as they were', () => {
    expect(tokenOfReadText('one', 'one')).toBe('one');
  });

  it.each([['one', 'two'], [null, 'one'], ['one', null], [null, null]])('is never given twice when they did not (%s, %s)', (before, after) => {
    const tokens = [tokenOfReadText(before, after), tokenOfReadText(before, after)];
    expect(new Set([...tokens, before, after]).size).toBe(before === after ? 3 : 4);
  });
});
