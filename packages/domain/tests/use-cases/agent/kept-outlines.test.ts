import { KeptSections } from '@asciidocollab/asciidoc-core';
import { AgentGrantId, CollaborativeDocumentUnavailableError, KeptOutlines } from '../../../src';
import type { CurrentText, FileNode, GivenOutline, KeptOutline, OutlineRights, ProjectTexts } from '../../../src';
import { freedBy } from './heap';
import { fileOf, PROJECT, rightsTo } from './outline-world';

const GRANT = AgentGrantId.create('550e8400-e29b-41d4-a716-446655440031');
const OTHER_GRANT = AgentGrantId.create('550e8400-e29b-41d4-a716-446655440032');

/** What the grant was shown of the first file at a version. */
const shownAt = (version: number): GivenOutline => ({ grantId: GRANT, rights: rightsTo(), fileId: fileOf(1, 'main.adoc').id, version });

/** The sections of an outline as an agent is shown them, each with its lines. */
const linesOf = (sections: KeptOutline['sections']) => sections.map(({ id, line }) => ({ id, lines: { from: line, to: line } }));

/** Some regions of one line, each with a condition of its own. */
const regions = (count: number, name: string, line: string): string => Array.from({ length: count }, (_, index) => `ifdef::${name}${index}[]\n${line}\nendif::[]\n`).join('\n');

/** A project whose texts are asked for as from the real reader, with what was asked. */
function project(contents: Readonly<Record<string, string>>) {
  const files = new Map<string, FileNode>();
  const texts = new Map<string, string>();
  const tokens = new Map<string, string>();
  const asked: string[][] = [];
  let changes = 0;
  const state: { isDown: boolean; unreadable: string | null; whileReading: () => void } = { isDown: false, unreadable: null, whileReading: () => undefined };
  const unreadableTokens = new Map<string, string>();
  const put = (path: string, content: string): void => {
    if (!files.has(path)) files.set(path, fileOf(files.size + 1, path));
    texts.set(path, content);
    tokens.set(path, `${path} ${changes += 1}`);
  };
  for (const [path, content] of Object.entries(contents)) put(path, content);
  const reader: Pick<ProjectTexts, 'read'> = {
    read: async (_, wanted) => {
      if (state.isDown) return { success: false, error: new CollaborativeDocumentUnavailableError() };
      asked.push(wanted.map(({ file }) => file.path.value.slice(1)));
      const answers = new Map<string, CurrentText>();
      for (const { file, have } of wanted) {
        const path = file.path.value.slice(1);
        const content = texts.get(path);
        const token = tokens.get(path) ?? '';
        if (have !== null && have === unreadableTokens.get(path)) answers.set(file.id.value, { kind: 'known' });
        else if (unreadableTokens.has(path)) answers.set(file.id.value, { kind: 'unreadable', token: unreadableTokens.get(path) });
        else if (path === state.unreadable) answers.set(file.id.value, { kind: 'unreadable' });
        else if (content === undefined) answers.set(file.id.value, { kind: 'none' });
        else answers.set(file.id.value, have === token ? { kind: 'known' } : { kind: 'text', token, content });
      }
      state.whileReading();
      await Promise.resolve();
      return { success: true, value: answers };
    },
  };
  const make = (budget?: number, pause = async (): Promise<void> => undefined) => new KeptOutlines(reader, budget, pause);
  const ask = async (outlines: KeptOutlines, path = 'main.adoc', rights: OutlineRights = rightsTo(), attributes: ReadonlyMap<string, string> = new Map()) => {
    const file = files.get(path);
    if (file === undefined) throw new Error(`no ${path}`);
    const answer = await outlines.outlineOf({ projectId: PROJECT, file, content: texts.get(path) ?? '', rights, nodes: [...files.values()], attributes });
    if (!answer.success) throw answer.error;
    return answer.value;
  };
  const idsFor = async (outlines: KeptOutlines, rights?: OutlineRights): Promise<string[]> => {
    const { sections } = await ask(outlines, 'main.adoc', rights);
    return sections.map(({ id }) => id);
  };
  const tokenOf = async (...request: Parameters<typeof ask>): Promise<string> => {
    const { token } = await ask(...request);
    return token;
  };
  const linesReadFor = async (...request: Parameters<typeof ask>): Promise<number> => {
    const { linesRead } = await ask(...request);
    return linesRead;
  };
  return { tokenOf, linesReadFor, files, texts, asked, state, unreadableTokens, put, reader, make, ask, idsFor };
}

/** When each of twenty that ask at once has its answer, with how many had to be read. */
const askTwenty = async (world: ReturnType<typeof project>, answersAfter: number, pause = async (): Promise<void> => undefined) => {
  const slow: Pick<ProjectTexts, 'read'> = {
    read: async (...question) => {
      await new Promise((resolve) => { setTimeout(resolve, answersAfter); });
      return world.reader.read(...question);
    },
  };
  const outlines = new KeptOutlines(slow, undefined, pause);
  const times: number[] = [];
  const all = Promise.allSettled(Array.from({ length: 20 }, () => world.ask(outlines).finally(() => times.push(Date.now()))));
  await jest.advanceTimersByTimeAsync(answersAfter * 50);
  const answers = await all;
  return { times, answers, read: answers.filter((answer) => answer.status === 'fulfilled' && answer.value.linesRead > 0).length };
};

describe('the outline of a file', () => {
  it('has the numbers and levels its included files give it, however deep they are', async () => {
    const { make, ask, asked } = project({
      'main.adoc': 'include::parts/a.adoc[]\n\n== Same\n',
      'parts/a.adoc': ':leveloffset: +1\n\ninclude::../b.adoc[]\n',
      'b.adoc': '= Same\n',
    });
    const { sections, included } = await ask(make());
    expect(sections).toMatchObject([{ id: '_same_2', level: 2, line: 3 }]);
    expect(included).toEqual(['parts/a.adoc', 'b.adoc']);
    expect(asked).toEqual([['parts/a.adoc'], ['b.adoc']]);
  });

  it('finds the files a target with attributes names, also those the project sets', async () => {
    const { make, ask } = project({ 'main.adoc': ':b: b\n\ninclude::{a}.adoc[]\n\ninclude::{b}.adoc[]\n\n== Same\n', 'a.adoc': '== Same\n\ninclude::c.adoc[]\n', 'b.adoc': '== Same\n', 'c.adoc': '== Same\n' });
    const { sections } = await ask(make(), 'main.adoc', rightsTo(), new Map([['a', 'a']]));
    expect(sections.map(({ id }) => id)).toEqual(['_same_4']);
  });

  it('does not include a file within itself, and nothing from outside the project', async () => {
    const { make, idsFor, asked } = project({ 'main.adoc': 'include::main.adoc[]\n\ninclude::a.adoc[]\n\ninclude::../../x.adoc[]\n\ninclude::https://example.org/a.adoc[]\n\n== Same\n', 'a.adoc': 'include::main.adoc[]\n\n== Same\n' });
    expect(await idsFor(make())).toEqual(['_same_2']);
    expect(asked).toEqual([['a.adoc']]);
  });

  it('is found again with one question and without reading, and after a change by reading what is around it', async () => {
    const chapters = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`c${index}.adoc`, `== Chapter ${index}\n\n${'text\n\n'.repeat(60)}`]));
    const { make, ask, put, asked } = project({ 'main.adoc': `${Object.keys(chapters).map((path) => `include::${path}[]\n\n`).join('')}== Last\n`, ...chapters });
    const outlines = make();
    const first = await ask(outlines);
    asked.length = 0;
    expect(await ask(outlines)).toEqual({ ...first, linesRead: 0 });
    expect(asked).toHaveLength(1);
    put('c20.adoc', `== Last\n\n${'text\n\n'.repeat(60)}`);
    const changed = await ask(outlines);
    expect(changed.sections).toMatchObject([{ id: '_last_2' }]);
    // The book has about 5,000.
    expect(changed.linesRead).toBeLessThan(1000);
  });

  it('asks at once for the files that only reading has found, and reads nothing when they are the same', async () => {
    const { make, ask, asked } = project({ 'main.adoc': ':a: a\n\ninclude::{a}.adoc[]\n\ninclude::b.adoc[]\n', 'a.adoc': '== A\n', 'b.adoc': '== B\n' });
    const outlines = make();
    await ask(outlines);
    asked.length = 0;
    expect(await ask(outlines)).toMatchObject({ linesRead: 0, included: ['a.adoc', 'b.adoc'] });
    expect(asked.map((files) => files.toSorted())).toEqual([['a.adoc', 'b.adoc']]);
  });

  it('lets others run while a long document is read', async () => {
    const { make, ask } = project({ 'main.adoc': '== A\n\ntext\n\n'.repeat(10_000) });
    const pause = jest.fn(async () => undefined);
    const { sections } = await ask(make(undefined, pause));
    expect(sections).toHaveLength(10_000);
    expect(pause.mock.calls.length).toBeGreaterThan(3);
  });

  it('lets others run by itself where nothing else is said', async () => {
    const { reader, ask } = project({ 'main.adoc': '== A\n\ntext\n\n'.repeat(10_000) });
    let hasRun = false;
    setTimeout(() => { hasRun = true; }, 0);
    await ask(new KeptOutlines(reader));
    expect(hasRun).toBe(true);
  });

  it('is that of the files as they are when one goes, comes or moves', async () => {
    const { files, texts, make, idsFor, put } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': '== Same\n' });
    const outlines = make();
    expect(await idsFor(outlines)).toEqual(['_same_2']);
    texts.delete('a.adoc');
    expect(await idsFor(outlines)).toEqual(['_same']);
    files.delete('a.adoc');
    expect(await idsFor(outlines)).toEqual(['_same']);
    put('a.adoc', '== Same\n\n== Same\n');
    expect(await idsFor(outlines)).toEqual(['_same_3']);
  });

  it('does not go on with the text of a file that can not be read any more', async () => {
    const { unreadableTokens, make, ask } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': '== Same\n' });
    const outlines = make();
    await ask(outlines);
    unreadableTokens.set('a.adoc', 'too large');
    const first = await ask(outlines);
    const second = await ask(outlines);
    expect([first, second]).toMatchObject([1, 2].map(() => ({ sections: [{ id: '_same' }], included: [], unread: ['a.adoc'] })));
  });

  it('says that titles may be missing where a file has too many conditions, and names no file for it', async () => {
    const { make, ask, put } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': 'word\n' });
    const outlines = make();
    const all = await ask(outlines);
    expect(all).toMatchObject({ unread: [], mayMissTitles: false });
    put('main.adoc', `include::a.adoc[]\n\n|===\n${regions(3000, 'x', '| a')}|===\n\n${regions(20, 'y', '== In')}\ninclude::a.adoc[]\n`);
    expect(await ask(outlines)).toMatchObject({ unread: [], mayMissTitles: true });
  });

  it('follows the folder its file is moved to', async () => {
    const { files, texts, make, ask } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': '== Same\n', 'sub/a.adoc': '== Other\n' });
    const outlines = make();
    await ask(outlines);
    files.set('sub/main.adoc', fileOf(1, 'sub/main.adoc'));
    files.delete('main.adoc');
    texts.set('sub/main.adoc', texts.get('main.adoc') ?? '');
    const { sections } = await ask(outlines, 'sub/main.adoc');
    expect(sections).toMatchObject([{ id: '_same' }]);
  });

  it('is not given while the live documents can not be reached, also when one is kept', async () => {
    const { state, make, idsFor } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': '== Same\n' });
    const outlines = make();
    await idsFor(outlines);
    state.isDown = true;
    await expect(idsFor(outlines)).rejects.toBeInstanceOf(CollaborativeDocumentUnavailableError);
    state.isDown = false;
    expect(await idsFor(outlines)).toEqual(['_same_2']);
  });

  it('says nothing of a file that can not be read, and takes it in once it can', async () => {
    const { state, make, idsFor } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': '== Same\n' });
    const outlines = make();
    state.unreadable = 'a.adoc';
    expect(await idsFor(outlines)).toEqual(['_same']);
    state.unreadable = null;
    expect(await idsFor(outlines)).toEqual(['_same_2']);
  });

  it('is right when a text is dropped while a request waits for the answer that it is still the same', async () => {
    const { state, make, idsFor, ask } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': `== Same\n\n${'x'.repeat(4000)}\n`, 'other.adoc': 'include::b.adoc[]\n', 'b.adoc': 'y'.repeat(12_000) });
    const outlines = make(70_000);
    await idsFor(outlines);
    let other: Promise<unknown> = Promise.resolve();
    state.whileReading = () => {
      state.whileReading = () => undefined;
      other = ask(outlines, 'other.adoc');
    };
    expect(await idsFor(outlines)).toEqual(['_same_2']);
    await other;
    expect(await idsFor(outlines)).toEqual(['_same_2']);
  });
});

describe('what an outline does not hold', () => {
  it('is named, where a file could not be read or has no text, and is not asked for again while it stays so', async () => {
    const { state, unreadableTokens, texts, make, ask, put } = project({
      'main.adoc': 'include::a.adoc[]\n\ninclude::film.mp4[]\n\ninclude::empty.adoc[]\n\ninclude::b.adoc[]\n\ninclude::nowhere.adoc[]\n\n== Same\n',
      'a.adoc': '== Same\n', 'film.mp4': '', 'empty.adoc': '', 'b.adoc': '== Same\n', 'other.adoc': '',
    });
    const outlines = make();
    unreadableTokens.set('film.mp4', 'film 1');
    texts.delete('empty.adoc');
    state.unreadable = 'a.adoc';
    const first = await ask(outlines);
    expect(first).toMatchObject({ unread: ['a.adoc', 'film.mp4', 'empty.adoc'], included: ['b.adoc'], sections: [{ id: '_same_2' }] });
    expect(await ask(outlines)).toEqual({ ...first, linesRead: 0 });
    state.unreadable = null;
    unreadableTokens.clear();
    put('empty.adoc', '');
    const later = await ask(outlines);
    expect(later).toMatchObject({ unread: [], sections: [{ id: '_same_3' }] });
    expect(later.token).not.toBe(first.token);
  });

  it('changes the token also where the sections stay the same', async () => {
    const { state, make, ask } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': 'text\n' });
    const outlines = make();
    const whole = await ask(outlines);
    state.unreadable = 'a.adoc';
    const partly = await ask(outlines);
    expect(partly.sections).toEqual(whole.sections);
    expect(partly.token).not.toBe(whole.token);
  });

  it('is read as a file that can not be reached, not as one that is not there', async () => {
    const text = 'include::a.adoc[]\ninclude::a.adoc[opts=optional]\n\n== Same\n';
    const { state, make, ask } = project({ 'main.adoc': text, 'a.adoc': '' });
    const resolve = jest.spyOn(KeptSections.prototype, 'readInSteps');
    state.unreadable = 'a.adoc';
    await ask(make());
    const { resolveInclude } = resolve.mock.calls[0][1];
    expect(resolveInclude?.('a.adoc', 'main.adoc', new Set(['main.adoc']))).toBe('unavailable');
    expect(resolveInclude?.('gone.adoc', 'main.adoc', new Set(['main.adoc']))).toBe('missing');
    resolve.mockRestore();
  });

  it('names no file its reader may not see, nor says that there is one', async () => {
    const { state, make, ask } = project({ 'main.adoc': 'include::hidden/a.adoc[]\n\ninclude::hidden/none.adoc[]\n', 'hidden/a.adoc': '' });
    state.unreadable = 'hidden/a.adoc';
    expect(await ask(make(), 'main.adoc', rightsTo(['main.adoc']))).toMatchObject({ unread: [], included: [] });
  });
});

describe('the token of an outline', () => {
  const contents = { 'main.adoc': 'include::a.adoc[]\n\ninclude::{x}.adoc[]\n\n== Same\n', 'a.adoc': '== Same\n', 'b.adoc': '== Same\n\n== Same\n' };

  it('stays as long as the outline does, also when it is worked out anew', async () => {
    const { make, ask, put, tokenOf } = project(contents);
    const outlines = make();
    const { token } = await ask(outlines);
    expect(await tokenOf(outlines)).toBe(token);
    expect(await tokenOf(make())).toBe(token);
    put('a.adoc', '== Same\n\nMore words.\n');
    expect(await tokenOf(outlines)).toBe(token);
  });

  it('is another one when an included text, a render option or what one may see changes it, though the file is the same', async () => {
    const { make, ask, put } = project(contents);
    const outlines = make();
    const first = await ask(outlines);
    const withOption = await ask(outlines, 'main.adoc', rightsTo(), new Map([['x', 'b']]));
    const withOther = await ask(outlines, 'main.adoc', rightsTo(), new Map([['x', 'a']]));
    const withLess = await ask(outlines, 'main.adoc', rightsTo(['main.adoc', 'b.adoc']));
    put('a.adoc', '== Other\n');
    const later = await ask(outlines);
    expect([first, withOption, withOther, withLess, later].map(({ sections }) => sections[0].id)).toEqual(['_same_2', '_same_4', '_same_3', '_same', '_same']);
    expect(new Set([first, withOption, withOther, withLess].map(({ token }) => token)).size).toBe(4);
    expect(later.token).not.toBe(first.token);
  });
});

describe('an outline of a document that reaches a limit', () => {
  // More includes than one document may have.
  const contents = { 'main.adoc': `include::gone.adoc[]\n\n${'include::a.adoc[]\n\n'.repeat(10_000)}== Last\n`, 'a.adoc': 'text\n' };

  it('is found at once while nothing it was made of changes', async () => {
    const { make, ask, put, linesReadFor } = project(contents);
    const outlines = make();
    const first = await ask(outlines);
    expect(first.linesRead).toBeGreaterThan(10_000);
    expect(await ask(outlines)).toEqual({ ...first, linesRead: 0 });
    expect(outlines.bytes).toBeGreaterThan(2 * contents['main.adoc'].length);
    put('a.adoc', 'words\n');
    expect(await linesReadFor(outlines)).toBeGreaterThan(0);
  }, 60_000);

  it.each([
    ['a file comes to where none was', { 'gone.adoc': 'x\n' }],
    ['its own text changes', { 'main.adoc': `${contents['main.adoc']}\n` }],
  ])('is worked out anew when %s', async (_, change) => {
    const { make, ask, put, linesReadFor } = project(contents);
    const outlines = make();
    await ask(outlines);
    for (const [path, content] of Object.entries(change)) put(path, content);
    expect(await linesReadFor(outlines)).toBeGreaterThan(0);
  }, 60_000);

  it('is worked out anew with other render options and for somebody with other rights', async () => {
    const { make, ask, linesReadFor } = project(contents);
    const outlines = make();
    await ask(outlines);
    expect(await linesReadFor(outlines, 'main.adoc', rightsTo(), new Map([['x', 'y']]))).toBeGreaterThan(0);
    expect(await linesReadFor(outlines, 'main.adoc', rightsTo(['main.adoc']))).toBeGreaterThan(0);
  }, 60_000);
});

describe('an outline that takes too much room to go on from', () => {
  it('is still found at once while nothing it was made of changes', async () => {
    const { make, ask } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Last\n', 'a.adoc': 'text\n\n'.repeat(3000) });
    const whole = make();
    const first = await ask(whole);
    const outlines = make(whole.bytes / 2);
    await ask(outlines);
    expect(await ask(outlines)).toEqual({ ...first, linesRead: 0 });
    expect(outlines.bytes).toBeLessThan(whole.bytes / 2);
  });
});

describe('outlines that are asked for together', () => {
  const contents = { 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': '== Same\n\ntext\n\n'.repeat(5000) };

  it('are read once when they are the same, and each one asks whether the texts still are', async () => {
    const { make, ask, asked } = project(contents);
    const outlines = make();
    const all = await Promise.all(Array.from({ length: 5 }, () => ask(outlines)));
    expect(all.filter(({ linesRead }) => linesRead > 0)).toHaveLength(1);
    expect(new Set(all.map(({ token }) => token)).size).toBe(1);
    expect(asked).toHaveLength(5);
  });

  it('are read on their own with another text, other render options or other rights', async () => {
    const { make, ask, put } = project(contents);
    const outlines = make();
    const first = ask(outlines);
    const others = [ask(outlines, 'main.adoc', rightsTo(), new Map([['x', 'y']])), ask(outlines, 'main.adoc', rightsTo(['main.adoc']))];
    put('main.adoc', `${contents['main.adoc']}\n== Same\n`);
    const later = ask(outlines);
    const [one, option, rights, newer] = await Promise.all([first, ...others, later]);
    expect([one, option, rights, newer].map(({ sections }) => sections.map(({ id }) => id))).toEqual([['_same_5001'], ['_same_5001'], ['_same'], ['_same_5001', '_same_5002']]);
  });

  it('do not wait for one of an older text', async () => {
    const { make, ask, put, idsFor } = project(contents);
    let isFirst = true;
    let goOn = (): void => undefined;
    const outlines = make(undefined, async () => {
      if (!isFirst) return;
      isFirst = false;
      await new Promise<void>((resolve) => { goOn = resolve; });
    });
    const older = ask(outlines);
    // The first has begun to read by then.
    while (isFirst) await new Promise((resolve) => { setTimeout(resolve, 1); });
    put('main.adoc', `${contents['main.adoc']}\n== Same\n`);
    expect(await idsFor(outlines)).toHaveLength(2);
    goOn();
    const { sections } = await older;
    expect(sections).toHaveLength(1);
  });

  it('are read again by the one that finds a text changed meanwhile', async () => {
    const { make, ask, put, state } = project(contents);
    const outlines = make();
    state.whileReading = () => {
      state.whileReading = () => undefined;
      put('a.adoc', '== Same\n');
    };
    const [one, other] = await Promise.all([ask(outlines), ask(outlines)]);
    expect([one.sections[0].id, other.sections[0].id]).toEqual(['_same_5001', '_same_2']);
  });

  describe('while each question to the reader takes its time', () => {
    beforeEach(() => jest.useFakeTimers({ now: 0 }));
    afterEach(() => jest.useRealTimers());

    it('are all there after the time of one, which alone is read', async () => {
      const { times, answers, read } = await askTwenty(project(contents), 100);
      expect(answers.every(({ status }) => status === 'fulfilled')).toBe(true);
      expect(Math.max(...times)).toBe(100);
      expect(read).toBe(1);
    });

    it('wait once more where only reading tells which files are included', async () => {
      const { times, read } = await askTwenty(project({ ...contents, 'main.adoc': ':a: a\n\ninclude::{a}.adoc[]\n\n== Same\n' }), 100);
      expect(Math.max(...times)).toBeLessThanOrEqual(200);
      expect(read).toBe(1);
    });

    it('have all failed after the time of one when the reader is silent', async () => {
      const world = project(contents);
      world.state.isDown = true;
      const { times, answers } = await askTwenty(world, 5000);
      expect(answers.every(({ status }) => status === 'rejected')).toBe(true);
      expect(Math.max(...times)).toBe(5000);
    });

    it('have all failed after the time of two when each reading fails', async () => {
      const { times, answers } = await askTwenty(project(contents), 100, async () => {
        await new Promise((resolve) => { setTimeout(resolve, 50); });
        throw new Error('stopped');
      });
      expect(answers.every(({ status }) => status === 'rejected')).toBe(true);
      expect(Math.max(...times)).toBe(200);
    });

    it('go on side by side after one of them has failed', async () => {
      let pauses = 0;
      const { times, answers } = await askTwenty(project(contents), 100, async () => {
        pauses += 1;
        await new Promise((resolve) => { setTimeout(resolve, 10); });
        if (pauses === 1) throw new Error('stopped');
      });
      expect(answers.filter(({ status }) => status === 'rejected')).toHaveLength(1);
      // One after another they would take twenty times as long as the first.
      expect(Math.max(...times)).toBeLessThan(3 * Math.min(...times));
    });
  });

  it('do not wait for one that reads an older text of an included file, but for one that knows more files', async () => {
    const { make, ask, put } = project({ ...contents, 'main.adoc': ':b: b\n\ninclude::a.adoc[]\n\ninclude::{b}.adoc[]\n\n== Same\n', 'b.adoc': contents['a.adoc'] });
    let pauses = 0;
    let goOn = (): void => undefined;
    const outlines = make(undefined, async () => {
      pauses += 1;
      // By then the first has found the other file.
      if (pauses === 8) await new Promise<void>((resolve) => { goOn = resolve; });
    });
    const first = ask(outlines);
    while (pauses < 8) await new Promise((resolve) => { setTimeout(resolve, 1); });
    const same = ask(outlines);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(pauses).toBe(8);
    put('a.adoc', '== Same\n');
    const changed = await ask(outlines);
    expect(changed.sections).toMatchObject([{ id: '_same_5002' }]);
    goOn();
    const answers = await Promise.all([first, same]);
    expect(answers.map(({ sections }) => sections[0].id)).toEqual(['_same_10001', '_same_10001']);
  });

  it('do not fail with the one they wait for', async () => {
    const { make, ask } = project(contents);
    let pauses = 0;
    const outlines = make(undefined, async () => {
      if ((pauses += 1) === 1) throw new Error('stopped');
    });
    const answers = await Promise.allSettled([ask(outlines), ask(outlines), ask(outlines)]);
    expect(answers.map(({ status }) => status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
  });
});

describe('an outline for somebody who may not see every file', () => {
  const contents = { 'main.adoc': 'include::hidden/a.adoc[]\n\ninclude::open.adoc[]\n\n== Same\n', 'open.adoc': '== Same\n\ninclude::hidden/{x}.adoc[]\n', 'hidden/a.adoc': '== Same\n' };

  it('is the same whether a hidden file is there or not, and nobody asks for it', async () => {
    const withIt = project(contents);
    const withoutIt = project({ 'main.adoc': contents['main.adoc'], 'open.adoc': contents['open.adoc'] });
    const rights = rightsTo(['main.adoc', 'open.adoc']);
    const [one, other] = await Promise.all([withIt, withoutIt].map((world) => world.ask(world.make(), 'main.adoc', rights, new Map([['x', 'a']]))));
    expect(one).toEqual(other);
    expect(one.sections).toMatchObject([{ id: '_same_2' }]);
    expect(withIt.asked).toEqual([['open.adoc']]);
    expect(withoutIt.asked).toEqual(withIt.asked);
  });

  it('takes nothing from what is kept for others', async () => {
    const { make, idsFor, asked } = project(contents);
    const outlines = make();
    expect(await idsFor(outlines)).toEqual(['_same_3']);
    asked.length = 0;
    expect(await idsFor(outlines, rightsTo(['main.adoc', 'open.adoc']))).toEqual(['_same_2']);
    expect(asked.flat()).not.toContain('hidden/a.adoc');
    expect(await idsFor(outlines)).toEqual(['_same_3']);
  });

  it('is that of the file alone without the right to read files', async () => {
    const { make, idsFor, asked } = project(contents);
    expect(await idsFor(make(), rightsTo([], ['files:write']))).toEqual(['_same']);
    expect(asked).toEqual([]);
  });

  it('does not ask for a file again once it is moved to where it is hidden', async () => {
    const { files, make, idsFor, asked } = project(contents);
    const outlines = make();
    const rights = rightsTo(['main.adoc', 'open.adoc']);
    await idsFor(outlines, rights);
    files.set('hidden/open.adoc', fileOf(2, 'hidden/open.adoc'));
    files.delete('open.adoc');
    asked.length = 0;
    expect(await idsFor(outlines, rights)).toEqual(['_same']);
    expect(asked).toEqual([]);
  });
});

describe('the outline somebody was shown', () => {
  it('is kept for that one alone, for that version and those rights', async () => {
    const { make, ask, files } = project({ 'main.adoc': '== A\n' });
    const outlines = make();
    const { sections } = await ask(outlines);
    const file = files.get('main.adoc') ?? fileOf(1, 'main.adoc');
    const to = { grantId: GRANT, rights: rightsTo(), fileId: file.id, version: 3 };
    outlines.give(to, linesOf(sections));
    expect(outlines.givenTo(to)).toEqual(linesOf(sections));
    expect(outlines.givenTo({ ...to, version: 4 })).toBeNull();
    expect(outlines.givenTo({ ...to, grantId: OTHER_GRANT })).toBeNull();
    expect(outlines.givenTo({ ...to, rights: rightsTo(['main.adoc']) })).toBeNull();
    expect(outlines.givenTo({ ...to, rights: rightsTo([], ['files:write']) })).toBeNull();
    expect(outlines.givenTo({ ...to, fileId: fileOf(9, 'x').id })).toBeNull();
  });

  it('is the last one that was shown of a version, as an included file can change it', async () => {
    const { make, ask, put } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Same\n', 'a.adoc': '== Same\n' });
    const outlines = make();
    const before = await ask(outlines);
    outlines.give(shownAt(3), linesOf(before.sections));
    put('a.adoc', '');
    const after = await ask(outlines);
    outlines.give(shownAt(3), linesOf(after.sections));
    expect(before.sections).not.toEqual(after.sections);
    expect(outlines.givenTo(shownAt(3))).toEqual(linesOf(after.sections));
  });

  it('goes when there is no more room', async () => {
    const { make, ask } = project({ 'main.adoc': '== A\n' });
    const outlines = make(2000);
    const { sections } = await ask(outlines);
    for (let version = 1; version <= 20; version++) outlines.give(shownAt(version), linesOf(sections));
    expect(outlines.givenTo(shownAt(1))).toBeNull();
    expect(outlines.givenTo(shownAt(20))).toEqual(linesOf(sections));
  });
});

describe('the memory for outlines', () => {
  const long = Array.from({ length: 12_000 }, (_, index) => `== Title ${index}\n\nA sentence somebody has written, with some words in it.\n\n`);

  it('is as little as is allowed, and what finds no room is given all the same', async () => {
    const { make, ask } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Last\n', 'a.adoc': '== Last\n\ntext\n\n'.repeat(300) });
    const small = make(500);
    const expected = await ask(make());
    expect(await ask(small)).toEqual(expected);
    expect(await ask(small)).toEqual(expected);
    expect(small.bytes).toBeLessThanOrEqual(500);
  });

  it('has the texts in it that an outline holds, when they are others than the ones kept by now', async () => {
    // So few lines that nothing else counts them.
    const long = `${'word '.repeat(20_000)}\n\n`.repeat(10);
    const { make, ask, put } = project({ 'main.adoc': 'include::a.adoc[]\n\n== Last\n', 'a.adoc': long, 'other.adoc': 'include::a.adoc[]\n' });
    const outlines = make();
    await ask(outlines);
    // The text itself, and what the outline holds of it.
    expect(outlines.bytes).toBeGreaterThan(4 * long.length);
    put('a.adoc', '');
    await ask(outlines, 'other.adoc');
    expect(outlines.bytes).toBeGreaterThan(2 * long.length);
  });

  it('is counted as it is held, after many edits of a long file and of one it includes', async () => {
    const BUDGET = 40_000_000;
    const held: KeptOutlines[] = [];
    // In a function of its own, so that nothing but the list still leads to the outlines.
    const fill = async (): Promise<{ readonly most: number; readonly last: number }> => {
      const main = [...long];
      const included = long.slice(0, 1000);
      const { make, ask, put } = project({ 'main.adoc': '', 'a.adoc': '' });
      const outlines = make(BUDGET);
      let most = 0;
      for (let edit = 0; edit <= 700; edit++) {
        main[(edit * 7919) % main.length] = `== Edited ${edit}\n\nAnother sentence.\n\n`;
        if (edit % 10 === 0) included[(edit * 31) % included.length] = `== Included ${edit}\n\n`;
        put('main.adoc', `include::a.adoc[]\n\n${main.join('')}`);
        put('a.adoc', included.join(''));
        const { sections } = await ask(outlines);
        outlines.give(shownAt(edit), linesOf(sections));
        most = Math.max(most, outlines.bytes);
      }
      held.push(outlines);
      return { most, last: outlines.bytes };
    };
    const { most, last } = await fill();
    const freed = freedBy(() => { held.length = 0; });
    expect(most).toBeLessThanOrEqual(BUDGET);
    expect(last).toBeGreaterThan(BUDGET / 2);
    expect(freed).toBeLessThan(BUDGET);
    expect(freed).toBeGreaterThan(BUDGET / 8);
  }, 180_000);
});
