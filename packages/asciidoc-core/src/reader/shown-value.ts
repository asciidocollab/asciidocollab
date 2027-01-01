import { asShown } from './entities';

const TAG = /<[^<>]*>/g;

/** A character reference in a value, whose `&` was written as text; the page takes it for one again (`REPLACEMENTS`). */
const WRITTEN_REFERENCE = /(\\)?&amp;((?:[a-z]{2,}\d{0,2}|#\d{2,5}|#x[\da-f]{2,5});)/gi;

const NUMBERED = /&#(?:(\d{2,5})|x([\da-f]{2,5}));/gi;

/**
 * Says what somebody reads on the page where an attribute is used.
 *
 * @param value - The value as the reader gives it, with the entities and the tags the page is written with.
 * @returns It without tags, and with the characters that numbers and `&amp;`, `&lt;` and `&gt;` stand for. A name as in
 *   `&eacute;` stays as it is.
 */
export function valueAsText(value: string): string {
  const read = value
    .replaceAll(TAG, '')
    .replaceAll(
      WRITTEN_REFERENCE,
      (_, escape: string | undefined, name: string) => `${escape === undefined ? '&' : '&amp;'}${name}`,
    );
  return asShown(
    read.replaceAll(NUMBERED, (_, decimal: string | undefined, hexadecimal: string) =>
      String.fromCodePoint(decimal === undefined ? Number.parseInt(hexadecimal, 16) : Number(decimal)),
    ),
  );
}
