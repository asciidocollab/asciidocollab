import { imagesWritten } from './inline-images';
import { blockMacroOf, directiveOf, entryOf } from './line-grammar';
import { passthroughsIn, rangeAt } from './passthroughs';
import type { SourceLine } from './source-line';
import { nextOf } from './stretches';
import type { FoundUse } from './use-collector';

/** What opens a use of an attribute, up to the end of its name. */
const OPENER = /(\\)?\{(?:(set|counter2?):!?)?([\p{Alphabetic}\p{N}\p{Pc}][\p{Alphabetic}\p{N}\p{Pc}-]*)/gu;
const BRACE = /\}/g;

/**
 * Finds the images in a stretch of a file as it is written.
 *
 * @param text - The stretch.
 * @param start - The offset it starts at.
 */
export function* imagesIn(text: string, start: number): Generator<Pick<FoundUse, 'kind' | 'name' | 'whole' | 'place'>> {
  for (const {
    whole: [from, to],
    target,
  } of imagesWritten(text)) {
    yield {
      kind: 'image',
      name: text.slice(...target),
      whole: { from: start + from, to: start + to },
      place: { from: start + target[0], to: start + target[1] },
    };
  }
}

/** What the uses of a line have in common that no reading shows. */
const UNREAD = { isShown: false, isInDocument: false } as const;

/** The attributes in a line by its text alone, outside its passthroughs. */
function* attributesWritten({ text, from: start }: SourceLine): Generator<Pick<FoundUse, 'kind' | 'name' | 'whole' | 'place' | 'value'>> {
  if (!text.includes('{')) return;
  const { all } = passthroughsIn(text, false);
  const closing = nextOf(text, BRACE);
  for (const { index, 0: opener, 1: backslash, 2: directive, 3: name } of text.matchAll(OPENER)) {
    const behind = index + opener.length;
    const end = closing(behind);
    if (end === undefined) return;
    if (backslash !== undefined || rangeAt(all, index) !== -1 || !(directive === undefined ? end[0] === behind : ':!}'.includes(text.charAt(behind)))) continue;
    const ranges = { whole: { from: start + index, to: start + end[1] }, place: { from: start + behind - name.length, to: start + behind } };
    yield { kind: directive === undefined ? 'reference' : 'definition', name, ...ranges };
  }
}

/**
 * Finds what a line uses that no reading shows, by its text alone: an author can show it.
 *
 * @param line - Any of a file.
 * @param file - The name of that file.
 */
export function* usesWritten(line: SourceLine, file: string): Generator<FoundUse> {
  const { text, number, from: start } = line;
  const all = { file, line: number, ...UNREAD };
  const whole = { from: start, to: start + text.length };
  const directive = directiveOf(text);
  if (directive?.isEscaped === false && directive.target !== '') {
    let from = start + directive.name.length + 2;
    const isInclude = directive.name === 'include';
    for (const name of isInclude ? [directive.target] : directive.target.split(/[+,]/)) {
      if (name !== '') yield { ...all, kind: isInclude ? 'include' : 'condition', name, whole, place: { from, to: from + name.length } };
      from += name.length + 1;
    }
  }
  const entry = entryOf(text);
  if (entry !== null) {
    const isUnset = /^!|!$/.test(entry.name);
    const from = start + (entry.name.startsWith('!') ? 2 : 1);
    const name = entry.name.replace(/^!|!$/, '');
    yield { ...all, kind: 'definition', name: name.toLowerCase(), whole, place: { from, to: from + name.length }, value: isUnset ? null : entry.value };
  }
  for (const use of attributesWritten(line)) yield { ...all, ...use };
  const macro = blockMacroOf(text);
  if (macro?.name === 'image') {
    yield {
      ...all,
      kind: 'image',
      name: macro.target,
      whole,
      place: { from: start + macro.start - 1 - macro.target.length, to: start + macro.start - 1 },
    };
  }
  for (const image of imagesIn(text, start)) yield { ...all, ...image };
}
