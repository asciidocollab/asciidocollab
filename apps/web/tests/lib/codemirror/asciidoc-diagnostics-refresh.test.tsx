import { diagnosticCount, forceLinting, linter } from '@codemirror/lint';
import { EditorView } from '@codemirror/view';
import { asciidocDiagnostics, refreshDiagnosticsEffect } from '@/lib/codemirror/asciidoc-diagnostics';
import type { ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import { indexOf } from './helpers/index-of';

const CONTENT = '----\ninclude::code.adoc[]\n';

/** The index of a project whose main file is open and includes `code.adoc`. */
const indexWith = (code: string): ProjectSymbolIndex => indexOf('open', (id) => ({ open: CONTENT, 'code.adoc': code })[id] ?? null, (_from, target) => target);

/** Text that takes a check many steps, each of which finds two errors. */
const MANY_STEPS = Array.from({ length: 50 }, (_, number) => `[[a${number}]]one [[a${number}]]two\n\n`).join('');

/** Lets each piece of a check do one step only. */
function stepByStep(): jest.SpyInstance {
  let now = 0;
  return jest.spyOn(performance, 'now').mockImplementation(() => (now += 100));
}

/** Lets the checks that are due run, and their results arrive. */
async function settle(view: EditorView): Promise<void> {
  await jest.advanceTimersByTimeAsync(1000);
  forceLinting(view);
  await jest.advanceTimersByTimeAsync(0);
}

describe('the diagnostics of an editor whose project changes', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('are shown again only where they are others than before', async () => {
    let index = indexWith('run\n');
    const spelling = jest.fn(() => []);
    const view = new EditorView({ doc: CONTENT, extensions: [asciidocDiagnostics(() => index), linter(spelling)] });
    await settle(view);
    expect(diagnosticCount(view.state)).toBe(1);
    expect(spelling).toHaveBeenCalledTimes(1);

    index = indexWith('walk\n');
    view.dispatch({ effects: refreshDiagnosticsEffect.of(null) });
    await settle(view);
    expect(spelling).toHaveBeenCalledTimes(1);

    index = indexWith('run\n----\n');
    view.dispatch({ effects: refreshDiagnosticsEffect.of(null) });
    await settle(view);
    expect(diagnosticCount(view.state)).toBe(0);
    expect(spelling).toHaveBeenCalledTimes(2);
    view.destroy();
  });

  it('are found again once the project has not changed for a while', async () => {
    const getIndex = jest.fn(() => indexWith('run\n'));
    const view = new EditorView({ doc: CONTENT, extensions: [asciidocDiagnostics(getIndex)] });
    await settle(view);
    getIndex.mockClear();
    for (let change = 0; change < 5; change += 1) {
      view.dispatch({ effects: refreshDiagnosticsEffect.of(null) });
      jest.advanceTimersByTime(100);
    }
    expect(getIndex).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(getIndex).toHaveBeenCalledTimes(1);

    view.dispatch({ effects: refreshDiagnosticsEffect.of(null) });
    view.destroy();
    jest.advanceTimersByTime(1000);
    expect(getIndex).toHaveBeenCalledTimes(1);
  });

  it('are left to the check of an edit that comes after the change of the project', async () => {
    const getIndex = jest.fn(() => indexWith('run\n'));
    const view = new EditorView({ doc: CONTENT, extensions: [asciidocDiagnostics(getIndex)] });
    await settle(view);
    getIndex.mockClear();
    view.dispatch({ effects: refreshDiagnosticsEffect.of(null) });
    jest.advanceTimersByTime(500);
    view.dispatch({ changes: { from: 0, insert: 'text\n\n' } });
    jest.advanceTimersByTime(500);
    expect(getIndex).not.toHaveBeenCalled();
    await settle(view);
    expect(getIndex).toHaveBeenCalledTimes(1);
    expect(diagnosticCount(view.state)).toBe(1);
    view.destroy();
  });

  it('wait for the check an edit has asked for already', async () => {
    let index = indexWith('run\n');
    const view = new EditorView({ doc: CONTENT, extensions: [asciidocDiagnostics(() => index)] });
    await settle(view);
    view.dispatch({ changes: { from: 0, insert: 'text\n\n' } });
    index = indexWith('run\n----\n');
    view.dispatch({ effects: refreshDiagnosticsEffect.of(null) });
    await settle(view);
    expect(diagnosticCount(view.state)).toBe(0);
    view.destroy();
  });

  it('are found in pieces, between which somebody can type', async () => {
    const view = new EditorView({ doc: `${MANY_STEPS}${CONTENT}`, extensions: [asciidocDiagnostics(() => null)] });
    stepByStep();
    await jest.advanceTimersByTimeAsync(749);
    await jest.advanceTimersToNextTimerAsync(5);
    expect(diagnosticCount(view.state)).toBe(0);
    view.dispatch({ changes: { from: 0, to: MANY_STEPS.length } });
    // The next check gives up this one, which has not come to its end.
    forceLinting(view);
    await jest.advanceTimersByTimeAsync(3000);
    expect(diagnosticCount(view.state)).toBe(2); // The include that is not there, and the listing nobody closes.
    view.destroy();
  });

  it('are found again after a check that was going on when the project changed', async () => {
    let index: ProjectSymbolIndex | null = null;
    const view = new EditorView({ doc: `${MANY_STEPS}${CONTENT}`, extensions: [asciidocDiagnostics(() => index)] });
    stepByStep();
    view.dispatch({ effects: refreshDiagnosticsEffect.of(null) });
    await jest.advanceTimersByTimeAsync(749);
    // The check asks for the project, and is still going on when the refresh is due.
    await jest.advanceTimersToNextTimerAsync(5);
    index = indexWith('run\n');
    await jest.advanceTimersByTimeAsync(3000);
    expect(diagnosticCount(view.state)).toBe(1);
    view.destroy();
  });

  it('are not looked for any more when the editor is gone', async () => {
    const view = new EditorView({ doc: `${MANY_STEPS}${CONTENT}`, extensions: [asciidocDiagnostics(() => null)] });
    const now = stepByStep();
    await jest.advanceTimersByTimeAsync(749);
    await jest.advanceTimersToNextTimerAsync(5);
    view.destroy();
    now.mockClear();
    await jest.advanceTimersByTimeAsync(1000);
    expect(now).not.toHaveBeenCalled();
  });
});
