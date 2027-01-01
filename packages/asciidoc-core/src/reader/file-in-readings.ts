import type { ConditionAnswers } from './conditions';
import type { PlacePart } from './file-places';
import { asLeftOut, PlacedRegions, type PlacedRegion } from './placed-regions';
import type { Step } from './reading-way';
import type { SettingReading } from './setting-reading';
import type { SettingReadings } from './setting-readings';
import { placesIn } from './shared-parts';
import type { SourceLine } from './source-line';

/** Some steps of a reading, or of the document where there is none. */
export interface Stretch {
  /** Null for the document. */
  readonly reading: SettingReading | null;
  /** The pieces with the places behind them. */
  readonly steps: readonly Step[];
}

/** The same of a reading with other answers. */
export interface OtherStretch extends Stretch {
  /** The one they belong to. */
  readonly reading: SettingReading;
}

/**
 * The conditions that are met, with what leaves their lines out, as that can end another one elsewhere.
 *
 * @param stretch - Where to look for them.
 */
export const metRegionsIn = ({ steps }: Pick<Stretch, 'steps'>): PlacedRegion[] =>
  steps.flatMap((step) => step.piece.found.readRegions.map((region) => ({ region: asLeftOut(region), step })));

/** One file as the document and its other readings have it. */
export class FileInReadings {
  /** All of the document. */
  readonly document: Stretch;
  /** The conditions that were asked for last: many lines can stand in the same steps. */
  private last: { readonly steps: readonly Step[]; readonly regions: PlacedRegions } | null = null;

  /**
   * Starts with what the document says.
   *
   * @param file - The document, or one that a reading includes.
   * @param settings - All readings of the document.
   * @param start - What the conditions of the document are told.
   */
  constructor(
    readonly file: string,
    readonly settings: SettingReadings,
    readonly start: ConditionAnswers,
  ) {
    this.document = { reading: null, steps: settings.track.steps };
  }

  /** Whether it is the document itself. */
  get isDocument(): boolean {
    return this.file === this.settings.track.read.text.file;
  }

  /** All its lines. */
  get lines(): readonly SourceLine[] {
    return this.settings.track.linesOf(this.file);
  }

  /** What some steps of one reading say about its lines. */
  placesOf(steps: readonly Step[]): readonly PlacePart[] {
    if (steps === this.document.steps) return this.settings.track.placesOf(this.file);
    return placesIn(steps.map(({ piece }) => piece.found), this.file);
  }

  /** What the conditions of a stretch are told. */
  answersOf({ reading }: Stretch): ConditionAnswers {
    return reading?.answers ?? this.start;
  }

  /** The conditions that a stretch does not meet. Those of the document are looked up once for all files. */
  regionsIn({ reading, steps }: Stretch): PlacedRegions {
    if (reading === null) return this.settings.track.regionsLeftOut;
    const { last } = this;
    if (last?.steps.length === steps.length && last.steps.every((step, index) => step === steps[index])) return last.regions;
    const regions = new PlacedRegions(steps);
    this.last = { steps, regions };
    return regions;
  }

  /**
   * Reads on behind a step, with other answers.
   *
   * @param answers - All of them.
   * @param stretch - Where that step was found.
   * @param step - The one with a condition that the new answers meet.
   * @returns What stands there now.
   */
  *readBehind(answers: ConditionAnswers, stretch: Stretch, { piece, end }: Step): Generator<void, OtherStretch> {
    const reading = this.settings.with(answers, stretch.reading);
    yield* reading.readTo(end);
    return { reading, steps: reading.stepsBetween(piece.start, end) };
  }

  /**
   * Reads all of the document with other answers.
   *
   * @param answers - All of them.
   * @param stretch - A part of the reading that has led to them.
   * @returns All that is different.
   */
  *readWhole(answers: ConditionAnswers, stretch: Stretch): Generator<void, OtherStretch> {
    const reading = this.settings.with(answers, stretch.reading);
    yield* reading.readTo(null);
    return { reading, steps: reading.steps };
  }
}
