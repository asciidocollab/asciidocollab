import { attributesAtLines, readStructure, renderedLines, type DocumentStructure } from '@asciidocollab/asciidoc-core';

/** A formula that leaves it to the document how it is written: a `[stem]` block or a `stem:[]` macro. */
export interface StemFormula {
  /** The line it starts at, from 1. */
  readonly line: number;
  /** Whether it is a block, which the parser reads, and no macro in a text. */
  readonly isBlock: boolean;
  /** What a block names itself, as in `[stem,latexmath]`. */
  readonly own?: string;
}

/** The names of TeX. Every other one, and none, means AsciiMath, as in Asciidoctor. */
const TEX_NAMES: ReadonlySet<string | undefined> = new Set(['latexmath', 'latex', 'tex']);

/** What sets or unsets the notation of a document: an entry, which can stand in a condition of one line, or an assignment in its text. */
const SETS_STEM = /(?:^|\[):!?stem[!@]*:|\{set:stem[:!}]/im;

/** The fence of a table. */
const TABLE_FENCE = /^([|,:!])===/;

/** The mark a cell begins with, where a line has it in front of its first formula. */
const CELL_BEFORE_FORMULA = /^(?:(?!stem:\[)(?:\\.|[^\\|]))*\|/;

/** Where to ask for the notation of the formulas in a line. */
interface AskedPlace {
  /** The line to ask at. */
  readonly line: number;
  /** Whether that is in a cell. What the cell sets is known there to its text alone, which has it for its blocks as well. */
  readonly isInCell: boolean;
}

/**
 * Finds the title of the document, whose formulas are read with what the whole header sets.
 *
 * @returns The number of its line, and that of the empty line below the header. Without a title, nothing stands at the first.
 */
function findHeader({ events }: DocumentStructure, lines: readonly string[]): { readonly title: number; readonly end: number } {
  const title = events.find((event) => event.type === 'heading' && event.role === 'document');
  const line = title?.type === 'heading' ? title.place.line : 0;
  return { title: line, end: lines.indexOf('', line) + 1 };
}

/**
 * Says at which line to ask for what holds in each line of a table. A cell can be a document of its own, which starts
 * with what holds above the table. What it sets ends with it, but still holds above the line with the next cell.
 */
function findPlacesInTables({ blocks }: DocumentStructure, lines: readonly string[]): ReadonlyMap<number, number> {
  const places = new Map<number, number>();
  let end = 0;
  for (const { terminator, opening, closing } of blocks) {
    const separator = TABLE_FENCE.exec(terminator)?.[1];
    // A table in a cell belongs to the cell.
    if (separator === undefined || opening.line <= end) continue;
    end = closing?.line ?? lines.length;
    for (let line = opening.line + 1; line <= end; line++) {
      // In the other kinds of table, a line is a row.
      const startsCell = separator !== '|' || CELL_BEFORE_FORMULA.test(lines[line - 1]);
      places.set(line, startsCell ? opening.line : line);
    }
  }
  return places;
}

/**
 * Says at which line to ask for the notation of the formulas in each line. Outside tables, nothing changes it between two
 * lines that set nothing, so that one place is enough for all formulas between them, however many there are.
 *
 * @returns By line, for those with a formula that the renderer reads.
 */
function findPlaces(document: string, start: ReadonlyMap<string, string>, asked: readonly number[]): ReadonlyMap<number, AskedPlace> {
  const structure = readStructure(document, { file: '', attributes: start });
  const lines = document.split('\n');
  const { title, end } = findHeader(structure, lines);
  const inTables = findPlacesInTables(structure, lines);
  const rendered = renderedLines(document, start);
  const sets = lines.flatMap((line, index) => (SETS_STEM.test(line) ? [index + 1] : []));
  const places = new Map<number, AskedPlace>();
  let passed = 0;
  let place = 0;
  for (const line of asked.filter((one) => one !== title && rendered[one - 1] !== undefined)) {
    const inTable = inTables.get(line);
    const before = passed;
    while (sets[passed] < line) passed++;
    if (place === 0 || passed > before) place = line;
    places.set(line, { line: inTable ?? place, isInCell: inTable === line });
    if (inTable !== undefined) place = 0;
  }
  return places.set(title, { line: end, isInCell: false });
}

/**
 * Finds the formulas that are written in TeX, each by the value of `stem` at its place.
 *
 * @param text - The document, with its includes in place.
 * @param start - The attributes it starts with.
 * @param formulas - Those that do not say it by their own name, in their order.
 * @returns For each whether it is TeX.
 */
export function areInTex(text: string, start: ReadonlyMap<string, string>, formulas: readonly StemFormula[]): boolean[] {
  const asked = SETS_STEM.test(text) ? formulas.filter(({ own }) => own === undefined) : [];
  // With an empty line at the end, a header that is all of the document has an end as well.
  const document = `${text}\n`;
  const places = asked.length > 0 ? findPlaces(document, start, asked.map(({ line }) => line)) : new Map<number, AskedPlace>();
  const attributesAt = attributesAtLines(document, new Set([...places.values()].map((place) => place.line)), start);
  return formulas.map(({ line, isBlock, own }) => {
    const place = places.get(line);
    const at = place === undefined ? { parser: start, text: start } : attributesAt(place.line);
    return TEX_NAMES.has(own ?? (isBlock && place?.isInCell !== true ? at.parser : at.text).get('stem'));
  });
}
