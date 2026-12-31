import { DocumentReadings, readStructure } from '../../src/reader';
import type { DocumentPart } from '../../src/reader/document-parts';
import { DocumentText } from '../../src/reader/document-text';
import { MAY_NAME } from '../../src/reader/lines-wanted';
import { readPiecesInSteps, type ReadPieces } from '../../src/reader/pieces';
import { PlacedRegions } from '../../src/reader/placed-regions';
import { SettingReadings } from '../../src/reader/setting-readings';
import { withoutShared } from '../../src/reader/shared-parts';
import { inOneGo } from '../../src/reader/steps';
import type { SkippedRegion } from '../../src/reader/structure';
import { MAIN, optionsFor, type Surroundings } from './reading';

const piecesOf = (text: string, surroundings: Surroundings = {}): ReadPieces =>
  inOneGo(readPiecesInSteps(new DocumentText(MAIN, text, false), optionsFor(surroundings), null));

/** The readings of a document with other answers, of which there is none yet. */
const settingsOf = (text: string, surroundings: Surroundings = {}): SettingReadings =>
  new SettingReadings(piecesOf(text, surroundings), optionsFor(surroundings), new Map(), (part) => part);

/** Some lines within conditions, the first of them outermost. */
const inside = (conditions: readonly string[], inner: string): string =>
  [...conditions, inner, ...conditions.map(() => 'endif::[]')].join('\n');

/** What is told to the readings that have titles of a file, for somebody who asks for names only. */
const settingsWithTitles = (text: string, file: string, surroundings: Surroundings = {}): unknown => {
  const { readings } = inOneGo(new DocumentReadings(text, optionsFor(surroundings)).ownInSteps(file, null, MAY_NAME));
  return readings.flatMap(({ headings, reading }) =>
    headings.length === 0 ? [] : [[headings.map(({ heading }) => heading.title), Object.fromEntries(reading.answers)]],
  );
};

describe('a reading with other answers than the document', () => {
  it('has the attributes of the document where nothing asks for its answers', () => {
    const text = ':a: 1\n\nword';
    const reading = settingsOf(text).with(new Map([['x', true]]), null);
    inOneGo(reading.readTo(null));
    expect(reading.steps).toEqual([]);
    const { attributes, shownAttributes } = reading.attributesBehind(reading.steps.at(-1));
    const document = readStructure(text, optionsFor());
    expect(new Map(attributes)).toEqual(new Map([...document.attributes, ['x', '']]));
    expect(shownAttributes.get('a')).toBe('1');
  });

  it('is read no further than to its end', () => {
    const reading = settingsOf('ifdef::x[]\nword\nendif::[]').with(new Map([['x', true]]), null);
    inOneGo(reading.readOn(1));
    expect(reading.isAtEnd).toBe(true);
    const { steps } = reading;
    inOneGo(reading.readOn(1));
    expect(reading.steps).toEqual(steps);
  });
});

describe('the lines that no reading shows', () => {
  const never = '== Never';

  it('are looked for in the readings of the whole document that have their file, and in no other one', () => {
    const files = { 'a.adoc': `== Shown\n\n${inside(['ifdef::z[]', 'ifndef::z[]'], never)}\n` };
    const text = 'ifndef::w[]\ninclude::a.adoc[]\nendif::[]\n\nifdef::w[]\n== Without\nendif::[]\n';
    expect(settingsWithTitles(text, 'a.adoc', { files })).toEqual([[['Shown'], {}]]);
    expect(settingsWithTitles(text, MAIN, { files })).toEqual([[['Without'], { w: true }]]);
  });

  it('are looked for through as many conditions as stand around them', () => {
    const names = Array.from({ length: 7 }, (_, index) => `x${index}`);
    const conditions = [...names.map((name) => `ifdef::${name}[]`), 'ifndef::x0[]'];
    expect(settingsWithTitles(`${inside(conditions, never)}\n\n${inside(conditions.slice(0, -1), '== Deep')}`, MAIN)).toEqual([
      [['Deep'], Object.fromEntries(names.map((name) => [name, true]))],
    ]);
  });

  it('are looked for in the texts of the files that are included, but not in one that nobody has', () => {
    const files = { 'a.adoc': 'word' };
    const text = `include::a.adoc[]\n\ninclude::gone.adoc[]\n\n${inside(['ifdef::z[]', 'ifndef::z[]'], never)}`;
    const { readings, isExact } = new DocumentReadings(text, optionsFor({ files })).own(MAIN);
    expect(isExact).toBe(true);
    expect(readings.flatMap(({ headings }) => headings)).toEqual([]);
  });
});

describe('what a reading has that the document has as well', () => {
  const TEXT = 'ifdef::x[]\nword\nendif::[]';

  /** A condition of the first piece of a document, and that piece. */
  function pieceWithRegion(): { readonly part: DocumentPart; readonly region: SkippedRegion } {
    const [{ found }] = piecesOf(TEXT).pieces;
    const [region] = found.skippedRegions;
    return { part: found, region };
  }

  it('is left out, be it a condition that comes up or one that a title below has done away with', () => {
    const { part, region } = pieceWithRegion();
    expect(withoutShared(part, [part]).skippedRegions).toEqual([]);
    expect(withoutShared({ ...part, forgotten: [region] }, [part]).forgotten).toEqual([]);
    expect(withoutShared({ ...part, forgotten: [region] }, []).forgotten).toEqual([region]);
  });

  it('is another condition where it leaves out lines of one more file', () => {
    const { part, region } = pieceWithRegion();
    const longer = { ...region, lines: new Map([...region.lines, ['a.adoc', new Set([1])]]) };
    expect(withoutShared({ ...part, skippedRegions: [longer] }, [part]).skippedRegions).toEqual([longer]);
  });
});

describe('the conditions in some steps', () => {
  it('do not come again behind one that is not among them', () => {
    const reading = settingsOf('ifdef::x[]\nifdef::y[]\nword\nendif::[]\nendif::[]').with(new Map([['x', true]]), null);
    inOneGo(reading.readTo(null));
    const regions = new PlacedRegions(reading.steps);
    const [one] = regions.all;
    expect(regions.behind(one)).toEqual([]);
    expect(new PlacedRegions([]).behind(one)).toEqual([]);
  });
});
