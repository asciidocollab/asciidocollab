import { flushSync } from 'react-dom';
import { act, renderHook } from '@testing-library/react';
import { useProjectSymbolIndex } from '@/hooks/use-project-symbol-index';
import { useFileTreeEvents } from '@/hooks/use-file-tree-events';
import { getDocumentContent } from '@/lib/api/file-content';
import { fetchProjectFileTree } from '@/lib/api/file-tree';

jest.mock('@/lib/api/file-content', () => ({ getDocumentContent: jest.fn() }));
jest.mock('@/lib/api/file-tree', () => ({ fetchProjectFileTree: jest.fn() }));
jest.mock('@/hooks/use-file-tree-events', () => ({ useFileTreeEvents: jest.fn() }));

const FILES = 14;
const MAIN = 'f0';

/** How a server answers: it can give nothing, break, or not know who asks. */
type Mood = 'well' | 'silent' | 'broken' | 'signed out';

/** The page as the app mounts it, with a server and other people around it. */
class PageSession {
  readonly waits: { longest: number; open: number } = { longest: 0, open: 0 };
  private seed: number;
  private version = 0;
  private mood: Mood = 'well';
  private moods = 0;
  private isStreamOpen = false;
  private streams = 0;
  private readonly files = new Map<string, { path: string; text: string }>();
  private open: { id: string; live: string | null; isConnected: boolean };
  private readonly page;

  constructor(seed: number) {
    this.seed = seed * 7919 + 13;
    for (let index = 0; index < FILES; index++) this.files.set(`f${index}`, { path: `n${index}.adoc`, text: this.newText(index === 0 ? FILES : this.dice(3)) });
    this.open = { id: 'f1', live: this.files.get('f1')!.text, isConnected: true };
    jest.mocked(getDocumentContent).mockImplementation((_, id) => this.answer(() => this.files.get(id)?.text));
    jest.mocked(fetchProjectFileTree).mockImplementation(() => this.answer(() => ({
      id: 'root', name: '', type: 'folder', path: '', parentId: null,
      children: [...this.files].map(([id, { path }]) => ({ id, name: path, type: 'file', path, parentId: 'root', children: [] })),
    })) as never);
    this.page = renderHook(({ id, live }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: MAIN, openFileId: id, liveContent: live }), { initialProps: this.open });
  }

  /** Lets much happen, then nothing any more, and tells what the page has wrong. */
  async run(): Promise<string | null> {
    setTimeout(() => this.openStream(), this.dice(4000));
    let at = 0;
    for (let step = 8 + this.dice(16); step > 0; step--) {
      at += this.dice(4) === 0 ? this.dice(20_000) : this.dice(900);
      setTimeout(() => this.something(), at);
    }
    await this.pass(at + 5000);
    this.mood = 'well';
    if (!this.isStreamOpen) this.openStream();
    await this.pass(200_000);
    const { current } = this.page.result;
    const seen = current.getFiles();
    for (const id of this.reached()) {
      const { path, text } = this.files.get(id)!;
      if (current.index!.pathOf(id) !== path) return `${path} is not where it is`;
      if (seen[path] !== (id === this.open.id ? this.open.live : text)) return `${path} is old`;
      if (!current.index!.files.files.includes(id)) return `${path} is not in the index`;
    }
    this.page.unmount();
    return this.waits.open === 0 ? null : 'somebody waits for ever';
  }

  private dice(sides: number): number {
    this.seed = (this.seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((this.seed / 2_147_483_648) * sides);
  }

  private pass(ms: number): Promise<void> {
    return act(() => jest.advanceTimersByTimeAsync(ms));
  }

  private newText(includes: number): string {
    const targets = Array.from({ length: includes }, (_, index) => (includes === FILES ? index + 1 : this.dice(FILES + 2)));
    return [`// v${(this.version += 1)}`, '', ...targets.map((target) => `include::n${target}.adoc[]\n`)].join('\n');
  }

  private reached(): Set<string> {
    const byPath = new Map([...this.files].map(([id, { path }]) => [path, id]));
    const reached = new Set([MAIN]);
    for (const id of reached) {
      const text = id === this.open.id ? this.open.live : this.files.get(id)?.text;
      for (const [, target] of (text ?? '').matchAll(/^include::(.*)\[\]$/gm)) if (byPath.has(target)) reached.add(byPath.get(target)!);
    }
    return reached;
  }

  private answer<T>(read: () => T | undefined): Promise<T> {
    return new Promise((resolve, reject) => {
      const { mood } = this;
      if (mood === 'silent') return;
      const early = this.dice(2) === 0 ? read() : undefined;
      setTimeout(() => {
        const found = early ?? read();
        if (mood === 'well' && found !== undefined) resolve(found);
        else reject(Object.assign(new Error('no'), { status: { well: 404, broken: 500, 'signed out': 401 }[mood] }));
      }, 10 + this.dice(300));
    });
  }

  private get handlers() {
    return jest.mocked(useFileTreeEvents).mock.calls.at(-1)![1];
  }

  private send(tell: (handlers: PageSession['handlers']) => void, after: number): void {
    const { streams } = this;
    setTimeout(() => {
      if (this.isStreamOpen && this.streams === streams) act(() => tell(this.handlers));
    }, after);
  }

  private show(open: PageSession['open']): void {
    this.open = open;
    // Everything runs within one `act`, which would keep the render back until the end.
    flushSync(() => this.page.rerender(open));
  }

  /** Somebody else types, and an editor that is connected shows it. */
  private write(id: string, includes: number): void {
    const text = this.newText(includes);
    this.files.set(id, { path: this.files.get(id)!.path, text });
    if (id === this.open.id && (this.open.isConnected || id === MAIN)) this.show({ ...this.open, live: text });
    this.send(({ onContentChanged }) => onContentChanged!({ type: 'content-changed', fileNodeId: id }), 400 + this.dice(200));
  }

  private openStream(): void {
    if (this.isStreamOpen) return;
    this.isStreamOpen = true;
    act(() => this.handlers.onConnected!());
  }

  private something(): void {
    const id = `f${1 + this.dice(FILES - 1)}`;
    switch (this.dice(9)) {
      case 0:
      case 1:
      case 2: {
        this.write(id, this.dice(4));
        break;
      }
      case 3: {
        // Git: many files at once, and one of them somewhere else.
        const free = `n${FILES + this.dice(2)}.adoc`;
        if (![...this.files.values()].some(({ path }) => path === free)) this.files.get(id)!.path = free;
        for (const [other, file] of this.files) if (other !== this.open.id && other !== MAIN && this.dice(2) === 0) file.text = this.newText(this.dice(3));
        this.send(({ onTreeChanged }) => onTreeChanged!({ type: 'tree-changed' }), 20);
        break;
      }
      case 4: {
        this.show({ id, live: null, isConnected: this.dice(4) > 0 });
        const { open } = this;
        const text = this.files.get(id)!.text;
        setTimeout(() => {
          if (this.open === open) this.show({ ...open, live: open.isConnected ? this.files.get(id)!.text : text });
        }, 100 + this.dice(300));
        break;
      }
      case 5: {
        this.isStreamOpen = false;
        this.streams++;
        act(() => this.handlers.onReconnect!());
        setTimeout(() => this.openStream(), 1000 + this.dice(30_000));
        break;
      }
      case 6: {
        const from = Date.now();
        this.waits.open++;
        const wait = this.dice(2) === 0 ? this.page.result.current.loadDocument : this.page.result.current.refresh;
        void wait().then(() => {
          this.waits.open--;
          this.waits.longest = Math.max(this.waits.longest, Date.now() - from);
        });
        break;
      }
      default: {
        const mine = (this.moods += 1);
        this.mood = (['silent', 'broken', 'signed out'] as const)[this.dice(3)];
        setTimeout(() => {
          if (mine === this.moods) this.mood = 'well';
        }, 1000 + this.dice(60_000));
      }
    }
  }
}

describe('the page of a project while much happens', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('has in the end all files as they are, and lets nobody wait for each silent file in turn', async () => {
    const wrong: string[] = [];
    let longest = 0;
    for (let seed = 1; seed <= 120; seed++) {
      const session = new PageSession(seed);
      const found = await session.run();
      if (found !== null) wrong.push(`${seed}: ${found}`);
      longest = Math.max(longest, session.waits.longest);
      jest.clearAllTimers();
    }
    expect(wrong).toEqual([]);
    // The list of files and the texts, of the run that is going and of the next one.
    expect(longest).toBeLessThan(4 * 20_000 + 5000);
  }, 120_000);
});
