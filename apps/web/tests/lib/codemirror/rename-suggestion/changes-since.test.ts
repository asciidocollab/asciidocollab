import { ChangeSet, Text, type ChangeSpec } from '@codemirror/state';
import { ChangesSince } from '@/lib/codemirror/rename-suggestion/changes-since';

/** Makes some changes, each by one side, and tells what is known then. */
function after(start: string, ...steps: ReadonlyArray<readonly ['own' | 'others', ChangeSpec]>) {
  let text = Text.of(start.split('\n'));
  const since = new ChangesSince(text);
  for (const [side, spec] of steps) {
    const changes = ChangeSet.of(spec, text.length);
    text = changes.apply(text);
    since.add(changes, text, side === 'own');
  }
  return { since, text: text.toString(), without: since.textOfOthers.toString() };
}

/** Something else in place of so many words. */
const everywhere = (count: number): ['own', ChangeSpec] => ['own', Array.from({ length: count }, (_, index) => ({ from: 2 * index, to: 2 * index + 1, insert: 'b' }))];

describe('the changes since some moment', () => {
  test('are none at first', () => {
    const { since, without } = after('abc');
    expect([since.hasOwn, since.hasOthers, without, since.placeWithoutOwn(2)]).toEqual([false, false, 'abc', 2]);
  });

  test('leave the text of the others without what was done here', () => {
    const { since, text, without } = after('one\ntwo', ['own', { from: 3, insert: ' x' }], ['others', { from: 6, to: 9, insert: 'four' }], ['own', { from: 0, insert: '> ' }]);
    expect(text).toBe('> one x\nfour');
    expect(without).toBe('one\nfour');
    expect([since.hasOwn, since.hasOthers]).toEqual([true, true]);
    expect(since.placeWithoutOwn(text.indexOf('four'))).toBe(without.indexOf('four'));
  });

  test('keep apart what others change again', () => {
    expect(after('a b', ['own', { from: 3, insert: '!' }], ['others', { from: 0, to: 1, insert: 'cc' }], ['others', { from: 0, to: 2, insert: 'd' }]).without).toBe('d b');
  });

  test('go on when others change what was typed here', () => {
    const { since, text, without } = after('a z', ['own', { from: 1, insert: ' long' }], ['others', { from: 3, to: 5 }], ['others', { from: 2, insert: 'x' }], ['own', { from: 0, insert: '>' }], ['others', { from: 7, to: 8, insert: 'y' }]);
    expect(text).toBe('>a xlg y');
    expect(without.at(-1)).toBe('y');
    expect(since.placeWithoutOwn(text.length)).toBe(without.length);
  });

  test('tell who did what where many places were changed here', () => {
    const { since, text, without } = after('a '.repeat(1000), everywhere(1000), ['others', { from: 2000, insert: 'end' }]);
    expect(text).toBe(`${'b '.repeat(1000)}end`);
    expect([since.isUnclear, since.hasOwn, since.hasOthers, without]).toEqual([false, true, true, `${'a '.repeat(1000)}end`]);
  });

  test('tell only that something was done where it is in more places than can be followed', () => {
    const following = [jest.spyOn(ChangeSet.prototype, 'compose'), jest.spyOn(ChangeSet.prototype, 'map')];
    const { since } = after('a '.repeat(30_000), everywhere(30_000), ['own', { from: 0, insert: 'x' }]);
    expect([since.isUnclear, since.hasOwn, since.hasOthers]).toEqual([true, true, false]);
    since.add(ChangeSet.of({ from: 0, insert: 'y' }, 60_001), Text.of(['y']), false);
    expect([since.isUnclear, since.hasOwn, since.hasOthers, since.textOfOthers.length]).toEqual([true, true, true, 0]);
    // Nothing goes through all these places again.
    for (const one of following) {
      expect(one).not.toHaveBeenCalled();
      one.mockRestore();
    }
  });

  test('always lead to the text there is, whoever changes what', () => {
    let seed = 7;
    const upTo = (count: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((seed / 2_147_483_648) * count);
    };
    for (let run = 0; run < 300; run++) {
      let text = Text.of(['0123456789']);
      const since = new ChangesSince(text);
      let own = 0;
      for (let step = 0; step < 12; step++) {
        const from = upTo(text.length + 1);
        const isOwn = upTo(2) === 0;
        const changes = ChangeSet.of({ from, to: Math.min(text.length, from + upTo(3)), insert: 'abc'.slice(0, upTo(4)) }, text.length);
        text = changes.apply(text);
        since.add(changes, text, isOwn);
        own += isOwn ? 1 : 0;
        for (let place = 0; place <= text.length; place++) expect(since.placeWithoutOwn(place)).toBeLessThanOrEqual(since.textOfOthers.length);
      }
      if (own === 0) expect(since.textOfOthers.eq(text)).toBe(true);
    }
  });
});
