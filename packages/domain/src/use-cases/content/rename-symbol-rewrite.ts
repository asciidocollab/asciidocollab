import { definitionSymbols, type FileIds, type FoundUse, type Place, type TextRange } from '@asciidocollab/asciidoc-core';
import type { TextEdit } from '../../text/carry-over';
import { rangeOfName } from './name-range';

/**
 * Pure text-rewriting core for symbol renames: which places have a name, and what to write there. No repositories, no
 * I/O.
 */

/** What a file has of the two names of a rename. */
export interface NamesInFile {
  /** What to write where the old name stands. */
  readonly edits: readonly TextEdit[];
  /** How many definitions the old name has that a rename changes, without those that only give it a default. */
  readonly oldDefinitions: number;
  /** The same of the new name. */
  readonly newDefinitions: number;
  /** Whether a title has the new name for its id. */
  readonly isIdOfTitle: boolean;
}

/**
 * Takes the id out of the target of a cross reference.
 *
 * @param target - What stands in it, which can start with a file (`file.adoc#id`).
 * @returns The part behind the `#`, or all of it.
 */
export function xrefAnchorId(target: string): string {
  const hashIndex = target.indexOf('#');
  return hashIndex === -1 ? target : target.slice(hashIndex + 1);
}

/** Replace the id part of an xref target with `newName`, preserving any `file.adoc#` path prefix. */
function rewriteXrefTarget(target: string, newName: string): string {
  const hashIndex = target.indexOf('#');
  return hashIndex === -1 ? newName : target.slice(0, hashIndex + 1) + newName;
}

/**
 * Finds what an anchor rename changes in a file.
 *
 * @param content - The file's full text.
 * @param ids - What it defines and refers to.
 * @param oldName - The id so far.
 * @param newName - The one to be.
 * @param isRetypedHere - Whether the definition was a title of this file, which has the new name by now.
 * @returns The places, with an edit for the name alone in each.
 */
export function anchorNames(content: string, { symbols, references }: FileIds, oldName: string, newName: string, isRetypedHere = false): NamesInFile {
  const edits: TextEdit[] = [];
  const add = (place: TextRange | null, insert: string): void => {
    if (place !== null) edits.push({ from: place.from, to: place.to, insert });
  };
  for (const { kind, name, range, nameRange } of symbols) if (kind === 'anchor' && name === oldName) add(nameRange ?? rangeOfName(content, range, name), newName);

  // A `<<old>>` in a file with a title that has this id leads to that title, whose id a rename does not change. Only
  // where an anchor of the file has the name as well do the references follow it.
  // Of two titles with one text the first has the id. When that is the one that was retyped, the references led to it.
  const placeOf = (wanted: string): number => symbols.find(({ kind, name }) => kind === 'section' && name === wanted)?.range.from ?? Infinity;
  const isRetypedFirst = isRetypedHere && placeOf(newName) < placeOf(oldName);
  const leadsToTitle = !isRetypedFirst && placeOf(oldName) < Infinity && !symbols.some(({ kind, name }) => kind === 'anchor' && name === oldName);
  if (!leadsToTitle) {
    for (const { target, range, leadsToFile } of references) if (!leadsToFile && xrefAnchorId(target) === oldName) add(rangeOfName(content, range, target), rewriteXrefTarget(target, newName));
  }

  // A title whose id an anchor gives is one definition with it. The id of any other title belongs to its file alone.
  const definitions = definitionSymbols([...symbols], 'anchor');
  const count = (wanted: string): number => definitions.filter(({ kind, name }) => kind !== 'section' && name === wanted).length;
  return { edits, oldDefinitions: count(oldName), newDefinitions: count(newName), isIdOfTitle: definitions.some(({ kind, name }) => kind === 'section' && name === newName) };
}

/**
 * Finds the lines of the places that a rename changes, for a look at what the page shows there.
 *
 * @param content - The file's full text.
 * @param edits - The edits of it.
 * @param oldName - The name so far. An edit for a whole title has more than that in it and is left out.
 * @returns The offset of each name with the number of its line.
 */
export function placesOfEdits(content: string, edits: readonly TextEdit[], oldName: string): ReadonlyArray<Pick<Place, 'line' | 'from' | 'to'>> {
  let line = 1;
  let next = content.indexOf('\n');
  return edits.filter(({ from, to }) => to - from === oldName.length).toSorted((one, other) => one.from - other.from).map(({ from, to }) => {
    for (; next !== -1 && next < from; next = content.indexOf('\n', next + 1)) line++;
    return { line, from, to };
  });
}

const DIRECTIVE = /^(ifn?def|ifeval|endif)::([^[\n\r\u2028\u2029]*)\[(.*)$/gm;

/** The stretches of a text that are read only where an attribute is not set. */
function withoutAttribute(content: string, isNamed: (name: string) => boolean): TextRange[] {
  const found: TextRange[] = [];
  const open: Array<{ readonly from: number; readonly counts: boolean }> = [];
  for (const { 0: { length }, 1: directive, 2: names, 3: rest, index: from } of content.matchAll(DIRECTIVE)) {
    const text = rest.trimEnd();
    if (!text.endsWith(']')) continue;
    // With a `+` between the names, one that is set does not skip the lines.
    const counts = directive === 'ifndef' && names.split(',').some((name) => isNamed(name));
    if (directive === 'endif') {
      const region = open.pop();
      if (region?.counts) found.push({ from: region.from, to: from });
    } else if (directive === 'ifeval' || text === ']') open.push({ from, counts });
    else if (counts) found.push({ from, to: from + length });
  }
  for (const { from, counts } of open) if (counts) found.push({ from, to: content.length });
  return found;
}

/**
 * Finds the definitions of an attribute that replace a value it has, and not those that only give it a default
 * (`ifndef::name[:name: x]`), which belong to the attribute defined elsewhere.
 *
 * @param content - The file's full text.
 * @param uses - What it defines and uses.
 * @param isNamed - Tells the name of the attribute.
 * @returns Those definitions.
 */
export function ownDefinitions(content: string, uses: readonly FoundUse[], isNamed: (name: string) => boolean): readonly FoundUse[] {
  const definitions = uses.filter(({ kind, name }) => kind === 'definition' && isNamed(name));
  if (definitions.length === 0) return definitions;
  // Regions that start later end earlier or start behind the end: of those that start above a place the farthest end counts.
  const regions = withoutAttribute(content, isNamed).toSorted((one, other) => one.from - other.from);
  let next = 0;
  let end = 0;
  return definitions.toSorted((one, other) => one.place.from - other.place.from).filter(({ place }) => {
    for (; next < regions.length && regions[next].from <= place.from; next++) end = Math.max(end, regions[next].to);
    return place.to > end;
  });
}

/**
 * Compares names of attributes, for which capital and small letters are the same.
 *
 * @param wanted - The name to look for.
 * @returns Says of another name whether it is the same.
 */
export const isNamed = (wanted: string) => (name: string): boolean => name.toLowerCase() === wanted.toLowerCase();

/** What defines or asks for an attribute by its name. */
export const NAMES_ATTRIBUTE: ReadonlySet<FoundUse['kind']> = new Set(['definition', 'reference', 'condition']);

/**
 * Tells what stands at the places of an attribute, which has its name in capital or small letters.
 *
 * @param name - The name to look for.
 * @returns Says of a place whether it has that name.
 */
export function usesAttribute(name: string): (use: Pick<FoundUse, 'kind' | 'name'>) => boolean {
  const isWanted = isNamed(name);
  return (use) => NAMES_ATTRIBUTE.has(use.kind) && isWanted(use.name);
}

/**
 * Finds what an attribute rename changes in a file.
 *
 * @param content - The file's full text.
 * @param uses - What it defines and uses.
 * @param oldName - The name so far.
 * @param newName - The one to be.
 * @returns The places, with an edit for the name alone in each.
 */
export function attributeNames(content: string, uses: readonly FoundUse[], oldName: string, newName: string): NamesInFile {
  return {
    edits: uses.filter(usesAttribute(oldName)).flatMap(({ place }) => (content.slice(place.from, place.to) === newName ? [] : [{ ...place, insert: newName }])),
    oldDefinitions: ownDefinitions(content, uses, isNamed(oldName)).length,
    newDefinitions: ownDefinitions(content, uses, isNamed(newName)).length,
    isIdOfTitle: false,
  };
}
