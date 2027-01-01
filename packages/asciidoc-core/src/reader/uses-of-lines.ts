import { ReadingUses, sureLinesOf } from './reading-uses';
import { UseCollector, type FoundUse, type KindOfUse, type UsesByFile } from './use-collector';
import { usesWritten } from './uses-written';
import type { FileTexts } from './ids-of-reading';
import { linesWith } from './lines-wanted';
import type { JudgedDocument } from './own-readings';
import type { Reading } from './read-options';
import { listsByKey } from './sorted';
import { linesOf } from './source-line';
import { inParts, Pace } from './steps';

/** Whose uses are looked for, and which. */
export interface UsesOfLines {
  /** The names of the files, each of which the document or another setting of it has. */
  readonly files: readonly string[];
  /** What they can be. */
  readonly kinds: ReadonlySet<KindOfUse>;
}

/**
 * Finds what files define and use, each as its line is read: by the document where that shows the line, or else with the
 * least its condition needs. A line that nothing shows counts by its text alone.
 *
 * @param judged - The document.
 * @param texts - Those of its files.
 * @param wanted - What to look for.
 * @returns Each place once, by its file. Between two steps something else may run.
 */
export function* usesOfLines(judged: JudgedDocument, texts: FileTexts, { files, kinds }: UsesOfLines): Generator<void, UsesByFile> {
  const pace = new Pace();
  const collector = new UseCollector();
  const wanted = new Set(files);
  yield* new ReadingUses(judged.partOf(wanted), texts.all, (use) => {
    if (wanted.has(use.file)) collector.add({ ...use, isInDocument: true });
  }, kinds, sureLinesOf(judged.parts)).read(pace);
  // Many small files can have one reading together.
  const found = new Map<Reading, UsesByFile>();
  for (const file of files) {
    if (judged.showsAll(file)) continue;
    const { readings, leftOut } = yield* judged.judgeInSteps(file, linesWith(kinds));
    for (const { setting, reading, lines } of readings) {
      if (setting === null) continue;
      if (!found.has(reading)) {
        const uses: Array<readonly [string, FoundUse]> = [];
        yield* new ReadingUses(reading, texts.all, (use) => wanted.has(use.file) && uses.push([use.file, { ...use, isInDocument: false }]), kinds).read(pace);
        found.set(reading, listsByKey(uses));
      }
      for (const use of found.get(reading)?.get(file) ?? []) {
        if (lines.has(use.line)) collector.add(use);
      }
    }
    if (leftOut.size === 0) continue;
    yield* inParts(linesOf(texts.of(file), file).filter(({ number }) => leftOut.has(number)), pace, (lines) => {
      for (const line of lines) {
        for (const use of usesWritten(line, file)) {
          if (kinds.has(use.kind)) collector.add(use);
        }
      }
    });
  }
  return collector.byFile;
}
