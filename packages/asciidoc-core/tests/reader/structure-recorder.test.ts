import type { AttributeUse } from '../../src/reader/attribute-uses';
import { usesOfCopy } from '../../src/reader/uses-of-copy';
import { nothingSpent } from '../../src/reader/spent';
import type { SourceLine } from '../../src/reader/source-line';
import { StructureRecorder } from '../../src/reader/structure-recorder';
import { NORMAL_SUBSTITUTIONS } from '../../src/reader/substitutions';
import { eventsOf, MAIN } from './reading';

/** A line that the reader has put in itself, which stands in no file. */
const PUT_IN: SourceLine = { text: 'word {a}', file: null, number: 1, from: 0 };
const WRITTEN: SourceLine = { ...PUT_IN, file: MAIN };

const newRecorder = (): StructureRecorder => new StructureRecorder(MAIN, nothingSpent());

const textWith = (line: SourceLine) => ({ substitutions: NORMAL_SUBSTITUTIONS, isNested: false, lines: [line], written: [line] });

describe('what is noted of a document', () => {
  it('has a condition for each name that one asks for, and none for a name that is missing', () => {
    const uses = eventsOf('use', 'ifdef::a,,b[]\nword\nendif::[]').flatMap((event) => event.uses);
    expect(uses.map(({ kind, name }) => `${kind} ${name}`)).toEqual(['condition a', 'condition b']);
  });

  it('has nothing of an id in a line that stands in no file, but for the number of ids', () => {
    const recorder = newRecorder();
    recorder.addTaken('one', PUT_IN);
    expect(recorder.takePart([]).events).toEqual([]);
    recorder.addTaken('two', WRITTEN);
    expect(recorder.takePart([]).events).toMatchObject([{ type: 'taken', id: 'two' }]);
  });

  it('has no title to change where none was found', () => {
    const recorder = newRecorder();
    recorder.showDocumentTitle({ shownTitle: 'One', namedTitle: 'One' });
    expect(recorder.takePart([]).events).toEqual([]);
  });

  it('has no text whose steps leave all markup alone', () => {
    const recorder = newRecorder();
    expect(recorder.addMarkup({ ...textWith(WRITTEN), substitutions: ['specialcharacters'] })).toBeNull();
    expect(recorder.addMarkup(textWith(WRITTEN))).toMatchObject({ isShown: true });
  });
});

describe('what is kept of a copy of some lines', () => {
  it('is what stands for its references, but nothing of a line that stands in no file', () => {
    const place = { file: MAIN, line: 1, from: 0, to: 8 };
    const namePlace = { ...place, from: 6, to: 7 };
    const uses: AttributeUse[] = [{ kind: 'reference', name: 'a', value: '1', place, namePlace }];
    const markupOf = (source: SourceLine) => ({ ...textWith(source), lines: [{ text: source.text, place, source }], isShown: true, uses });
    expect(usesOfCopy([], [markupOf(PUT_IN)])).toEqual([]);
    expect(usesOfCopy([], [markupOf(WRITTEN)])).toMatchObject([{ type: 'use', uses, isRead: true }]);
  });
});
