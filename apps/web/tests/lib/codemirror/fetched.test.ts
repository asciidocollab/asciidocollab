import { Access, Fetched, LOAD_LIMIT, WAIT_AFTER_FAILURE, type Loaded } from '@/lib/codemirror/fetched';

const here = (value: string): Loaded<string> => ({ kind: 'here', value });
const never = new AbortController().signal;

/** Questions to a server that answers when the test says so. */
function server() {
  const asked: { readonly id: string; readonly answer: (loaded: Loaded<string>) => void; readonly fail: () => void; readonly signal: AbortSignal }[] = [];
  const texts = new Fetched<string>((id, signal) => new Promise((answer, fail) => {
    asked.push({ id, answer, fail: () => fail(new Error('down')), signal });
  }));
  return { asked, texts };
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('what the server has sent', () => {
  it('is needed until it is here, and again once it has changed, but stays meanwhile', async () => {
    const { asked, texts } = server();
    expect([texts.needs('a'), texts.get('a')]).toEqual([true, null]);
    const loading = texts.fetch(['a'], never);
    asked[0].answer(here('one'));
    await loading;
    expect([texts.needs('a'), texts.get('a'), texts.revision]).toEqual([false, 'one', 1]);
    texts.changed('a');
    expect([texts.needs('a'), texts.get('a')]).toEqual([true, 'one']);
    const again = texts.fetch(['a'], never);
    asked[1].answer(here('one'));
    await again;
    expect([texts.needs('a'), texts.revision]).toEqual([false, 1]);
    texts.allChanged();
    expect([texts.needs('a'), texts.get('a')]).toEqual([true, 'one']);
  });

  it('can be that there is none, which is not asked again', async () => {
    const { asked, texts } = server();
    const loading = texts.fetch(['a'], never);
    asked[0].answer({ kind: 'none' });
    await loading;
    expect([texts.needs('a'), texts.get('a'), texts.hasFailed('a')]).toEqual([false, null, false]);
  });

  it.each(['changed', 'allChanged'] as const)('is used, but asked for again, when it changed while it was loading (%s)', async (told) => {
    const { asked, texts } = server();
    const loading = texts.fetch(['a'], never);
    texts[told]('a');
    asked[0].answer(here('one'));
    await loading;
    expect([texts.get('a'), texts.needs('a')]).toEqual(['one', true]);
  });

  it('is asked for six at a time', async () => {
    const { asked, texts } = server();
    void texts.fetch(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], never);
    expect(asked).toHaveLength(6);
    asked[2].answer(here('c'));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked.map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  });
});

describe('what the server does not send', () => {
  it('has failed after twenty seconds and not before, and is asked for again half a minute later', async () => {
    const { asked, texts } = server();
    let isOver = false;
    void texts.fetch(['a'], never).then(() => {
      isOver = true;
    });
    await jest.advanceTimersByTimeAsync(LOAD_LIMIT - 1);
    expect([isOver, asked[0].signal.aborted]).toEqual([false, false]);
    await jest.advanceTimersByTimeAsync(1);
    expect([isOver, asked[0].signal.aborted, texts.hasFailed('a'), texts.needs('a')]).toEqual([true, true, true, false]);
    const again = Date.now() + WAIT_AFTER_FAILURE;
    expect([texts.nextTry(['b', 'a']), texts.nextTry(['b'])]).toEqual([again, null]);
    await jest.advanceTimersByTimeAsync(WAIT_AFTER_FAILURE + 100);
    // Also when that time has passed unnoticed.
    expect([texts.needs('a'), texts.nextTry(['a'])]).toEqual([true, again]);
  });

  it.each(['a request that breaks', 'an error of the server'])('is asked for again before that only once somebody says so, after %s', async (kind) => {
    const { asked, texts } = server();
    const loading = texts.fetch(['a'], never);
    if (kind === 'a request that breaks') asked[0].fail();
    else asked[0].answer({ kind: 'failed' });
    await loading;
    texts.allChanged();
    texts.changed('b');
    expect(texts.needs('a')).toBe(false);
    texts.changed('a');
    expect([texts.needs('a'), texts.hasFailed('a')]).toEqual([true, true]);
    const again = texts.fetch(['a'], never);
    asked[1].fail();
    await again;
    expect(texts.needs('a')).toBe(false);
    texts.tryAgain();
    expect(texts.needs('a')).toBe(true);
  });

  it('is asked for by nobody for half a minute once one is signed out, unless somebody tries again', async () => {
    const { asked, texts } = server();
    const loading = texts.fetch(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], never);
    for (const { answer } of asked) answer({ kind: 'refused' });
    await loading;
    expect(asked).toHaveLength(6);
    expect([texts.hasFailed('a'), texts.hasFailed('h'), texts.nextTry(['a', 'h'])]).toEqual([true, true, Date.now() + WAIT_AFTER_FAILURE]);
    await jest.advanceTimersByTimeAsync(WAIT_AFTER_FAILURE - 1);
    expect([texts.needs('a'), texts.needs('new')]).toEqual([false, false]);
    texts.tryAgain();
    expect([texts.needs('a'), texts.needs('new')]).toEqual([true, true]);
  });

  it('is not asked for in turn when the server is silent, and next time the others come first', async () => {
    const { asked, texts } = server();
    const ids = Array.from({ length: 200 }, (_, index) => `f${index}`);
    let isOver = false;
    void texts.fetch(ids, never).then(() => {
      isOver = true;
    });
    await jest.advanceTimersByTimeAsync(LOAD_LIMIT);
    expect([isOver, asked.length, ids.every((id) => texts.hasFailed(id) && !texts.needs(id))]).toEqual([true, 12, true]);
    expect(asked.every(({ signal }) => signal.aborted)).toBe(true);
    await jest.advanceTimersByTimeAsync(WAIT_AFTER_FAILURE);
    void texts.fetch(ids, never);
    expect(asked.slice(12).map(({ id }) => id)).toEqual(['f12', 'f13', 'f14', 'f15', 'f16', 'f17']);
  });

  it('gives its place to the others after half its time, with never more than twelve under way', async () => {
    const { asked, texts } = server();
    const ids = Array.from({ length: 40 }, (_, index) => `f${index}`);
    const loading = texts.fetch(ids, never);
    await jest.advanceTimersByTimeAsync(LOAD_LIMIT / 2 - 1);
    expect(asked).toHaveLength(6);
    await jest.advanceTimersByTimeAsync(1);
    expect(asked).toHaveLength(12);
    await jest.advanceTimersByTimeAsync(LOAD_LIMIT / 2 - 1);
    expect(asked).toHaveLength(12);
    asked[0].answer(here('late'));
    asked[6].answer(here('good'));
    await jest.advanceTimersByTimeAsync(0);
    expect([texts.get('f0'), texts.get('f6')]).toEqual(['late', 'good']);
    expect(asked).toHaveLength(13);
    await jest.advanceTimersByTimeAsync(1);
    // The other five of the first six are over, and those after them make room in turn.
    expect(asked.filter(({ signal }) => signal.aborted)).toHaveLength(5);
    expect(asked).toHaveLength(18);
    // It grows with each answer.
    for (const { answer } of asked) {
      answer(here('good'));
      await jest.advanceTimersByTimeAsync(0);
    }
    await loading;
    expect(ids.filter((id) => texts.get(id) === null)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5']);
  });

  it('keeps no other from being asked for while the server answers', async () => {
    const { asked, texts } = server();
    const ids = Array.from({ length: 100 }, (_, index) => `f${index}`);
    let isOver = false;
    void texts.fetch(ids, never).then(() => {
      isOver = true;
    });
    for (let second = 0; second < 60 && !isOver; second++) {
      await jest.advanceTimersByTimeAsync(1000);
      // Five hang, the others take a second each.
      for (const { id, answer } of asked) if (Number(id.slice(1)) >= 5) answer(second % 2 === 0 ? here(id) : { kind: 'failed' });
    }
    expect([isOver, asked.length]).toEqual([true, 100]);
    expect(ids.filter((id) => texts.get(id) === null && texts.hasFailed(id)).length).toBeLessThan(60);
    expect(ids.slice(0, 5).every((id) => texts.hasFailed(id))).toBe(true);
  });

  it('has not failed when it was given up, so it is asked for again at once', async () => {
    const { asked, texts } = server();
    const run = new AbortController();
    const loading = texts.fetch(['a', 'b', 'c', 'd', 'e', 'f', 'g'], run.signal);
    run.abort();
    await loading;
    asked[0].answer(here('late'));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(6);
    expect([asked[0].signal.aborted, texts.hasFailed('a'), texts.needs('a'), texts.get('a')]).toEqual([true, false, true, null]);
  });
});

/** Two kinds of things from one server, both refused. */
async function refused() {
  const asked: ReturnType<typeof server>['asked'] = [];
  const access = new Access();
  const make = (kind: string) => new Fetched<string>((id) => new Promise((answer, fail) => {
    asked.push({ id: `${kind} ${id}`, answer, fail: () => fail(new Error('down')), signal: never });
  }), access);
  const [trees, texts] = [make('tree'), make('text')];
  const first = texts.fetch(['a', 'b', 'c'], never);
  for (const { answer } of asked) answer({ kind: 'refused' });
  await first;
  asked.length = 0;
  return { asked, access, trees, texts };
}

describe('a server that has refused', () => {
  const ids = ['a', 'b', 'c'];

  it('is asked again once in half a minute, with one request for all', async () => {
    const { asked, trees, texts } = await refused();
    expect([texts.needs('a'), trees.needs('t'), texts.nextTry(ids), trees.nextTry(['t'])]).toEqual([false, false, Date.now() + WAIT_AFTER_FAILURE, Date.now() + WAIT_AFTER_FAILURE]);
    await jest.advanceTimersByTimeAsync(WAIT_AFTER_FAILURE);
    expect([texts.needs('a'), trees.needs('t')]).toEqual([true, true]);
    const trial = texts.fetch(ids, never);
    expect(asked.map(({ id }) => id)).toEqual(['text a']);
    asked[0].answer({ kind: 'refused' });
    await trial;
    expect(asked).toHaveLength(1);
    expect([texts.needs('a'), texts.hasFailed('c'), texts.nextTry(ids), trees.needs('t'), trees.hasFailed('t')]).toEqual([false, true, Date.now() + WAIT_AFTER_FAILURE, false, true]);
  });

  it('is taken to know who asks when it keeps back one thing alone', async () => {
    const { asked, trees, texts } = await refused();
    trees.tryAgain();
    const trial = trees.fetch(['t'], never);
    asked[0].answer({ kind: 'withheld' });
    await trial;
    expect([trees.needs('t'), trees.hasFailed('t'), trees.nextTry(['t']), texts.needs('a')]).toEqual([false, true, Date.now() + WAIT_AFTER_FAILURE, true]);
  });

  it('gives all that is wanted once the trial succeeds', async () => {
    const { asked, texts, trees } = await refused();
    texts.tryAgain();
    const loading = texts.fetch(ids, never);
    expect(asked).toHaveLength(1);
    asked[0].answer(here('A'));
    await jest.advanceTimersByTimeAsync(0);
    expect(asked.map(({ id }) => id)).toEqual(['text a', 'text b', 'text c']);
    for (const { answer } of asked) answer(here('new'));
    await loading;
    expect([texts.hasFailed('c'), texts.get('c'), trees.needs('t'), trees.hasFailed('t')]).toEqual([false, 'new', true, false]);
  });

  it('is asked again by itself when the trial brings no answer', async () => {
    const { asked, texts } = await refused();
    texts.tryAgain();
    const trial = texts.fetch(ids, never);
    asked[0].fail();
    await trial;
    expect([asked.length, texts.needs('a'), texts.nextTry(ids)]).toEqual([1, false, Date.now() + WAIT_AFTER_FAILURE]);
  });

  it('is asked by the next run when the trial was given up', async () => {
    const { asked, texts } = await refused();
    texts.tryAgain();
    const run = new AbortController();
    const trial = texts.fetch(ids, run.signal);
    run.abort();
    await trial;
    expect([asked.length, texts.needs('a')]).toEqual([1, true]);
  });
});

describe('the text of an editor that is left', () => {
  it('is no failed one any more', async () => {
    const { asked, texts } = server();
    const loading = texts.fetch(['a'], never);
    asked[0].fail();
    await loading;
    texts.put('a', 'typed');
    expect([texts.hasFailed('a'), texts.nextTry(['a'])]).toEqual([false, null]);
  });

  it('is there at once, and no older load replaces it', async () => {
    const { asked, texts } = server();
    const loading = texts.fetch(['a'], never);
    texts.put('a', 'typed');
    asked[0].answer(here('saved before'));
    await loading;
    expect([texts.get('a'), texts.needs('a')]).toEqual(['typed', false]);
    texts.changed('a');
    const again = texts.fetch(['a'], never);
    asked[1].answer(here('saved'));
    await again;
    expect(texts.get('a')).toBe('saved');
  });
});
