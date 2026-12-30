import { partsOf, selectNumberedLines, selectTaggedLines } from './include-selection';
import { textOf, type ListedAttributes } from './attribute-list';
import { BYTE_ORDER_MARK, FileLines, offsetIn, partOf, withoutTrailingBlanks, type SourceLine } from './source-line';

/** Wider indents than anybody writes are cut, so that one number cannot fill the memory. */
const MAX_INDENT = 100;

/**
 * The lines of a file as a selection counts them: with the blanks at their ends, by which a tag may be none, and with a
 * lone `\r` as a character like any other.
 */
const countedLines = (content: string, file: string, files: FileLines): readonly SourceLine[] => files.once(JSON.stringify(['counted', file]), content, () => {
  const all = files.of(content, file, false);
  const counted: SourceLine[] = [];
  for (const line of all) {
    const above = counted.at(-1);
    if (above !== undefined && content[line.from - 1] === '\r') counted[counted.length - 1] = { ...above, text: content.slice(above.from, line.from + line.text.length) };
    else counted.push(line);
  }
  if (counted.at(-1)?.text === '') counted.pop();
  return counted;
}) ?? [];

/** The tags an include asks for or leaves out. */
function namedTags(attributes: ListedAttributes): string[] {
  const tag = textOf(attributes, 'tag');
  return (tag === undefined ? partsOf(textOf(attributes, 'tags') ?? '') : [tag]).filter((name) => name !== '' && name !== '!');
}

/**
 * Tells whether an include asks for some lines of a file only, by which the file is not on the page for the links to it.
 * One that names the numbers of all lines asks for some all the same, and one for `**` does not.
 *
 * @param attributes - What stands between the brackets of the directive.
 * @returns True where a part of the file is asked for.
 */
export function asksForPart(attributes: ListedAttributes): boolean {
  if (attributes.has('partial-option')) return true;
  const numbers = textOf(attributes, 'lines');
  if (numbers !== undefined) return selectNumberedLines([], numbers) !== null;
  const names = namedTags(attributes);
  return names.length > 0 && !(names.includes('**') && names.every((name) => name === '**' || name === '*'));
}

/** The lines an include asks for by number or tag, or null where it asks for all of them. */
function selectedLines(content: string, file: string, attributes: ListedAttributes, files: FileLines): readonly SourceLine[] | null {
  const numbers = textOf(attributes, 'lines');
  // A selection by number that names none still keeps one by tag from being asked for.
  if (numbers !== undefined) return files.once(JSON.stringify(['lines', numbers, file]), content, () => selectNumberedLines(countedLines(content, file, files), numbers));
  const names = namedTags(attributes);
  if (names.length === 0) return null;
  return files.once(JSON.stringify(['tags', names, file]), content, () => selectTaggedLines(countedLines(content, file, files), names));
}

/**
 * Leaves out what stands above a document between two lines of `---` or `+++` (`skip-front-matter`).
 *
 * @param lines - The lines of a file.
 * @returns The lines below the front matter, or all of them where there is none or it does not end.
 */
export function withoutFrontMatter(lines: readonly SourceLine[]): readonly SourceLine[] {
  const mark = lines[0]?.text;
  if (mark !== '---' && mark !== '+++') return lines;
  return lines.slice(lines.findIndex((line, index) => index > 0 && line.text === mark) + 1);
}

/** Gives the lines another indent, keeping how far they stand apart (`indent=` on an include). */
function withIndent(lines: readonly SourceLine[], indent: number): SourceLine[] {
  let common = Infinity;
  for (const { text } of lines) if (text !== '') common = Math.min(common, text.length - text.trimStart().length);
  const blanks = ' '.repeat(indent);
  return lines.map((line) => (line.text === '' ? line : { ...line, text: blanks + line.text.slice(common), from: offsetIn(line, common), added: indent }));
}

/**
 * The lines an include directive puts in its place (`PreprocessorReader.pushInclude`).
 *
 * @param content - The text of the file.
 * @param file - The name its lines carry.
 * @param trims - Whether it is AsciiDoc, where the blanks at the end of a line mean nothing.
 * @param attributes - What stands between the brackets of the directive.
 * @param files - Those whose lines are known already.
 * @returns The lines. The last is blank when a selection reaches the line break at the end of the file.
 */
export function includedLines(content: string, file: string, trims: boolean, attributes: ListedAttributes, files = new FileLines()): readonly SourceLine[] {
  // The line break at the end of a file starts no line. One that holds only blanks is a line all the same.
  const selected = selectedLines(content, file, attributes, files);
  const all = selected ?? files.of(content, file, trims);
  let lines = selected === null && (content === '' || /[\r\n]$/.test(content)) ? all.slice(0, -1) : all;
  if (selected !== null && trims) lines = lines.map((line) => ({ ...line, text: withoutTrailingBlanks(line.text) }));
  const [first] = lines;
  // The mark of the encoding goes from the first line that is taken, wherever that stands in the file.
  if (selected !== null && first !== undefined && first.number > 1 && first.text.startsWith(BYTE_ORDER_MARK)) lines = [partOf(first, 1), ...lines.slice(1)];
  if (attributes.has('skip-front-matter-option')) lines = withoutFrontMatter(lines);
  const indent = textOf(attributes, 'indent');
  if (indent === undefined || lines.length === 0) return lines;
  const width = Number.parseInt(indent, 10) || 0;
  // Asciidoctor.js stops with an error at an indent below 0, by which AsciiDoc leaves the lines as they are.
  return width < 0 ? lines : withIndent(lines, Math.min(MAX_INDENT, width));
}
