import { BookReadings } from '@/lib/codemirror/book-readings';
import { Fetched, LOAD_LIMIT, type Loaded } from '@/lib/codemirror/fetched';
import { fetchReachableContent } from '@/lib/codemirror/include-tree-fetcher';
import { IndexRuns } from '@/lib/codemirror/index-runs';
import { inOneGo } from '@/lib/steps';

/** What can be wrong with the page. */
type Fault =
  | 'none' | 'a load has no limit' | 'whoever waits is not handed over' | 'a failed try of the stream asks again'
  | 'a notice is not heeded' | 'the text of a left editor counts as old' | 'a run that was given up goes on';

const TREE = 'tree';
const MAIN = 'f0';

interface ServerFile {
  path: string;
  text: string;
}

/** The texts say which version they are. */
const versionOf = (text: string | null | undefined): number => Number(/^\/\/ v(\d+)/.exec(text ?? '')?.[1] ?? 0);

/** One editor page and its server: people type, files come, go and get other names, the stream breaks, the server is silent. */
class Session {
  /** Loads that failed and were asked for again too soon. */
  tooSoon = 0;
  /** Texts of a left editor that an older one has replaced though nothing was said about them. */
  wentBack = 0;
  private seed: number;
  private version = 0;
  private readonly files = new Map<string, ServerFile>();
  private mainFile = MAIN;
  private isNoisy = true;
  private isDown = false;
  private isSilent = false;
  private isStreamOpen = true;
  private streams = 0;
  private lastNotice = 0;
  /** When something was last asked for while the server was down, unless somebody has said something about it since. */
  private readonly askedInVain = new Map<string, number>();

  private root = MAIN;
  private openFile = 'f1';
  private live: string | null;
  private readonly left = new Map<string, number>();
  private readonly waits: { isOver: boolean }[] = [];
  private page: { readonly root: string; readonly texts: ReadonlyMap<string, string | null> } | null = null;
  private nextTry: ReturnType<typeof setTimeout> | undefined;
  private readonly texts = new Fetched<string>((id) => this.answer(id, (): Loaded<string> => {
    const file = this.files.get(id);
    return file === undefined ? { kind: 'none' } : { kind: 'here', value: file.text };
  }));
  private readonly trees = new Fetched<ReadonlyMap<string, string>>((id) => this.answer(id, () => ({ kind: 'here', value: this.tree() })));
  private readonly runs = new IndexRuns((signal) => this.run(this.fault === 'a run that was given up goes on' ? new AbortController().signal : signal));

  constructor(seed: number, private readonly fault: Fault) {
    this.seed = seed * 7919 + 13;
    // In every fifth session the main file includes more than are asked for at once.
    const count = seed % 5 === 0 ? 14 : 3 + this.dice(4);
    for (let index = 0; index < count; index++) this.files.set(`f${index}`, { path: `n${index}.adoc`, text: this.newText() });
    if (count === 14) this.files.get(MAIN)!.text += [...this.files.values()].map(({ path }) => `\ninclude::${path}[]`).join('');
    this.live = this.files.get('f1')?.text ?? null;
    if (fault === 'whoever waits is not handed over') {
      // As if a run that is given up took those who wait for it along.
      const { runs } = this;
      const fresh = runs.fresh.bind(runs);
      let restarts = 0;
      const restart = runs.restart.bind(runs);
      runs.restart = () => {
        restarts++;
        restart();
      };
      runs.fresh = () => {
        const before = restarts;
        return fresh().then((isComplete) => (before === restarts ? isComplete : new Promise<boolean>(() => undefined)));
      };
    }
  }

  /** Lets the session go on until all is quiet, and tells what is wrong then. */
  async live260Seconds(): Promise<string | null> {
    this.runs.ask();
    let at = 0;
    for (let step = 6 + this.dice(20); step > 0; step--) {
      at += this.dice(3) === 0 ? this.dice(6000) : this.dice(700);
      setTimeout(() => this.something(), at);
    }
    setTimeout(() => {
      this.isNoisy = false;
    }, at + 5000);
    await jest.advanceTimersByTimeAsync(at + 260_000);
    if (this.waits.some(({ isOver }) => !isOver)) return 'somebody waits for ever';
    if (this.page?.root !== this.mainFile) return 'the index is of another main file';
    const want = [...this.page.texts].map(([id]) => [id, id === this.openFile ? this.live : (this.files.get(id)?.text ?? null)]);
    return JSON.stringify(want) === JSON.stringify([...this.page.texts]) ? null : 'a text is old';
  }

  private dice(sides: number): number {
    this.seed = (this.seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((this.seed / 2_147_483_648) * sides);
  }

  private newText(): string {
    const includes = Array.from({ length: this.dice(4) }, () => `include::n${this.dice(9)}.adoc[]`);
    return [`// v${(this.version += 1)}`, '', ...includes].join('\n');
  }

  private tree(): ReadonlyMap<string, string> {
    return new Map([...this.files].map(([id, { path }]) => [path, id]));
  }

  private answer<T>(id: string, read: () => Loaded<T>): Promise<Loaded<T>> {
    const before = this.askedInVain.get(id);
    if (this.isDown && before !== undefined && Date.now() - before < 29_000) this.tooSoon++;
    if (this.isDown) this.askedInVain.set(id, Date.now());
    return new Promise((resolve) => {
      if (this.isSilent || (this.isNoisy && this.dice(30) === 0)) return;
      const say = (): Loaded<T> => (this.isDown || (this.isNoisy && this.dice(20) === 0) ? { kind: 'failed' } : read());
      const early = this.dice(2) === 0 ? say() : null;
      setTimeout(() => resolve(early ?? say()), this.isNoisy && this.dice(50) === 0 ? 5000 + this.dice(50_000) : 10 + this.dice(400));
    });
  }

  private textNow(id: string): string | null {
    return id === this.openFile && this.live !== null ? this.live : this.texts.get(id);
  }

  private async run(signal: AbortSignal): Promise<void> {
    clearTimeout(this.nextTry);
    const { root } = this;
    if (this.trees.needs(TREE)) await this.trees.fetch([TREE], signal);
    const reached = new Set<string>();
    const resolve = (_from: string, target: string): string | null => {
      const id = this.trees.get(TREE)?.get(target) ?? null;
      if (id !== null) reached.add(id);
      return id;
    };
    const asked: string[] = [];
    const wanted = new Set<string>();
    const isComplete = await fetchReachableContent({
      findFiles: async () => inOneGo(
        new BookReadings({ getContent: (id) => this.textNow(id), resolveInclude: resolve, pathOf: () => null, renderOptions: new Map() }, root).filesInSteps(),
      ).files,
      needs: (id) => {
        if (id === this.openFile && this.live !== null) return false;
        wanted.add(id);
        return this.texts.needs(id);
      },
      fetchContents: (ids) => {
        asked.push(...ids);
        return this.texts.fetch(ids, signal);
      },
      signal,
    });
    if (!isComplete) return;
    if (this.isNoisy && this.dice(50) === 0) {
      setTimeout(() => this.runs.ask(), 3000);
      throw new Error('the index throws');
    }
    const texts = new Map([root, ...reached].map((id) => [id, this.textNow(id)]));
    for (const [id, was] of this.left) {
      if (id !== this.openFile && texts.has(id) && versionOf(texts.get(id)) < was) this.wentBack++;
    }
    this.page = { root, texts };
    const next = Math.min(this.texts.nextTry(wanted) ?? Infinity, this.trees.nextTry([TREE]) ?? Infinity);
    if (next < Infinity) this.nextTry = setTimeout(() => this.runs.ask(), Math.max(0, next - Date.now()));
    if (asked.some((id) => this.texts.needs(id))) this.runs.ask();
  }

  /** Sends a notice, which is lost when the stream breaks before it arrives. */
  private send(tell: () => void): void {
    this.lastNotice = Math.max(this.lastNotice, Date.now() + 5 + this.dice(600));
    const { streams } = this;
    setTimeout(() => {
      if (this.isStreamOpen && streams === this.streams) tell();
    }, this.lastNotice - Date.now());
  }

  private changed(id: string): void {
    this.askedInVain.delete(id);
    if (id === this.openFile && this.live !== null) return;
    this.left.delete(id);
    if (this.fault !== 'a notice is not heeded') this.texts.changed(id);
    this.runs.ask();
  }

  private treeChanged(): void {
    this.askedInVain.delete(TREE);
    this.trees.changed(TREE);
    this.runs.ask();
  }

  private allChanged(): void {
    this.left.clear();
    this.texts.allChanged();
    this.trees.allChanged();
  }

  private tryAgain(): void {
    this.askedInVain.clear();
    this.texts.tryAgain();
    this.trees.tryAgain();
  }

  /** The server saves what is typed later, and says so. */
  private saveLater(id: string, text: string): void {
    setTimeout(() => {
      const file = this.files.get(id);
      if (file === undefined || versionOf(file.text) >= versionOf(text)) return;
      file.text = text;
      this.send(() => this.changed(id));
    }, 400 + this.dice(1600));
  }

  private something(): void {
    const ids = [...this.files.keys()];
    const id = ids[this.dice(ids.length)];
    const isFree = (path: string): boolean => ![...this.files.values()].some((file) => file.path === path);
    const path = `n${this.dice(9)}.adoc`;
    switch (this.dice(12)) {
      case 0:
      case 1: {
        const text = this.newText();
        this.files.set(id, { path: this.files.get(id)?.path ?? path, text });
        if (id === this.openFile) {
          this.live = text;
          this.runs.ask();
        }
        this.send(() => this.changed(id));
        break;
      }
      case 2:
      case 3: {
        this.type(1 + this.dice(6));
        break;
      }
      case 4: {
        if (id === this.mainFile || id === this.openFile) break;
        this.files.delete(id);
        this.send(() => {
          this.changed(id);
          this.treeChanged();
        });
        break;
      }
      case 5: {
        if (!isFree(path)) break;
        if (this.dice(2) === 0) this.files.set(`new${(this.version += 1)}`, { path, text: this.newText() });
        else this.files.set(id, { path, text: this.files.get(id)?.text ?? '' });
        this.send(() => this.treeChanged());
        break;
      }
      case 6: {
        this.mainFile = id;
        this.send(() => this.show(id));
        break;
      }
      case 7: {
        this.breakStream();
        break;
      }
      case 10: {
        this.isSilent = true;
        setTimeout(() => {
          this.isSilent = false;
        }, 5000 + this.dice(50_000));
        break;
      }
      case 8:
      case 9: {
        this.open(id);
        break;
      }
      default: {
        // An export
        const wait = { isOver: false };
        this.waits.push(wait);
        this.tryAgain();
        void this.runs.fresh().then(() => {
          wait.isOver = true;
        });
      }
    }
  }

  private type(keys: number): void {
    if (this.live === null) return;
    this.live = `${this.live.replace(/^\/\/ v\d+/, `// v${(this.version += 1)}`)}k`;
    this.saveLater(this.openFile, this.live);
    this.runs.ask();
    if (keys > 1) setTimeout(() => this.type(keys - 1), 150);
  }

  private show(root: string): void {
    this.root = root;
    // The loads of the run that is given up are asked for again at once.
    this.askedInVain.clear();
    this.runs.restart();
  }

  private open(id: string): void {
    if (id === this.openFile) return;
    this.askedInVain.delete(this.openFile);
    if (this.live === null) this.texts.changed(this.openFile);
    else {
      this.texts.put(this.openFile, this.live);
      if (this.fault === 'the text of a left editor counts as old') this.texts.changed(this.openFile);
      this.left.set(this.openFile, versionOf(this.live));
    }
    const known = this.left.get(id) ?? 0;
    const typed = this.texts.get(id);
    this.left.delete(id);
    this.openFile = id;
    this.live = null;
    this.runs.ask();
    setTimeout(() => {
      if (this.openFile !== id || this.live !== null) return;
      const saved = this.files.get(id)?.text ?? null;
      this.live = versionOf(saved) < known ? typed : saved;
      this.runs.ask();
    }, 50 + this.dice(500));
  }

  private breakStream(): void {
    if (!this.isStreamOpen) return;
    this.isStreamOpen = false;
    this.streams++;
    this.isDown = this.dice(2) === 0;
    const lasts = this.dice(3) === 0 ? 20_000 + this.dice(60_000) : 1000 + this.dice(8000);
    for (let at = 3000; at < lasts; at += 3000) {
      setTimeout(() => {
        this.allChanged();
        if (this.fault === 'a failed try of the stream asks again') {
          this.texts.tryAgain();
          this.runs.ask();
        }
      }, at);
    }
    setTimeout(() => {
      this.isDown = false;
      this.isStreamOpen = true;
      this.allChanged();
      this.tryAgain();
      this.show(this.mainFile);
    }, lasts);
  }
}

/** Lets many sessions run, and counts what goes wrong in them. */
async function runSessions(fault: Fault, sessions: number) {
  const wrong: string[] = [];
  let tooSoon = 0;
  let wentBack = 0;
  for (let seed = 1; seed <= sessions; seed++) {
    jest.useFakeTimers({ now: 1_000_000 });
    if (fault === 'a load has no limit') {
      const { setTimeout: later } = globalThis;
      jest.spyOn(globalThis, 'setTimeout').mockImplementation((run, ms) => later(run, ms === LOAD_LIMIT ? 1e9 : ms));
    }
    const session = new Session(seed, fault);
    const found = await session.live260Seconds();
    if (found !== null) wrong.push(`${seed}: ${found}`);
    tooSoon += session.tooSoon;
    wentBack += session.wentBack;
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
  return { wrong, tooSoon, wentBack };
}

describe('the index of a page while much happens', () => {
  it('is in the end that of the files as they are, nobody waits for ever, and no text goes back to an older one', async () => {
    expect(await runSessions('none', 250)).toEqual({ wrong: [], tooSoon: 0, wentBack: 0 });
  }, 120_000);

  it.each(['a load has no limit', 'whoever waits is not handed over', 'a notice is not heeded', 'a run that was given up goes on'] as const)('would be seen to be wrong if %s', async (fault) => {
    const { wrong } = await runSessions(fault, 150);
    expect(wrong).not.toEqual([]);
  }, 120_000);

  it('would be seen to ask a server that is down too often if a failed try of the stream asks again', async () => {
    const { tooSoon } = await runSessions('a failed try of the stream asks again', 100);
    expect(tooSoon).toBeGreaterThan(0);
  }, 120_000);

  it('would be seen to go back to an older text if the text of a left editor counts as old', async () => {
    const { wentBack } = await runSessions('the text of a left editor counts as old', 100);
    expect(wentBack).toBeGreaterThan(0);
  }, 120_000);
});
