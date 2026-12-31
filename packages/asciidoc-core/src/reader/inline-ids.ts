import { builtInCharacterAttribute } from '../attribute-substitution';
import { readAttributeList } from './attribute-list';
import type { AttributeUse } from './attribute-uses';
import { asShown } from './entities';
import type { Reading } from './read-options';
import { passthroughsIn, rangeAt } from './passthroughs';
import { nextOf } from './stretches';
import { placeIn, rangesOf, type MarkupText, type Place, type TextLine } from './structure';
import { readsCrossReferences, type Substitution } from './substitutions';

/** An anchor or a cross reference in a text. */
export interface InlineId {
  /** Which of the two it is. */
  readonly kind: 'anchor' | 'xref';
  /** The id it has or leads to. */
  readonly name: string;
  /** Where all of it stands. */
  readonly place: Place;
  /** False for an anchor the render only knows of: its paragraph is shown without the step that makes an id of it. */
  readonly isMade: boolean;
  /** Whether it stands in the list of an image or a link, which no pattern for anchors knows. */
  readonly isListed: boolean;
  /** For one with references in its name, what they stand for. Missing where the document has not kept that. */
  readonly values?: ReadonlyMap<string, string>;
}

/** A match in a text, and its name. */
interface Named {
  /** The index of its first character. */
  readonly index: number;
  /** All of it. */
  readonly text: string;
  /** The id. */
  readonly name: string;
}

/** The name of an anchor, and the label or the reference behind it. */
const NAME = String.raw`([\p{L}_:][\p{L}\p{N}_:.-]*)`;
const LABEL = String.raw`(?:,(?:[^[\]\n]|\[(?!\[)|\](?!\]))*)?`;

/** The forms of an anchor, each with its name in a group. */
const ANCHOR_FORMS = [
  String.raw`\[\[\[${NAME}${LABEL}\]\]\]`,
  String.raw`\[\[${NAME}${LABEL}\]\]`,
  String.raw`\[#${NAME}\]`,
  String.raw`anchor:([\p{L}_:](?:(?!anchor:)[\p{L}\p{N}_:.-])*)\[`,
];

/**
 * An anchor: an entry of a bibliography `[[[id,label]]]`, `[[id,reference]]`, `[#id]` or `anchor:id[]`. The first form
 * stands in front, so that its id is found from its own bracket. A label may hold single brackets, and ends at the first
 * two that close; no match goes on past the start of the next anchor.
 */
export const ANCHOR_RE = new RegExp(ANCHOR_FORMS.join('|'), 'gu');

/**
 * Finds the id of an anchor, whichever of the four forms it has.
 *
 * @param match - A match of {@link ANCHOR_RE}.
 * @returns The id, or `undefined` for a match without one.
 */
export function anchorId(match: RegExpMatchArray): string | undefined {
  return match[1] ?? match[2] ?? match[3] ?? match[4];
}

/** A cross reference, short or as a macro. */
const CROSS_REFERENCE = /<<([^,>\n<]+)(?:,[^>\n<]*)?>>|xref:((?:(?!xref:)[^[\n])+)\[/g;

/** An anchor with a blank before its brackets close, which {@link ANCHOR_RE} does not know. */
const ANCHOR_WITH_BLANK = /\[\[([\p{L}_:][\p{L}\p{N}_:.-]*) \]\]/gu;

/** The id in the brackets in front of a marked text, with roles before or behind it (`Substitutors.parseQuotedTextAttributes`). */
const ID_OF_MARKED = /\[(?:\.[^#,[\]\n]*)?#([^.,[\]\n]+)(?:[.,][^[\]\n]*)?\](?=[*_`#^~"'])/g;

/** Brackets that can have an id for an image or a link, and what stands in front of them then (`Substitutors.subMacros`). */
const LIST = /\[([^[\]\n]+)\]/g;
const WITH_ID = /\bid *=/;
const IMAGE_IN_FRONT = /(\\?)image:[^:\s]/;
const LINK_IN_FRONT = /(\\?)(?:(?:link|mailto):|(?:https?|file|ftp|irc):\/\/)/;

/** What a text without any anchor or cross reference has none of. */
const MAY_HOLD = /\[\[|\[[.#]|anchor:|<<|xref:|\bid *=/;
const MAY_HOLD_ID = /\[\[|\[[.#]|anchor:|\{set:|footnote|\bid *=/;

/** Whether a line can have an anchor in it, set an attribute to one, or give the page notes, which have an id as well. */
export const mayHoldIds = (text: string): boolean => MAY_HOLD_ID.test(text);

/** Whether a line can have a cross reference in it, or anything that {@link mayHoldIds} looks for. */
export const mayHoldLinks = (text: string): boolean => MAY_HOLD.test(text) || MAY_HOLD_ID.test(text);

/** What the id of an anchor stands behind, and what it ends before. */
const ANCHOR_OPENER = /\[\[|anchor:|\[#/g;
const ANCHOR_ID_END = /[[\],]/g;
const REFERENCE = /\{([\w-]+)\}/g;

/**
 * Puts the values of attributes into a text.
 *
 * @param text - Where the references stand. One to an attribute that is not set stays.
 * @param values - What the attributes stand for.
 * @returns The text the next step gets.
 */
export const withValues = (text: string, values: ReadonlyMap<string, string>): string =>
  text.replaceAll(REFERENCE, (reference, name: string) => values.get(name.toLowerCase()) ?? reference);

/** How long an id is as it is written, and all together with the values in them. More would be there only to take time. */
const MAX_WRITTEN_ID = 1000;
const MAX_LENGTH_OF_IDS = 1_000_000;

const isEscaped = (text: string, index: number): boolean => text[index - 1] === '\\';

/**
 * The anchors in a text, wherever it stands.
 *
 * @param text - Where they stand.
 * @returns All that look like one, but for those behind a backslash.
 */
export const anchorsWritten = (text: string): Named[] =>
  [ANCHOR_RE, ANCHOR_WITH_BLANK, ID_OF_MARKED].flatMap((pattern) =>
    [...text.matchAll(pattern)].flatMap((match) => {
      const name = pattern === ID_OF_MARKED ? match[1].trim() : anchorId(match);
      return name === undefined ||
        (match[0].startsWith('[#') && pattern !== ID_OF_MARKED) ||
        isEscaped(text, match.index)
        ? []
        : [{ index: match.index, text: match[0], name }];
    }),
  );

/**
 * The cross references in a text, wherever it stands.
 *
 * @param text - Where they stand.
 * @returns All that look like one, but for those behind a backslash.
 */
export const referencesWritten = (text: string): Named[] => [...text.matchAll(CROSS_REFERENCE)].flatMap((match) => {
  const name = (match[1] ?? match[2]).trim();
  return name === '' || isEscaped(text, match.index) ? [] : [{ index: match.index, text: match[0], name }];
});

/** The extension at the end of a path. */
export const EXTENSION = /\.[^./]+$/;

/** The index of the hash in what a cross reference is written with, or -1; that of a character such as `&#167;` is none. */
export function hashIn(target: string): number {
  const hash = target.indexOf('#');
  return target[hash - 1] === '&' ? -1 : hash;
}

/**
 * Whether a cross reference without a hash leads to a file (`Substitutors.subMacros`). In the compatibility mode none does.
 *
 * @param target - What it is written with.
 * @param isMacro - Whether that stands in an `xref:` macro and not between angle brackets.
 */
export const leadsToFile = (target: string, isMacro: boolean): boolean => isMacro && hashIn(target) === -1 && EXTENSION.test(target);

/** The ids that images and links have among their attributes. */
const idsInLists = (text: string, isCompatible: boolean): Named[] => [...text.matchAll(LIST)].flatMap(({ index, 0: list, 1: written }) => {
  if (!WITH_ID.test(written)) return [];
  const before = text.slice(Math.max(0, index - MAX_WRITTEN_ID), index);
  const behindLast = (marks: readonly string[]): string => before.slice(Math.max(...marks.map((mark) => before.lastIndexOf(mark))) + 1);
  const front = behindLast(['\n', '[', ']']);
  if (/\s/.test(front.at(-1) ?? ' ')) return [];
  // The name of an image can have blanks in it, but not an address.
  const macro = IMAGE_IN_FRONT.exec(front) ?? (isCompatible ? null : LINK_IN_FRONT.exec(behindLast(['\n', '[', ']', ' ', '\t'])));
  const name = macro?.[1] === '' ? readAttributeList(written).get('id')?.text : undefined;
  return name ? [{ index, text: list, name }] : [];
});

/** The step that makes an id of what is written as an anchor. */
const stepOf = (anchor: string): Substitution => (/^(?:\[\[|anchor:)/.test(anchor) ? 'macros' : 'quotes');

const keyOf = ({ file, from }: Place): string => `${from} ${file}`;

/**
 * Gets ready to look up what the references in a part of a text stand for.
 *
 * @param text - Holds the uses that were noted.
 * @returns A function that finds it for what is written at an index of a line, or null where a value was not kept.
 */
function valuesOf({ uses = [] }: MarkupText): (line: TextLine, from: number, written: string) => ReadonlyMap<string, string> | null {
  let byPlace: ReadonlyMap<string, AttributeUse> | null = null;
  return (line, from, written) => {
    byPlace ??= new Map(uses.map((use) => [keyOf(use.place), use]));
    const values = new Map<string, string>();
    for (const { index, 0: reference, 1: name } of written.matchAll(REFERENCE)) {
      const use = byPlace.get(keyOf(placeIn(line, from + index, from + index + reference.length)));
      if (use !== undefined && use.value === undefined) return null;
      if (use?.value) values.set(name.toLowerCase(), asShown(use.value));
    }
    return values;
  };
}

function findInlineIds(text: MarkupText, isCompatible: boolean, isParagraph: boolean): InlineId[] {
  const whole = text.lines.map((line) => line.text).join('\n');
  if (!MAY_HOLD.test(whole)) return [];
  const { all, read } = passthroughsIn(whole, isCompatible);
  const ranges = rangesOf(text.lines);
  const valuesIn = valuesOf(text);
  // Neither an anchor nor a reference goes over the end of a line.
  const found = (kind: InlineId['kind'], { index, text: written, name }: Named): InlineId => {
    const line = rangeAt(ranges, index);
    const from = index - ranges[line][0];
    const values = name.includes('{') ? valuesIn(text.lines[line], from, written) : null;
    return {
      kind,
      name,
      ...(values && { values }),
      place: placeIn(text.lines[line], from, from + written.length),
      isMade: kind === 'xref' || text.substitutions.includes(stepOf(written)),
      isListed: false,
    };
  };
  const readRanges = read.map(({ range }) => range);
  const anchors = anchorsWritten(whole).filter(({ index, text: written }) => (
    (text.substitutions.includes(stepOf(written)) || (isParagraph && stepOf(written) === 'macros')) && rangeAt(all, index) === -1
  ));
  const references = referencesWritten(whole).filter(({ index, text: written }) => {
    const steps = rangeAt(all, index) === -1 ? text.substitutions : (read[rangeAt(readRanges, index)]?.steps ?? []);
    return written.startsWith('<<') ? readsCrossReferences(steps) : steps.includes('macros');
  });
  const listed = text.substitutions.includes('macros') ? idsInLists(whole, isCompatible).filter(({ index }) => rangeAt(all, index) === -1) : [];
  return [
    ...anchors.map((anchor) => found('anchor', anchor)),
    ...listed.map((id) => ({ ...found('anchor', id), isMade: true, isListed: true })),
    ...references.map((reference) => found('xref', reference)),
  ];
}

/** What was found in the texts so far. Readings share those of the pieces they have in common. */
const FOUND = new WeakMap<MarkupText, { readonly mode: string; readonly ids: readonly InlineId[] }>();

/**
 * Finds the anchors and cross references of a text.
 *
 * @param text - One of those of a reading.
 * @param reading - What it belongs to.
 * @returns Those the render knows, if it shows the text.
 */
export function inlineIdsOf(text: MarkupText, reading: Pick<Reading, 'attributes' | 'lines'>): readonly InlineId[] {
  const [{ place }] = text.lines;
  const isCompatible = reading.attributes.has('compat-mode');
  // Asciidoctor looks for anchors in a paragraph whatever its `subs` say (`Parser.catalogInlineAnchors`).
  const isParagraph = reading.lines.get(place.file)?.[place.line - 1] === 'text';
  const mode = `${isCompatible} ${isParagraph}`;
  const known = FOUND.get(text);
  if (known?.mode === mode) return known.ids;
  const ids = findInlineIds(text, isCompatible, isParagraph);
  FOUND.set(text, { mode, ids });
  return ids;
}

/** The ids in a line that hold a reference to an attribute. */
function* idsWithReference(line: string): Generator<string> {
  const reference = nextOf(line, REFERENCE);
  const endOfId = nextOf(line, ANCHOR_ID_END);
  const opener = new RegExp(ANCHOR_OPENER);
  for (let match = opener.exec(line); match !== null; match = opener.exec(line)) {
    const from = opener.lastIndex;
    const end = endOfId(from)?.[0];
    if (end === undefined || end - from > MAX_WRITTEN_ID || (reference(from)?.[0] ?? Infinity) > end) continue;
    yield line.slice(from, end);
    opener.lastIndex = end;
  }
}

/**
 * The ids in a text that hold a reference to an attribute.
 *
 * @param text - Where they stand.
 * @returns The ids as they are written.
 */
export const idsToFill = ({ lines, substitutions }: MarkupText): string[] =>
  substitutions.includes('attributes') && substitutions.includes('macros')
    ? lines.flatMap(({ text }) => (text.includes('{') ? [...idsWithReference(text)] : []))
    : [];

/**
 * The ids of the anchors whose names an attribute gives. No rename can change them.
 *
 * @param reading - Of the document they stand in.
 * @returns The ids with each value the attribute has in the document.
 */
export const idsByAttribute = (reading: Pick<Reading, 'markup' | 'events' | 'shownAttributes'>): ReadonlySet<string> =>
  idsWithValues(new Set(reading.markup.flatMap((text) => idsToFill(text))), reading);

/**
 * Puts the values of attributes into ids.
 *
 * @param written - The ids as they are written.
 * @param reading - The document, whose entries give the values.
 * @returns The ids with each value the attribute has in the document.
 */
export function idsWithValues(written: ReadonlySet<string>, { events, shownAttributes }: Pick<Reading, 'events' | 'shownAttributes'>): ReadonlySet<string> {
  const ids = new Set<string>();
  if (written.size === 0) return ids;
  let length = 0;
  const values = new Map<string, Set<string>>();
  for (const event of events) {
    if (event.type === 'entry' && event.value !== null) {
      values.set(event.name, (values.get(event.name) ?? new Set()).add(event.value));
    }
  }
  const valueAtEnd = (name: string): string | undefined => {
    const value = shownAttributes.get(name);
    return value === undefined ? builtInCharacterAttribute(name) : asShown(value);
  };
  for (const id of written) {
    const filled = (name?: string, value?: string): string =>
      id.replaceAll(
        REFERENCE,
        (reference, one: string) => (one.toLowerCase() === name ? value : valueAtEnd(one.toLowerCase())) ?? reference,
      );
    const shown = filled();
    length += shown.length;
    ids.add(shown);
    if (length >= MAX_LENGTH_OF_IDS) return ids;
    for (const [, written] of id.matchAll(REFERENCE)) {
      const name = written.toLowerCase();
      for (const value of values.get(name) ?? []) {
        if (length >= MAX_LENGTH_OF_IDS) return ids;
        const one = filled(name, value);
        length += one.length;
        ids.add(one);
      }
    }
  }
  return ids;
}
