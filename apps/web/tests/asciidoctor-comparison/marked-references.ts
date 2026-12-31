/**
 * References and images that each have a number, so that it can be looked up what Asciidoctor puts in the place of every
 * one of them. They are put between the pieces of another document, where values change, and where some are not seen.
 */

import type { ComparisonDocument, Dice } from './documents';

/** What stands right in front of a reference that is measured. */
export const REFERENCE_MARK = /Uv(\d+)v$/;

/** The file of an image that is measured. */
export const MARKED_IMAGE = /iv(\d+)\.png/;

const NAMES = ['k0', 'k1', 'k1', 'k2', 'k3', 'K1', 'x', 'nope', 'doctitle'];

/** Lines that set attributes, use them or show an image, with `#` for a number of its own and `@` for the mark of a reference. */
const LINES = [
  ':imagesdir: d#', ':imagesdir!:', '{set:imagesdir:d#}', 'image::iv#.png[]', 'image::{k1}iv#.png[]', 'image::iv#.png[imagesdir=e#]', 'see image:iv#.png[a] more', 'see image:{k1}iv#.png[]',
  ':k1: v# @{k2}', ':k2: v#', ':k1: v#', ':k1!:', ':k2: pass:q[_v#_]', ':k3: v# \\\n @{k1}', ':k3: pass:q[[@{k1}]*b* {k2}]\n\n@{k3}',
  '{set:k1:v#}', 'a {set:k2:v#}\nb @{k2}', '{counter:k1}', 'a pass:a[@{k1}] +@{k1}+ `@{k2}`', String.raw`\@{k1} @\{k1}`, '{set:k1:v#} [a @{k1}]++@{k1}++ [@{k1} x-]++{set:k1:v#}++', '{set:k1:v#} [@{k1}]*b* pass:q[[@{k1}]*b* @{k2}]',
  '[subs=attributes]\n----\n@{k1}\n----', '[subs=quotes]\n----\n[a @{k1}]*b* @{k2}\n----', '[subs=-attributes]\n[@{k1}]_a_ @{k1}', '[comment]\n@{k1}', '[[@{k1}]]', '[title="@{k1}"]', '.T @{k2} {set:k1:v#}\nimage::iv#.png[]',
  '[id=]\n.T @{k1}\nimage::iv#.png[]', '[id=]\n== S# @{k1}', 'include::@{k1}.adoc[]', 'include::text.adoc[tag=@{k1}]', 'ifeval::["@{k1}" == "a"]\nendif::[]',
  '|===\n|@{k1} a|@{k1}\n\n:k1: v#\n\n@{k1}\n|===', '|===\na|{set:k1:v#} @{k1}\n|===', '* @{k1}\n+\nimage::iv#.png[]', '* a @{k1} {set:k1:v#}\n@{k1}',
  // What is carried out ahead of the text, wherever it stands.
  '@{k1}\n\n* @{k1}\n\n[id=]\n== S# {set:k1:v#}', '@{k1}\n\n[id=]\n.T {counter:k1}\nimage::iv#.png[]', '@{k1}\n\n|===\na|{counter:k1}\n|===\n\n@{k1}',
  '|===\n2*a|@{k1}\n\n:k2: @{k1}\n\nimage::iv#.png[]\n|===', '|===\na|@{k1}\n\n[id=]\n== S# {set:k1:v#}{counter:k2}\n\n@{k1} @{k2}\n|===\n\n@{k2}',
];

/**
 * Where a reference can be put in a line: between two words, or at one end of it, but not in front of a directive, nor in
 * the line of a revision, whose number would take in the digits of the mark.
 */
const BESIDE_A_WORD = /(?<!^(?:.*,)?v\d.*)(?!.*,v\d|v\d)(?:(?<=[a-z0-9 ])(?=[ \n]|$)|(?<=[\n ])(?=[a-z])(?!include:))/gm;

/**
 * Puts marked references and images in a document.
 *
 * @param document - The document, whose own references and images stay as they are.
 * @param dice - Decides what stands where.
 * @returns A document with a few more lines and references in its text and its files.
 */
export function withMarks(document: ComparisonDocument, dice: Dice): ComparisonDocument {
  let count = 0;
  const next = (): string => String(++count);
  const added = (text: string, times: number): string => {
    let result = text;
    for (let time = 0; time < times; time++) {
      const isLine = dice(2) === 0;
      const places = [...result.matchAll(isLine ? /^/gm : BESIDE_A_WORD)];
      const at = places[dice(places.length)]?.index ?? 0;
      const line = (LINES[dice(LINES.length)] ?? '').replaceAll(/#(?=\D|$)/g, next).replaceAll('@', () => `Uv${next()}v`);
      result = result.slice(0, at) + (isLine ? line + (dice(3) === 0 ? '\n\n' : '\n') : `Uv${next()}v{${NAMES[dice(NAMES.length)] ?? 'x'}}`) + result.slice(at);
    }
    return result;
  };
  const text = added(document.text, 2 + dice(8));
  return { ...document, text, files: Object.fromEntries(Object.entries(document.files).map(([name, content]) => [name, name.endsWith('.adoc') && dice(3) === 0 ? added(content, 1 + dice(4)) : content])) };
}
