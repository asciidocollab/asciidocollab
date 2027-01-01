import { OpenItem } from '../src/assembly/open-item';
import { ALL_LISTS, fenceOf, isAttributeLine, itemOf } from '../src/reader/line-grammar';
import { LineList, LineReader } from '../src/reader/line-reader';
import { takeItemLines } from '../src/reader/list-item-lines';
import { linesOf } from '../src/reader/source-line';
import { nothingSpent } from '../src/reader/spent';
import { inOneGo, Pace } from '../src/reader/steps';
import { StructureRecorder } from '../src/reader/structure-recorder';

const STARTS = ['* item', '. item', 'term:: text', 'term::'];
const LINES = ['text', '  indented', '* item', '** nested', '. other', 'term:: text', 'word::', '+', '', '[.note]', '.Title', ':key: value', '----', '====', '// comment'];

/** Every way to put some of the lines one below the other. */
function* below(count: number): Generator<readonly string[]> {
  if (count === 0) yield [];
  else for (const lines of below(count - 1)) for (const line of LINES) yield [...lines, line];
}

/** The indices of the line that ends the first item in the block reader: the first that is handed back, and the first behind the attributes at its top. */
function endsInReader(lines: readonly string[]): readonly number[] {
  const reader = new LineReader(new LineList(linesOf(lines.join('\n'), 'main.adoc')));
  const start = reader.take();
  const item = start === undefined ? null : itemOf(start.text, ALL_LISTS);
  if (item === null) throw new Error('The first line starts no item.');
  inOneGo(takeItemLines(reader, item, new StructureRecorder('main.adoc', nothingSpent()), new Pace()));
  const back: string[] = [];
  for (let line = reader.take(); line !== undefined; line = reader.take()) back.push(line.text);
  const top = back.findIndex((text) => text !== '');
  const behind = back.findIndex((text) => text !== '' && !isAttributeLine(text));
  return [top, item.type === 'dlist' ? behind : top].map((index) => (index === -1 ? lines.length : lines.length - back.length + index));
}

/** The index of that line, found line by line. */
function endInOpenItem(lines: readonly string[]): number {
  const item = itemOf(lines[0], ALL_LISTS);
  if (item === null) throw new Error('The first line starts no item.');
  const open = new OpenItem(item, false);
  const end = lines.findIndex((line, index) => index > 0 && open.read(line, fenceOf(line)?.terminator ?? null) !== open);
  return end === -1 ? lines.length : end;
}

describe('OpenItem ends an item where the block reader does', () => {
  it.each(STARTS)('below `%s`, whatever four lines follow', (start) => {
    const wrong: string[] = [];
    for (const lines of below(4)) {
      const text = [start, ...lines, 'end'];
      if (!endsInReader(text).includes(endInOpenItem(text))) wrong.push(text.join('\n'));
    }
    expect(wrong.slice(0, 12)).toEqual([]);
  });
});
