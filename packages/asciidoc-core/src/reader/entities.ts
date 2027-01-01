/** The attributes that stand for a character Asciidoctor writes as an entity (`INTRINSIC_ATTRIBUTES`, `constants.js`). */
export const ENTITIES: ReadonlyMap<string, string> = new Map([
  ['plus', '&#43;'],
  ['nbsp', '&#160;'],
  ['deg', '&#176;'],
  ['zwsp', '&#8203;'],
  ['quot', '&#34;'],
  ['apos', '&#39;'],
  ['lsquo', '&#8216;'],
  ['rsquo', '&#8217;'],
  ['ldquo', '&#8220;'],
  ['rdquo', '&#8221;'],
  ['wj', '&#8288;'],
  ['brvbar', '&#166;'],
  ['pp', '&#43;&#43;'],
  ['cpp', 'C&#43;&#43;'],
  ['cxx', 'C&#43;&#43;'],
]);

/**
 * Replaces the characters HTML gives a meaning, as Asciidoctor does in every value it keeps.
 *
 * @param text - The text as it is written.
 * @returns The text with entities.
 */
export const withEntities = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * Puts characters in the place of the numbered entities such attributes stand for, to name a file. Asciidoctor.js looks
 * for a file with the entity in its name, which nobody has.
 *
 * @param text - A target with its references replaced.
 * @returns The name of the file.
 */
export const withCharacters = (text: string): string => text.replaceAll(/&#(\d{2,4});/g, (_, code: string) => String.fromCodePoint(Number(code)));

/**
 * Gives a text as the page shows it.
 *
 * @param text - One with the entities of {@link withEntities} or of attributes in it.
 * @returns It with the characters they stand for.
 */
export const asShown = (text: string): string => withCharacters(text).replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
