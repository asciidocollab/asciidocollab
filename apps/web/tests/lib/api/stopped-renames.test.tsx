import type { RenameSymbolInput, RenameSymbolResult } from '@/lib/api/projects';
import { continuingStoppedRenames } from '@/lib/api/stopped-renames';

const WEB: RenameSymbolInput = { symbolKind: 'attribute', oldName: 'web', newName: 'online' };
const BACK: RenameSymbolInput = { ...WEB, oldName: 'online', newName: 'web' };
const INTRO: RenameSymbolInput = { symbolKind: 'anchor', oldName: 'intro', newName: 'overview' };
const DONE: RenameSymbolResult = { rewrittenFiles: 2, updatedReferences: 3, warnings: [] };
const STOPPED = Object.assign(new Error('The rename stopped before it reached every file'), { code: 'RENAME_INTERRUPTED' });

const REFUSED = Object.assign(new Error('An attribute with that name already exists.'), { code: 'INVALID_SYMBOL_RENAME' });

/** The rename of a page that a user just loaded, and the requests it sends. */
function page(answers: readonly (RenameSymbolResult | Error)[], userId = 'ana') {
  const coming = [...answers];
  const sent = jest.fn(async (): Promise<RenameSymbolResult> => {
    const next = coming.shift() ?? DONE;
    if (next instanceof Error) throw next;
    return next;
  });
  return { sent, rename: continuingStoppedRenames(sent, userId) };
}

/** Leaves the given renames half done, as an earlier page did. */
async function stopEarlier(...inputs: RenameSymbolInput[]) {
  for (const input of inputs) await expect(page([STOPPED]).rename('p1', input)).rejects.toBe(STOPPED);
}

/** Sends a rename the server refuses, and answers with the question the user gets. */
async function questionAfterRefusal(rename: ReturnType<typeof page>['rename'], input: RenameSymbolInput): Promise<string> {
  const { question, ...nothing } = await rename('p1', input);
  expect(nothing).toEqual({ rewrittenFiles: 0, updatedReferences: 0, warnings: [] });
  return question ?? '';
}

beforeEach(() => sessionStorage.clear());

describe('a rename that stopped at a file', () => {
  test.each([
    ['repeated', WEB, 'some files use "online", others "web". If "online" is also the name of something else, you will not be able to tell the two apart. Change "web" to "online"'],
    ['taken back', BACK, 'some files use "web", others "online". If "web" is also the name of something else, you will not be able to tell the two apart. Change "online" to "web"'],
  ])('can be %s after the page was reloaded, once the user says so', async (_how, input, text) => {
    await stopEarlier(WEB);
    const { sent, rename } = page([REFUSED, DONE]);
    const question = await questionAfterRefusal(rename, input);
    expect(question).toBe(`An earlier rename stopped halfway: ${text} in the remaining files?`);
    await expect(rename('p1', { ...input, confirmed: question })).resolves.toBe(DONE);
    expect(sent.mock.calls).toEqual([['p1', input], ['p1', { ...input, continues: 'repeat' }]]);
  });

  test('is asked about with any other reason of the server, but not with its advice to finish by hand', async () => {
    const reason = 'Cannot rename "web" to "online": "online" is used already, and book.adoc, line 12, would change.';
    const byHand = ' If an earlier try of this rename has stopped halfway, change the places that are left by hand.';
    const refused = Object.assign(new Error(`${reason}${byHand}`), { code: 'INVALID_SYMBOL_RENAME' });
    await expect(page([refused]).rename('p1', WEB)).rejects.toThrow(byHand);
    await stopEarlier(WEB);
    const { sent, rename } = page([refused, DONE]);
    const question = await questionAfterRefusal(rename, WEB);
    expect(question).toMatch(`${reason} An earlier rename stopped halfway: `);
    await rename('p1', { ...WEB, confirmed: question });
    expect(sent).toHaveBeenLastCalledWith('p1', { ...WEB, continues: 'repeat' });
  });

  test('is asked about with the warning that the name exists already, where the author has renamed the definition and it is there twice', async () => {
    const retyped: RenameSymbolInput = { ...INTRO, definitionAlreadyRenamed: true };
    const exists = 'Cannot rename to "overview": an anchor with that name already exists';
    const refused = Object.assign(new Error(exists), { code: 'INVALID_SYMBOL_RENAME' });
    await stopEarlier(retyped);
    await expect(questionAfterRefusal(page([refused]).rename, retyped)).resolves.toMatch(`${exists}. An earlier rename stopped halfway: `);
  });

  test.each<[string, RenameSymbolInput, (RenameSymbolResult | Error)[]]>([
    ['it has reached every file', { ...WEB, continues: 'repeat' }, [DONE]],
    ['another try was made without going on with it, as one of the names is gone', WEB, [{ ...DONE, warnings: ['a.adoc: left as it is'] }]],
  ])('is forgotten once %s, so that the same names are not merged later', async (_what, input, answers) => {
    await stopEarlier(WEB, INTRO);
    await page(answers).rename('p1', input);
    const { rename } = page([REFUSED, REFUSED]);
    await expect(rename('p1', WEB)).rejects.toBe(REFUSED);
    await expect(questionAfterRefusal(rename, INTRO)).resolves.toContain('stopped');
  });

  test.each<[string, RenameSymbolInput, RenameSymbolResult | Error]>([
    ['left a place', { ...WEB, continues: 'repeat' }, { ...DONE, warnings: ['a.adoc: left as it is'] }],
    ['was answered with a question', WEB, { ...DONE, question: 'Rename anyway?' }],
    ['failed', WEB, new Error('no connection')],
    ['stopped as well', WEB, STOPPED],
  ])('is still remembered when another try %s', async (_what, input, answer) => {
    await stopEarlier(WEB);
    const { rename } = page([answer, REFUSED]);
    await rename('p1', input).catch(() => null);
    await expect(questionAfterRefusal(rename, WEB)).resolves.toContain('stopped');
  });

  test.each<[string, string, RenameSymbolInput, string]>([
    ['another project', 'p2', WEB, 'ana'],
    ['another name', 'p1', { ...WEB, newName: 'site' }, 'ana'],
    ['another kind of symbol', 'p1', { ...WEB, symbolKind: 'anchor' }, 'ana'],
    ['the next person in the same tab', 'p1', WEB, 'ben'],
  ])('says nothing about %s', async (_what, projectId, input, userId) => {
    await stopEarlier(WEB);
    await expect(page([REFUSED], userId).rename(projectId, input)).rejects.toBe(REFUSED);
  });

  test('leaves the confirmation of a question of the server as it is', async () => {
    await stopEarlier(WEB);
    const { sent, rename } = page([]);
    await rename('p1', { ...WEB, confirmed: 'Rename anyway?' });
    expect(sent).toHaveBeenCalledWith('p1', { ...WEB, confirmed: 'Rename anyway?' });
  });
});

test('a rename that was refused is not taken for one that stopped', async () => {
  const { rename } = page([REFUSED, REFUSED]);
  for (let attempt = 0; attempt < 2; attempt += 1) await expect(rename('p1', WEB)).rejects.toBe(REFUSED);
});

test.each(['{', '"web"', '[null, 4, {"symbolKind":"attribute","oldName":"web"}]'])('renames also when the record reads %s', async (raw) => {
  await stopEarlier(WEB);
  const [key] = Object.keys(sessionStorage);
  sessionStorage.setItem(key, raw);
  await expect(page([REFUSED]).rename('p1', WEB)).rejects.toBe(REFUSED);
  await expect(page([DONE]).rename('p1', WEB)).resolves.toBe(DONE);
});

test('the reason why a rename stopped is told also when the browser stores nothing', async () => {
  const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  await stopEarlier(WEB);
  setItem.mockRestore();
  await expect(page([REFUSED]).rename('p1', WEB)).rejects.toBe(REFUSED);
});
