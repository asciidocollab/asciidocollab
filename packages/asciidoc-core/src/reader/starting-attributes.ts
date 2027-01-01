import { currentNameOf, isOlderName } from './entry-names';
import { MAX_INCLUDE_DEPTH } from './include-selection';
import { DEFAULT_DOCTYPE, defaultsBeside, MAN_PAGE } from './output-attributes';

/** The attribute that is there when the other is not: whether the title of the document is shown. */
const COUNTERPARTS = [['notitle', 'showtitle'], ['showtitle', 'notitle']] as const;

/** What the machine and the moment of the render decide. They are there without a value unless the host gives one. */
const OF_THE_MOMENT = [
  'docdir', 'user-home', 'docdate', 'doctime', 'docdatetime', 'docyear', 'localdate', 'localtime', 'localdatetime', 'localyear',
];

/** What Asciidoctor sets in every document that has not set it from outside (`DEFAULT_ATTRIBUTES`, `document.js`). */
const DEFAULTS: ReadonlyMap<string, string> = new Map([
  ['asciidoctor', ''],
  ['attribute-missing', 'skip'],
  ['attribute-undefined', 'drop-line'],
  ['prewrap', ''],
  ['sectids', ''],
  ['toc-placement', 'auto'],
  ['appendix-caption', 'Appendix'],
  ['appendix-refsig', 'Appendix'],
  ['caution-caption', 'Caution'],
  ['chapter-refsig', 'Chapter'],
  ['example-caption', 'Example'],
  ['figure-caption', 'Figure'],
  ['important-caption', 'Important'],
  ['last-update-label', 'Last updated'],
  ['note-caption', 'Note'],
  ['part-refsig', 'Part'],
  ['section-refsig', 'Section'],
  ['table-caption', 'Table'],
  ['tip-caption', 'Tip'],
  ['toc-title', 'Table of Contents'],
  ['untitled-label', 'Untitled'],
  ['version-label', 'Version'],
  ['warning-caption', 'Warning'],
  ['asciidoctor-version', '4.4.0'],
  ['max-include-depth', String(MAX_INCLUDE_DEPTH)],
  ['stylesdir', '.'],
  ...OF_THE_MOMENT.map((name) => [name, ''] as const),
]);

/** What says how the document is rendered, which no entry changes. */
export const ALWAYS_LOCKED: ReadonlySet<string> = new Set([
  'asciidoctor', 'asciidoctor-version', 'docdir', 'max-attribute-value-size', 'max-include-depth', 'user-home',
]);

/** What Asciidoctor sets when it is missing, although the render has unset it. */
const SET_ANYWAY: ReadonlySet<string> = new Set([
  ...ALWAYS_LOCKED,
  ...OF_THE_MOMENT,
  'doctype',
  `doctype-${DEFAULT_DOCTYPE}`,
  'stylesdir',
  'iconsdir',
  'outfilesuffix',
  'htmlsyntax',
]);

/** What a render says of the attributes before the document does. */
export interface GivenAttributes {
  /** Those it sets. */
  readonly given: ReadonlyMap<string, string>;
  /** The names no entry of the document changes. */
  readonly locked: ReadonlySet<string>;
  /** The names of what is added that the file around this one has unset. */
  readonly unset: ReadonlySet<string>;
  /** Whether it goes on in a document whose attributes were given, so that nothing is added. */
  readonly isPart: boolean;
}

/** The attributes a document starts with. */
export interface StartingAttributes {
  /** Their values by name. */
  readonly values: ReadonlyMap<string, string>;
  /** The names no entry of the document changes. */
  readonly locked: ReadonlySet<string>;
}

/** The values at the first line, but for what the render says of the title of the document. */
function startingValues({ given, locked, unset, isPart }: GivenAttributes, isManPage: boolean): Map<string, string> {
  const renamed = new Map([...given].map(([name, value]) => [currentNameOf(name), value]));
  if (isManPage) renamed.set('doctype', MAN_PAGE);
  const added = isPart ? [] : [...DEFAULTS, ...defaultsBeside(renamed)];
  const values = new Map([...added, ...renamed]);
  // An older name stays next to the current one only where the render locks it.
  for (const [name, value] of given) {
    if (isOlderName(name) && locked.has(name)) values.set(name, value);
  }
  // What the render has unset is locked without a value, and is not there although Asciidoctor has one for it.
  for (const name of locked) {
    if (!given.has(name) && !SET_ANYWAY.has(name)) values.delete(name);
  }
  for (const name of unset) {
    if (!renamed.has(name)) values.delete(name);
  }
  return values;
}

function lockedFromStart({ given, locked }: GivenAttributes, isManPage: boolean): Set<string> {
  const all = new Set([...[...locked].map((name) => currentNameOf(name)), ...ALWAYS_LOCKED]);
  if (given.has('embedded')) all.add('embedded');
  if (isManPage) all.add('doctype');
  return all;
}

/**
 * Finds the attributes a document starts with.
 *
 * @param start - What the render says of them. What Asciidoctor itself sets in every document is added.
 * @returns The attributes at the first line.
 */
export function startingAttributes(start: GivenAttributes): StartingAttributes {
  const { given, locked } = start;
  const isManPage = given.get('backend') === MAN_PAGE;
  const values = startingValues(start, isManPage);
  const allLocked = lockedFromStart(start, isManPage);
  // What the render says of one of the two it says of the other as well.
  const [said, other] = COUNTERPARTS.find(([name]) => given.has(name) || locked.has(name)) ?? [];
  if (said !== undefined && other !== undefined) {
    values.delete(other);
    if (locked.has(said)) allLocked.add(other);
    else allLocked.delete(other);
    if (!given.has(said)) values.set(other, '');
  } else if (given.has('embedded')) {
    values.set('notitle', '');
  }
  return { values, locked: allLocked };
}
