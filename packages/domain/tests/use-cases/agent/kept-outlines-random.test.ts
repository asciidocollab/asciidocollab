import { ContentId, Document, DocumentId, KeptOutlines, MimeType, ProjectTexts, STAMP_SETTLES_AFTER_MS, YjsStateId, pathAllowedByPatterns } from '../../../src';
import type { CurrentText, FileNode, FileStamp, OutlineRights } from '../../../src';
import { InMemoryClock } from '../../ports/time/in-memory-clock';
import { fileOf, PROJECT, rightsTo } from './outline-world';

/** What can be wrong with how a text is named. */
type Fault = 'none' | 'keys are not counted' | 'young stamps are trusted' | 'only sizes are compared';

const LINES = [
  '----', '====', '|===', '--', '', '+', '[source]', '* a', '== H', '=== H', '= H', '// c', 'text', ':k0: 1', ':leveloffset: +1', ':leveloffset!:', 'ifdef::k0[]', 'ifdef::x1[]', 'ifndef::k0[]',
  'endif::[]', 'include::c0.adoc[]', 'include::gone.adoc[]', 'include::{k0}.adoc[]', 'include::c1.adoc[leveloffset=+1]', 'include::sub/c2.adoc[lines=1..3]', 'include::main.adoc[]', 'term;; x', ':idseparator: -', '[[q]]',
];

interface SimulatedFile {
  node: FileNode;
  text: string;
  readonly state: YjsStateId | null;
  room: { readonly id: number; count: number } | null;
  stamp: FileStamp;
}

/** A project in which people type, rooms open and close, git writes files, and files come, go and move. */
class SimulatedProject {
  readonly clock = new InMemoryClock();
  readonly files = new Map<string, SimulatedFile>();
  /** Files that were asked for though the one who asked may not see them where they were. */
  hidden = 0;
  known = 0;
  mayChange = false;
  allowed: ((path: string) => boolean) | null = null;
  private seed: number;
  private serial = 0;

  constructor(seed: number, private readonly fault: Fault) {
    this.seed = seed * 7919 + 13;
    const chapters = 2 + this.dice(4);
    for (let index = 0; index < chapters; index++) this.add(index === 2 ? 'sub/c2.adoc' : `c${index}.adoc`, this.someLines(3 + this.dice(12)));
    this.add('main.adoc', ['= Book', '', ...Array.from({ length: 2 + this.dice(6) }, () => `include::c${this.dice(chapters)}.adoc[]\n\n== H`), this.someLines(4)].join('\n'));
  }

  dice(sides: number): number {
    this.seed = (this.seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((this.seed / 2_147_483_648) * sides);
  }

  get nodes(): FileNode[] {
    return [...this.files.values()].map(({ node }) => node);
  }

  texts(): ProjectTexts {
    const byState = (state: string): SimulatedFile | undefined => [...this.files.values()].find((file) => file.state?.value === state);
    const byPath = (path: string): SimulatedFile | undefined => [...this.files.values()].find(({ node }) => node.path.value === path);
    return new ProjectTexts({
      clock: this.clock,
      documents: {
        findByFileNodeIds: async (ids) => ids.flatMap(({ value }) => {
          const file = this.files.get(value);
          if (file !== undefined && this.allowed !== null && !this.allowed(file.node.path.value.slice(1))) this.hidden++;
          if (file === undefined || file.state === null) return [];
          return [new Document(DocumentId.create(value), file.node.id, ContentId.create(value), file.state, MimeType.create('text/asciidoc'))];
        }),
      },
      liveTexts: {
        readTexts: async (_, asked) => {
          this.maybeChange();
          const answers = [...asked].map(([state, have]): [string, CurrentText] => {
            const file = byState(state);
            if (file === undefined) return [state, { kind: 'none' }];
            const token = this.tokenOf(file);
            if (token !== have) return [state, { kind: 'text', token, content: file.text }];
            this.known++;
            return [state, { kind: 'known' }];
          });
          await Promise.resolve();
          this.maybeChange();
          return { success: true, value: new Map(answers) };
        },
      },
      fileStore: {
        read: async (_, path) => {
          this.maybeChange();
          const file = byPath(path.value);
          return file === undefined ? null : Buffer.from(file.text);
        },
        stamp: async (_, path) => {
          const file = byPath(path.value);
          return file === undefined ? null : this.stampOf(file);
        },
      },
    });
  }

  change(): void {
    this.clock.set(new Date(this.now + this.dice([20, 100, 600, 9000][this.dice(4)])));
    const all = [...this.files.values()];
    const file = all[this.dice(all.length)];
    const isMain = file.node.path.value === '/main.adoc';
    switch (this.dice(9)) {
      case 0: {
        if (file.room !== null) this.save(file);
        file.room = null;
        break;
      }
      case 1: {
        if (!isMain && this.dice(3) === 0) this.files.delete(file.node.id.value);
        break;
      }
      case 2: {
        if (!isMain && this.dice(3) === 0 && !this.hasFile('/gone.adoc')) file.node = this.nodeAt(file.node, 'gone.adoc');
        break;
      }
      case 3: {
        if (!this.hasFile('/1.adoc')) this.add('1.adoc', `${this.someLines(1)}\n\n== H\n`);
        break;
      }
      case 4:
      case 5: {
        this.write(file);
        break;
      }
      default: {
        if (file.state === null) break;
        file.room ??= { id: (this.serial += 1), count: 0 };
        const lines = file.text.split('\n');
        lines.splice(this.dice(lines.length + 1), this.dice(2), LINES[this.dice(LINES.length)]);
        file.text = lines.join('\n');
        if (this.fault !== 'keys are not counted') file.room.count++;
      }
    }
  }

  /** Git or somebody outside writes a file nobody has open, with as many characters as it had. */
  write(file: SimulatedFile): void {
    if (file.room !== null) return;
    file.text = file.text.includes('== H') ? file.text.replace('== H', '-= H') : file.text.replace('-= H', '== H');
    this.save(file);
  }

  maybeChange(): void {
    if (this.mayChange && this.dice(3) === 0) this.change();
  }

  private get now(): number {
    return this.clock.now().getTime();
  }

  private someLines(count: number): string {
    return Array.from({ length: count }, () => LINES[this.dice(LINES.length)]).join('\n');
  }

  private nodeAt({ id }: FileNode, path: string): FileNode {
    return fileOf(Number(id.value.slice(-12)), path);
  }

  private hasFile(path: string): boolean {
    return this.nodes.some((node) => node.path.value === path);
  }

  private add(path: string, text: string): void {
    const number = (this.serial += 1);
    const node = fileOf(number, path);
    const state = this.dice(3) === 0 ? null : YjsStateId.create(`550e8400-e29b-41d4-a717-${String(number).padStart(12, '0')}`);
    this.files.set(node.id.value, { node, text, state, room: null, stamp: { value: `${number}`, changedAt: this.now, size: text.length } });
  }

  /** The disk tells times apart by whole seconds, and gives a file its old number again. */
  private save(file: SimulatedFile): void {
    file.stamp = { value: `${file.text.length}.${Math.floor(this.now / 1000)}`, changedAt: this.now, size: file.text.length };
  }

  private stampOf({ stamp, text }: SimulatedFile): FileStamp {
    if (this.fault === 'young stamps are trusted') return { ...stamp, changedAt: 0 };
    return this.fault === 'only sizes are compared' ? { value: `${text.length}`, changedAt: 0, size: text.length } : stamp;
  }

  private tokenOf(file: SimulatedFile): string {
    if (file.room !== null) return `room ${file.room.id}.${file.room.count}`;
    const { value, changedAt } = this.stampOf(file);
    return this.now - changedAt < STAMP_SETTLES_AFTER_MS ? `once ${(this.serial += 1)}` : `saved ${value}`;
  }
}

const RIGHTS = [rightsTo(), rightsTo(['main.adoc', 'c0.adoc', 'sub/*']), rightsTo([], ['review:write'])];

/** Lets a project live for a while, and counts the outlines that are not those of the files as they are. */
async function live(seed: number, fault: Fault) {
  const project = new SimulatedProject(seed, fault);
  const make = (budget?: number): KeptOutlines => new KeptOutlines(project.texts(), budget, async () => project.maybeChange());
  const budget = project.dice(3) === 0 ? undefined : 5000 + project.dice(60_000);
  const processes = [make(budget), make(budget)];
  const count = { asked: 0, wrong: 0, tooBig: 0 };
  const ask = async (outlines: KeptOutlines, file: FileNode, rights: OutlineRights) => {
    const content = project.files.get(file.id.value)?.text ?? '';
    const answer = await outlines.outlineOf({ projectId: PROJECT, file, content, rights, nodes: project.nodes, attributes: new Map() });
    if (!answer.success) throw answer.error;
    return { ...answer.value, linesRead: 0 };
  };
  const someFile = (rights: OutlineRights): FileNode => {
    const main = project.nodes.find(({ name }) => name === 'main.adoc') ?? project.nodes[0];
    const other = project.nodes[project.dice(project.nodes.length)];
    return project.dice(3) === 0 && pathAllowedByPatterns(rights.pathPatterns, other.path.value.slice(1)) ? other : main;
  };
  for (let round = 0; round < 14; round++) {
    for (let changes = project.dice(4); changes > 0; changes--) project.change();
    if (project.dice(20) === 0) processes[0] = make(budget);
    if (project.dice(3) === 0) {
      project.mayChange = true;
      await Promise.all([0, 1, 0].map((process) => ask(processes[process], someFile(RIGHTS[0]), RIGHTS[project.dice(3)])));
      project.mayChange = false;
    }
    const rights = RIGHTS[project.dice(3)];
    const file = someFile(rights);
    const outlines = processes[project.dice(2)];
    if (project.dice(3) === 0) {
      // All files are written, read, and written once more before the clock of the disk goes on.
      for (const one of project.files.values()) project.write(one);
      await ask(outlines, file, rights);
      for (const one of project.files.values()) project.write(one);
    }
    project.allowed = (path) => rights.scopes.includes('files:read') && pathAllowedByPatterns(rights.pathPatterns, path);
    const kept = await ask(outlines, file, rights);
    project.allowed = null;
    const fresh = await ask(make(), file, rights);
    count.asked++;
    if (JSON.stringify(kept) !== JSON.stringify(fresh)) count.wrong++;
    if (budget !== undefined && outlines.bytes > budget) count.tooBig++;
  }
  return { ...count, hidden: project.hidden, known: project.known };
}

async function liveManyTimes(fault: Fault, times: number) {
  const all = { asked: 0, wrong: 0, tooBig: 0, hidden: 0, known: 0 };
  for (let seed = 1; seed <= times; seed++) {
    const one = await live(seed, fault);
    all.asked += one.asked;
    all.wrong += one.wrong;
    all.tooBig += one.tooBig;
    all.hidden += one.hidden;
    all.known += one.known;
  }
  return all;
}

describe('kept outlines while a project lives', () => {
  it('are those of the files as they are, within their memory, and lead nobody to a hidden file', async () => {
    const all = await liveManyTimes('none', 300);
    expect(all).toMatchObject({ asked: 4200, wrong: 0, tooBig: 0, hidden: 0 });
    expect(all.known).toBeGreaterThan(1000);
  }, 60_000);

  it.each(['keys are not counted', 'young stamps are trusted', 'only sizes are compared'] as const)('would be seen to be wrong if %s', async (fault) => {
    const { wrong } = await liveManyTimes(fault, 300);
    expect(wrong).toBeGreaterThan(3);
  }, 60_000);
});
