import { valueAsText } from '../../src/reader';
import { read } from './reading';

/** What `{v}` reads as with this entry above it. */
const shown = (value: string): string => {
  const uses = read(`:v: ${value}\n\n{v}`).markup.flatMap((text) => text.uses ?? []);
  return valueAsText(uses.find(({ kind }) => kind === 'reference')?.value ?? '(none)');
};

describe('the value somebody reads where an attribute is used', () => {
  it.each([
    ['Atlas', 'Atlas'], ['pass:q[*bold*]', 'bold'], ['pass:q[a `b` _c_]', 'a b c'], ['a & b', 'a & b'], ['x < y > z', 'x < y > z'], ['<b>', '<b>'], ['pass:[<b>x</b>]', 'x'],
    ['&#174; and &#xAE; and &#8482;', '\u{AE} and \u{AE} and \u{2122}'], [String.raw`\&#174;`, '&#174;'], ['&eacute; &amp; &x;', '&eacute; & &x;'], ['&#1;', '&#1;'],
    ['*bold* (C) ->', '*bold* (C) ->'],
  ])('of `:v: %s` is `%s`', (value, text) => {
    expect(shown(value)).toBe(text);
  });
});
