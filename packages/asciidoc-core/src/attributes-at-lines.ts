import { DocumentReadings, type FileViews, type IncludeResolver } from './reader';

/** The name the document is read under, and the start of the names of the files that are put into it to ask at their place. */
const DOCUMENT = '';
const PLACE = 'at-line-';

/**
 * An entry for a name that nothing asks for, the same at each place, so that the attributes do not grow with their number.
 * It does not unset the name, as the `!` for that starts a cell in a table within a cell.
 */
const ENTRY = ':at-line:';

/** Gives the text of a place. The other includes are in place already; one that is left names a file that cannot be read. */
const resolveInclude: IncludeResolver = (target) => (target.startsWith(PLACE) ? { file: target, content: ENTRY } : 'missing');

/** What goes on with the value of an attribute in the next line. */
const GOES_ON = / \\$/;

/** Finds for each line the one with the entry whose value it goes on with, or else the line itself. */
function startsOfEntries(lines: readonly string[]): number[] {
  const starts: number[] = [];
  for (const index of lines.keys()) starts.push(index > 0 && GOES_ON.test(lines[index - 1]) ? starts[index - 1] : index + 1);
  return starts;
}

/** What the blocks and the text find in effect at a line. */
export type AttributesAtLine = Pick<FileViews, 'blocks' | 'text'>;

/**
 * Finds the attributes in effect at some lines. Above each of them the document gets an include of an entry, which can
 * stand wherever a block starts and is text in a paragraph: the reader knows what holds where a file starts. The
 * document is walked once, however many lines there are.
 *
 * @param content - The document, with its includes in place.
 * @param asked - The numbers of the lines, from 1.
 * @param start - The attributes it starts with, the renderer's own among them.
 * @returns What holds at one of these lines. At one that the renderer leaves out it is what the document starts with.
 */
export function attributesAtLines(content: string, asked: ReadonlySet<number>, start: ReadonlyMap<string, string>): (line: number) => AttributesAtLine {
  const atStart = { blocks: start, text: start };
  if (asked.size === 0) return () => atStart;
  const lines = content.split('\n');
  const starts = startsOfEntries(lines);
  const places = new Set([...asked].map((line) => starts[line - 1]));
  const withPlaces = lines.flatMap((text, index) => (places.has(index + 1) ? [`include::${PLACE}${index + 1}[]`, text] : [text]));
  const readings = new DocumentReadings(withPlaces.join('\n'), { file: DOCUMENT, attributes: start, resolveInclude });
  return (line) => readings.startOf(`${PLACE}${starts[line - 1]}`) ?? atStart;
}
