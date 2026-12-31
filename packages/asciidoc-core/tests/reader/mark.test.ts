import { isAtOrBehind } from '../../src/reader/mark';
import type { OpenFile } from '../../src/reader/preprocessor';

type Position = Parameters<typeof isAtOrBehind>[0];

const openAt = (name: string, at: number, repeat = 0): OpenFile => ({ name, repeat, at, lines: [], back: null, isRead: true, maxDepth: 64 });

const place = (at: number, ...files: readonly OpenFile[]): Position => ({ document: openAt('main.adoc', at), files, held: null });

describe('Which of two places of a document comes first', () => {
  it('is decided by the line of the document', () => {
    expect(isAtOrBehind(place(4), place(3))).toBe(true);
    expect(isAtOrBehind(place(3), place(4))).toBe(false);
  });

  it('is decided by the line of the included file where both are in it', () => {
    expect(isAtOrBehind(place(3, openAt('a.adoc', 2)), place(3, openAt('a.adoc', 1)))).toBe(true);
    expect(isAtOrBehind(place(3, openAt('a.adoc', 1)), place(3, openAt('a.adoc', 2)))).toBe(false);
    expect(isAtOrBehind(place(3, openAt('a.adoc', 2)), place(3, openAt('a.adoc', 2)))).toBe(true);
  });

  it('puts the end of an include behind every line of the included file', () => {
    expect(isAtOrBehind(place(3), place(3, openAt('a.adoc', 9)))).toBe(true);
    expect(isAtOrBehind(place(3, openAt('a.adoc', 9)), place(3))).toBe(false);
  });

  it('is not known where one line includes different files', () => {
    const [one, other] = [place(3, openAt('a.adoc', 1)), place(3, openAt('b.adoc', 1))];
    expect(isAtOrBehind(one, other)).toBe(false);
    expect(isAtOrBehind(other, one)).toBe(false);
  });

  it('is not known where one line includes the same file at another time', () => {
    expect(isAtOrBehind(place(3, openAt('a.adoc', 5, 1)), place(3, openAt('a.adoc', 1, 0)))).toBe(false);
  });
});
