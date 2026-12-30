import type { ConditionAnswers } from './conditions';
import type { DocumentPart } from './document-parts';
import { isSameMark, placeKeyOf } from './mark';
import type { ReadPieces } from './pieces';
import type { Reading } from './read-options';
import { keyOf, MAX_LINES_READ, MAX_LINES_READ_TOGETHER, readRegionsInSteps } from './read-structure';

/** How many readings of a document are asked at most. */
const MAX_SETTINGS = 64;

/** How many of them meet the conditions one by one, be they among the others or not. */
const MAX_SETTINGS_ONE_BY_ONE = 32;

/** The readings of one document. */
export interface SettingSource {
  /**
   * Reads it.
   *
   * @param answers - What conditions are told, and all else finds as well.
   * @param near - The reading it is compared with. The two have in common what is the same in them.
   */
  readonly read: (answers: ConditionAnswers, near: Reading | null) => Generator<void, Reading>;
  /**
   * Finds what a reading was put together from.
   *
   * @param reading - One of these.
   */
  readonly piecesOf: (reading: Reading) => ReadPieces;
}

/**
 * Takes a reading as soon as there is one.
 *
 * @param reading - The next one, that of the document first.
 * @param isDocument - Whether it is that.
 * @returns The steps it takes.
 */
export type TakeReading = (reading: Reading, isDocument: boolean) => Iterable<void>;

/** What a reading leaves for the choice of the next ones. The rest of it can take much memory. */
const withoutText = (reading: Reading, work: number): Reading => ({ ...reading, work, events: [], markup: [], blocks: [] });

/** After how many pieces that are compared something else may run. */
const PIECES_IN_STEP = 100;

type Answer = boolean | string;

/** What one stretch of a document depends on, or some of them: from where two readings part to where they are the same again. */
interface Stretch {
  /** The attributes and comparisons it looks for. */
  readonly names: ReadonlySet<string>;
  /** The ids only one of the two readings gives, without the numbers the render puts behind them. */
  readonly ids: ReadonlySet<string>;
  /** Those of them that a title can have for such a number: `a` for `a_2`. */
  readonly numbered: ReadonlySet<string>;
}

const isMetEquation = ([comparison, answer]: readonly [string, Answer]): boolean => answer === true && comparison.includes('==');

const namesCompared = (comparison: string): string[] => [...comparison.matchAll(/"\{([\w-]+)\}"/g)].map(([, name]) => name.toLowerCase());

/** Some answers of which none rules out another. */
class AnswersTogether {
  readonly answers = new Map<string, Answer>();
  /** The attributes whose value a comparison needs. */
  private readonly compared = new Set<string>();

  constructor(answers: Iterable<readonly [string, Answer]> = []) {
    for (const one of answers) this.add(one);
  }

  /** Whether no document can meet an answer together with these: an attribute that is not set has no value to compare. */
  contradicts(one: readonly [string, Answer]): boolean {
    const [name, answer] = one;
    if (isMetEquation(one)) return namesCompared(name).some((compared) => this.answers.get(compared) === false);
    return answer === false && this.compared.has(name);
  }

  add(one: readonly [string, Answer]): void {
    this.answers.set(...one);
    if (isMetEquation(one)) for (const name of namesCompared(one[0])) this.compared.add(name);
  }

  /** These and those of others that go with them and have no newer one here. */
  over(others: ConditionAnswers): ConditionAnswers {
    return new Map([...[...others].filter((one) => !this.contradicts(one)), ...this.answers]);
  }
}

function isPossible(answers: ConditionAnswers): boolean {
  const all = new AnswersTogether(answers);
  return ![...answers].some((one) => all.contradicts(one));
}

/** The changes of conditions that a reading leads to. Of several names that change together, each is tried alone too. */
function* changesIn({ skippedRegions, readRegions }: Reading): Generator<ConditionAnswers> {
  for (const change of [...skippedRegions.map(({ needs }) => needs), ...readRegions.map(({ opposite }) => opposite)]) {
    yield change;
    if (change.size > 1) for (const [name, answer] of change) yield new Map([[name, answer]]);
  }
}

/** The ids that some parts take, by the places they stand at. */
const idsTaken = (parts: readonly DocumentPart[]): Map<string, string> => new Map(parts.flatMap(({ events }) => events.flatMap((event) => {
  if (event.type !== 'heading' && event.type !== 'anchor' && event.type !== 'taken') return [];
  const id = event.id ?? (event.type === 'heading' ? event.madeId?.id : null);
  const { file, from, repeat = 0 } = event.place;
  return id === null || id === undefined ? [] : [[`${event.type} ${from} ${repeat} ${id}\n${file}`, id] as const];
})));

/** What stands before the number at the end of an id and the character above that, or null without a number. */
function withoutNumber(id: string): string | null {
  let start = id.length;
  while (/\d/.test(id.charAt(start - 1))) start--;
  return start < id.length && start > 1 ? id.slice(0, start - 1) : null;
}

/** Puts some stretches together. */
function joinStretches(stretches: readonly Stretch[]): Stretch {
  const all = (key: keyof Stretch): Set<string> => new Set(stretches.flatMap((stretch) => [...stretch[key]]));
  return { names: all('names'), ids: all('ids'), numbered: all('numbered') };
}

/** Where two readings of a text are not the same: each stretch ends where all that decides how the lines below are read is. */
function* stretchesBetween(one: ReadPieces, other: ReadPieces): Generator<void, Stretch[]> {
  const places = new Map(one.pieces.flatMap(({ start }, index) => (start === null ? [] : [[placeKeyOf(start), index] as const])));
  const stretches: Stretch[] = [];
  let [from, fromOther] = [0, 0];
  const add = (to: number, toOther: number): void => {
    const sides = [one.pieces.slice(from, to), other.pieces.slice(fromOther, toOther)];
    [from, fromOther] = [to, toOther];
    if (sides[0].length === sides[1].length && sides[0].every(({ found }, index) => found === sides[1][index].found)) return;
    const [left, right] = sides.map((pieces) => idsTaken(pieces.map(({ found }) => found)));
    const ids = [...left, ...right].flatMap(([key, taken]) => (left.has(key) && right.has(key) ? [] : [taken]));
    stretches.push({ names: new Set(sides.flat().flatMap(({ looked }) => [...looked])), ids: new Set(ids), numbered: new Set(ids.flatMap((id) => withoutNumber(id) ?? [])) });
  };
  for (const [index, { start }] of other.pieces.entries()) {
    if (index % PIECES_IN_STEP === 0) yield;
    const met = start === null ? undefined : places.get(placeKeyOf(start));
    const known = met === undefined ? null : one.pieces[met].start;
    if (met !== undefined && known !== null && start !== null && isSameMark(known, start)) add(met, index);
  }
  add(one.pieces.length, other.pieces.length);
  return stretches;
}

const haveCommon = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean => [...one].some((item) => other.has(item));

/** Whether an id of one can get another number by those of the other. */
const giveSameIds = (one: Stretch, other: Stretch): boolean => haveCommon(one.ids, other.ids) || haveCommon(one.ids, other.numbered) || haveCommon(one.numbered, other.ids);

/** Whether two names matter to each other, by what is different without each of them. */
function doMatter(one: string, other: string, alone: ReadonlyMap<string, Stretch>): boolean {
  const [left, right] = [alone.get(one), alone.get(other)];
  return left !== undefined && right !== undefined && (left.names.has(other) || right.names.has(one) || giveSameIds(left, right));
}

/**
 * Reads one document in the settings of its conditions. Two conditions are tried in every way together only where one
 * matters to the other: where the same stretch of the document looks for both, or both give or take the same id.
 */
class SettingsReader {
  /** By answers, what is needed further on of those that were taken. */
  private readonly readings = new Map<string, Reading>();
  /** By name, the answers that some condition needs. */
  private readonly wanted = new Map<string, Set<Answer>>();
  private waiting: Array<readonly [string, Answer]> = [];
  private readonly stretches: Stretch[] = [];
  /** The attributes the text sets. */
  private readonly isSet = new Set<string>();
  /** The conditions that some reading meets, by their places. */
  private readonly isShown = new Set<string>();
  /** Whether one reading with all answers was not enough. */
  private areTried = false;
  private linesRead = 0;

  constructor(private readonly source: SettingSource, private readonly start: ConditionAnswers, private readonly file: string, private readonly take: TakeReading) {}

  /** Reads it as often as it takes, or as is worth it. */
  *read(): Generator<void, void> {
    let last = yield* this.readWith(this.start);
    for (let isDone = false; !isDone; ) {
      last = yield* this.meetAll(last);
      yield* this.showLeft();
      yield* this.tryTogether(last);
      isDone = this.waiting.length === 0 || this.isSpent(MAX_LINES_READ);
    }
    if (this.areTried) yield* this.readOneByOne();
  }

  /**
   * Meets the conditions one after the other, and several at once only where one leads to the next. Where many of them
   * matter to each other, what needs few of them could else be missed for all that is tried together. What was read
   * before is not read again.
   */
  private *readOneByOne(): Generator<void, void> {
    const { readings } = yield* readRegionsInSteps({ file: this.file, answers: this.start }, (answers) => this.keptWith(answers));
    const all = readings.filter(({ answers }, index) => index === 0 || isPossible(answers));
    const tried = new Set(all.map(({ answers }) => keyOf(answers)));
    let linesRead = all.reduce((sum, { work }) => sum + work, 0);
    // Those that are found here are looked through as well.
    for (const reading of all) {
      for (const change of changesIn(reading)) {
        if (all.length >= MAX_SETTINGS_ONE_BY_ONE || linesRead > MAX_LINES_READ) return;
        const answers = new Map([...reading.answers, ...change]);
        const key = keyOf(answers);
        if (tried.has(key) || !isPossible(answers)) continue;
        tried.add(key);
        const other = yield* this.keptWith(answers);
        linesRead += other.work;
        all.push(other);
      }
    }
  }

  private isSpent(maxLines: number): boolean {
    return this.readings.size >= MAX_SETTINGS || this.linesRead > maxLines;
  }

  /** What is kept of the reading with some answers, which is made unless it was. */
  private *keptWith(answers: ConditionAnswers): Generator<void, Reading> {
    return this.readings.get(keyOf(answers)) ?? (yield* this.readWith(answers));
  }

  private *readWith(answers: ConditionAnswers, near: Reading | null = null): Generator<void, Reading> {
    const key = keyOf(answers);
    const reading = yield* this.source.read(answers, near);
    if (this.readings.has(key)) return reading;
    yield;
    const isDocument = this.readings.size === 0;
    // One that was read twice, for what the render carries out ahead of the text, counts as two.
    const work = reading.work * Math.max(1, this.source.piecesOf(reading).linesRead / Math.max(1, reading.lineCount));
    this.readings.set(key, withoutText(reading, work));
    if (isDocument || isPossible(answers)) yield* this.take(reading, isDocument);
    // An answer takes about as long as a line, and one line can ask for thousands.
    this.linesRead += work + answers.size;
    for (const event of reading.events) if (event.type === 'entry') this.isSet.add(event.name);
    for (const { place } of reading.readRegions) this.isShown.add(`${place.from} ${place.file}`);
    for (const change of [...reading.skippedRegions.map(({ needs }) => needs), ...reading.readRegions.map(({ opposite }) => opposite)]) {
      for (const [name, answer] of change) {
        const answersWanted = this.wanted.get(name) ?? new Set();
        if (answersWanted.has(answer)) continue;
        // What was told is taken back below anyway, which is the same unless the text sets it.
        if (answers.has(name) && !this.start.has(name) && !this.isSet.has(name)) continue;
        this.wanted.set(name, answersWanted.add(answer));
        this.waiting.push([name, answer]);
      }
    }
    return reading;
  }

  /** Gives as many conditions as go together another answer at once, until each had it. */
  private *meetAll(from: Reading): Generator<void, Reading> {
    let last = from;
    while (this.waiting.length > 0 && !this.isSpent(MAX_LINES_READ_TOGETHER)) {
      const changed = new AnswersTogether();
      const { waiting } = this;
      this.waiting = [];
      for (const one of waiting) {
        if (changed.answers.has(one[0]) || changed.contradicts(one)) this.waiting.push(one);
        else changed.add(one);
      }
      const next = yield* this.readWith(changed.over(last.answers), last);
      this.stretches.push(...(yield* this.between(last, next)));
      last = next;
    }
    return last;
  }

  private *between(one: Reading, other: Reading): Generator<void, Stretch[]> {
    const stretches = yield* stretchesBetween(this.source.piecesOf(one), this.source.piecesOf(other));
    return stretches.map((stretch) => ({ ...stretch, names: new Set([...stretch.names].filter((name) => this.wanted.has(name))) }));
  }

  /** The names that may matter to each other, as far as the readings say it that had all answers at once. */
  private groups(): ReadonlyArray<ReadonlySet<string>> {
    const groups = new Map<string, { readonly keys: Set<string>; readonly names: Set<string> }>();
    const { ids: allIds } = joinStretches(this.stretches);
    for (const { names, ids, numbered } of this.stretches) {
      const keys = [...[...names].map((name) => `:${name}`), ...ids, ...[...numbered].filter((id) => allIds.has(id))];
      const [largest = { keys: new Set(), names: new Set() }, ...others] = [...new Set(keys.flatMap((key) => groups.get(key) ?? []))].toSorted((one, other) => other.keys.size - one.keys.size);
      for (const name of [...names, ...others.flatMap((other) => [...other.names])]) largest.names.add(name);
      for (const key of [...keys, ...others.flatMap((other) => [...other.keys])]) {
        largest.keys.add(key);
        groups.set(key, largest);
      }
    }
    return [...new Set(groups.values())].map(({ names }) => names).filter(({ size }) => size > 1);
  }

  /** What else a name can be told: nothing, or another of its answers. */
  private *othersOf(name: string, answers: ConditionAnswers): Generator<ConditionAnswers> {
    const without = new Map(answers);
    without.delete(name);
    const given = this.start.get(name);
    yield given === undefined ? without : new Map([...without, [name, given]]);
    for (const answer of this.wanted.get(name) ?? []) if (answers.get(name) !== answer) yield new AnswersTogether([[name, answer]]).over(without);
  }

  /** Takes back the answers one by one, and then those together that matter to each other. */
  private *tryTogether(last: Reading): Generator<void, void> {
    for (const names of this.groups()) {
      this.areTried = true;
      const alone = new Map<string, Stretch>();
      for (const name of names) {
        if (this.isSpent(MAX_LINES_READ)) return;
        const found: Stretch[] = [];
        for (const answers of this.othersOf(name, last.answers)) if (isPossible(answers)) found.push(...(yield* this.between(last, yield* this.readWith(answers, last))));
        alone.set(name, joinStretches(found));
      }
      yield* this.tryAll([...names], last, alone);
    }
  }

  /** Tries what the conditions need that no reading meets, in each reading that comes to them. */
  private *showLeft(): Generator<void, void> {
    for (const reading of this.readings.values()) {
      for (const { needs, place } of reading.skippedRegions) {
        if (this.isSpent(MAX_LINES_READ)) return;
        if (this.isShown.has(`${place.from} ${place.file}`)) continue;
        const answers = new Map([...reading.answers, ...needs]);
        this.areTried = true;
        if (isPossible(answers)) yield* this.keptWith(answers);
      }
    }
  }

  /** Tries those together that matter to each other: two at once, then three, and so on. */
  private *tryAll(names: readonly string[], last: Reading, alone: ReadonlyMap<string, Stretch>): Generator<void, void> {
    const tries: Array<{ readonly answers: ConditionAnswers; readonly chosen: readonly number[] }> = [{ answers: last.answers, chosen: [] }];
    for (const { answers: before, chosen } of tries) {
      for (let index = (chosen.at(-1) ?? -1) + 1; index < names.length; index++) {
        if (!chosen.every((other) => doMatter(names[other], names[index], alone))) continue;
        for (const answers of this.othersOf(names[index], before)) {
          if (this.isSpent(MAX_LINES_READ)) return;
          if (!isPossible(answers)) continue;
          yield* this.keptWith(answers);
          tries.push({ answers, chosen: [...chosen, index] });
        }
      }
    }
  }
}

/**
 * Reads a document with its conditions set in every way that is found to make a difference. That is no proof for all
 * others: one that needs three conditions together, of which no two matter to each other, is not tried. After
 * {@link MAX_SETTINGS} readings, or some hundred thousand lines, it ends with what it has.
 *
 * @param source - Reads it.
 * @param start - What conditions are told at first.
 * @param file - The name of the document.
 * @param take - Takes each reading before the next one is made, so that they need not all be kept.
 */
export const takeEverySetting = (source: SettingSource, start: ConditionAnswers, file: string, take: TakeReading): Generator<void, void> => new SettingsReader(source, start, file, take).read();

/**
 * Reads a document in the same settings.
 *
 * @param source - Reads it.
 * @param start - What conditions are told at first.
 * @param file - The name of the document.
 * @returns The readings, that of the document first.
 */
export function* readEverySetting(source: SettingSource, start: ConditionAnswers, file: string): Generator<void, readonly Reading[]> {
  const readings: Reading[] = [];
  yield* takeEverySetting(source, start, file, (reading) => {
    readings.push(reading);
    return [];
  });
  return readings;
}
