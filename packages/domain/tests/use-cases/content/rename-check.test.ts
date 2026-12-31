import type { RenameSymbolInput } from '../../../src/use-cases/content/rename-symbol';
import { judgeRename } from '../../../src/use-cases/content/rename-check';
import { ProjectIds } from '../../../src/use-cases/content/project-ids';
import { aboutNames } from './questions';
import { projectWith } from './project-with-files';

type Files = Record<string, string>;
type Options = Readonly<Record<string, string>>;

/** What a rename of an attribute is answered with, and whether any text is another one now. */
async function answerTo(files: Files, oldName: string, newName: string, { options = null as Options | null, ...more }: Partial<RenameSymbolInput> & { options?: Options | null } = {}) {
  const project = await projectWith(files, { options });
  const result = await project.rename(oldName, newName, { symbolKind: 'attribute', ...more });
  const texts = await Promise.all(Object.keys(files).map((name) => project.text(name)));
  return {
    text: result.success ? result.value.question : result.error.message,
    kind: result.success ? (result.value.question === undefined ? 'renamed' : 'question') : 'refused',
    warnings: result.success ? result.value.warnings : [],
    isChanged: texts.some((text, index) => text !== Object.values(files)[index]),
    texts,
  };
}

const PLACE = 'book.adoc, line';
const BY_HAND = ' If an earlier try of this rename has stopped halfway, change the places that are left by hand.';
const emphasisIn = (name: string): string => `Asciidoctor can take the underscores in "${name}" for emphasis. The page or the PDF can change in a way that is not checked here.`;
const TOO_LARGE = 'The project is too large to check this rename.';

describe('the rename of an attribute', () => {
  it.each<[string, Files, string, string, Options | null, string, string]>([
    ['gives a value to a name that has none', { 'book.adoc': ':concept: yes\n\nStatus {draft}.\n' }, 'draft', 'concept', null, 'question', `"draft" has no value anywhere. As "concept" it gets one, and ${PLACE} 3, changes. Rename anyway?`],
    ['takes a value from the settings of the project', { 'book.adoc': 'Status\n{draft}.\n' }, 'draft', 'concept', { draft: 'yes' }, 'refused', `Cannot rename "draft": the project's settings set it, and ${PLACE} 1, would change. Rename it in the settings and in the documents by hand.`],
    ['takes one that every page has', { 'book.adoc': 'x\n\nifdef::backend-html5[]\nText\nendif::[]\n' }, 'backend-html5', 'web', null, 'refused', `Cannot rename "backend-html5": every page is made with this attribute, and ${PLACE} 4, would change.`],
    ['opens a region that asks for the new name', { 'book.adoc': ':web: 1\n\n{web}\n\nifdef::online[]\nText\nendif::[]\n' }, 'web', 'online', null, 'refused', `Cannot rename "web" to "online": "online" is used already, and ${PLACE} 6, would change.${BY_HAND}`],
    ['shows another value', { 'book.adoc': 'ifndef::online[:online: 2]\n\n{online}\n\n:web: 1\n\n{online} {web}\n' }, 'web', 'online', null, 'refused', `Cannot rename "web" to "online": "online" is used already, and ${PLACE} 7, would change.${BY_HAND}`],
    ['meets a setting of the project', { 'book.adoc': '{online}\n\n:web: 1\n\n{web}\n\n{online}\n' }, 'web', 'online', { online: '2' }, 'refused', `Cannot rename "web" to "online": "online" is used already, and ${PLACE} 7, would change.${BY_HAND}`],
    ['shows an image from another folder', { 'book.adoc': ':web: 1\n\nimage::a.png[]\n' }, 'web', 'imagesdir', null, 'refused', `Cannot rename "web" to "imagesdir": ${PLACE} 3, would change.`],
    ['has a meaning that no text shows', { 'book.adoc': ':web: 1\n\nText\n' }, 'web', 'toc', null, 'question', '"toc" has a meaning of its own in Asciidoctor or in the PDF. The page or the PDF can change in a way that is not checked here. Rename anyway?'],
    ['had such a meaning', { 'book.adoc': '= T\n:toc:\n\n== A\n' }, 'toc', 'web', null, 'question', '"toc" has a meaning of its own in Asciidoctor or in the PDF. The page or the PDF can change in a way that is not checked here. Rename anyway?'],
    ['makes another id of a title', { 'book.adoc': 'x\n\n== {web} notes\n\nifdef::web[y]\n' }, 'web', 'online', null, 'question', `The id of the title in ${PLACE} 3, changes from \`_web_notes\` to \`_online_notes\`. Links to it from outside this project will stop working. Rename anyway?`],
    ['makes another id of an anchor', { 'book.adoc': 'x\n\n[id={web}]\nText\n' }, 'web', 'online', null, 'question', `The id in ${PLACE} 3, changes from \`{web}\` to \`{online}\`. Links to it from outside this project will stop working. Rename anyway?`],
    ['breaks a link to such an id', { 'book.adoc': '== {web} notes\n\nifdef::web[y]\n\n<<_web_notes>>\n' }, 'web', 'online', null, 'refused', `Cannot rename "web" to "online": ${PLACE} 5, would change.`],
    ['stands in a line that is text of the page and an entry in another setting', { 'book.adoc': 'ifndef::x[]\ntext\nendif::[]\n:web: 1\n\n{web}\n' }, 'web', 'online', null, 'question', `${PLACE} 4, uses "web" in one setting of the conditions and shows it as plain text in another. That text changes too. Rename anyway?`],
    ['cannot be told from the new name any more', { 'book.adoc': ':web: 1\n\n{web}\n\nifdef::x[{online}]\n' }, 'web', 'online', null, 'question', `"online" is used already, in the reference in ${PLACE} 5. After this you cannot tell the two apart. Rename anyway?`],
    ['cannot be told from the new name in several places', { 'book.adoc': ':web: 1\n\n{web}\n\nifdef::x[]\nifdef::online[]\n{online}\nendif::[]\nendif::[]\n' }, 'web', 'online', null, 'question', `"online" is used already, in 2 places, for example in the condition in ${PLACE} 6. After this you cannot tell the two apart. Rename anyway?`],
    ['cannot be told from a setting', { 'book.adoc': ':web: 1\n\n{web}\n' }, 'web', 'online', { online: '2' }, 'question', '"online" is set in the project\'s settings already. After this you cannot tell the two apart. Rename anyway?'],
  ])('that %s is not made without a word', async (_what, files, oldName, newName, options, kind, text) => {
    expect(await answerTo(files, oldName, newName, { options })).toMatchObject({ kind, text, isChanged: false });
    const confirmed = await answerTo(files, oldName, newName, { options, confirmed: text });
    // What is refused stays refused.
    expect([confirmed.kind, confirmed.isChanged]).toEqual(kind === 'question' ? ['renamed', true] : ['refused', false]);
  });

  it.each<[string, Files]>([
    ['changes nothing but the name', { 'book.adoc': ':web: 1\n\n{web} and {gone}\n\nifdef::web[]\nText\nendif::web[]\n\n[source,{web}]\n----\n{web}\n----\n' }],
    ['stands in a file by itself', { 'book.adoc': 'x\n', 'other.adoc': ':web: 1\n\ninclude::part.adoc[]\n', 'part.adoc': '{web}\n' }],
    ['stands in a line of text that no page shows', { 'book.adoc': 'ifdef::x[]\ntext\nendif::[]\n:web: 1\n' }],
    ['is shown as it is written', { 'book.adoc': 'ifdef::x[:web: 1]\n\n{web}\n' }],
    ['makes the id of a title of which only the value is in it', { 'book.adoc': ':web: 1\n\n== {web} notes\n\n<<_1_notes>>\n' }],
  ])('that %s is made at once', async (_what, files) => {
    const answer = await answerTo(files, 'web', 'online');
    expect(answer).toMatchObject({ kind: 'renamed', isChanged: true, warnings: [] });
    expect(answer.texts.join('').replaceAll(/`?----\n\{web\}/g, '')).not.toContain('web');
  });

  it.each<[string, Files, string]>([
    ['a title below a condition is longer than its underline, which stands below that', { 'book.adoc': ':web: 1\n:draft:\n\nifdef::draft[]\nAbout {web}\nendif::[]\n-----------\n' }, `${PLACE} 5`],
    ['such a title is the end of an included file', { 'book.adoc': ':web: 1\n\ninclude::b.adoc[]\n-----------\n', 'b.adoc': 'About {web}' }, `${PLACE} 4`],
    ['its underline is the start of an included file', { 'book.adoc': ':web: 1\n\nAbout {web}\ninclude::b.adoc[]\n', 'b.adoc': '-----------\n\nText\n' }, `${PLACE} 3`],
    ['a comment stands between the two in a cell', { 'book.adoc': ':web: 1\n\n|===\na|About {web}\n// c\n-----------\n|===\n' }, `${PLACE} 4`],
    ['the text sets the old name with a blank in it', { 'book.adoc': ':web: Q\n\n{set:we b:1}\n\n{web}\n' }, `${PLACE} 5`],
    ['the text sets the old name with a blank in front', { 'book.adoc': ':web: Q\n\n{set: web:1}\n\n{web}\n' }, `${PLACE} 5`],
    ['the text sets the old name with a dot in it', { 'book.adoc': ':web: Q\n\n{set:w.eb:1}\n\n{web}\n' }, `${PLACE} 5`],
    ['a text file has the name, which a condition of one line includes', { 'book.adoc': ':web: 1\n\n{web}\n\nifndef::x[include::n.txt[]]\n', 'n.txt': '{web}\n' }, 'n.txt, line 1'],
    ['a text file has the name, which a cell includes', { 'book.adoc': ':web: 1\n\n{web}\n\n|===\na|include::n.txt[]\n|===\n', 'n.txt': '{web}\n' }, 'n.txt, line 1'],
  ])('is refused where %s', async (_what, files, place) => {
    expect(await answerTo(files, 'web', 'online-shop')).toMatchObject({ kind: 'refused', text: `Cannot rename "web" to "online-shop": ${place}, would change.`, isChanged: false });
  });

  it('names a text file that a condition of one line includes in another setting', async () => {
    const files = { 'book.adoc': ':web: 1\n\n{web}\n\nifdef::x[include::n.txt[]]\n', 'n.txt': '{web}\n' };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'renamed', warnings: ['n.txt uses {web} as well and was not changed.'] });
  });

  it('names a text file that two documents include, also where only the first one tells of the name', async () => {
    const files = { 'book.adoc': ':web: 1\n\n{web}\n\ninclude::n.txt[]\n', 'other.adoc': 'include::n.txt[]\n', 'n.txt': 'ifeval::["{backend}" == "x"]\n{web}\nendif::[]\n' };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'renamed', warnings: ['n.txt uses {web} as well and was not changed.'] });
  });

  it.each([['web', 'my__name', 'my__name'], ['web', 'x_', 'x_'], ['_x', 'web', '_x'], ['a__b', 'c__d', 'a__b'], ['_x_', 'web', '_x_']])('asks where underscores can be taken for emphasis: %s to %s', async (oldName, newName, marked) => {
    const files = { 'book.adoc': `:${oldName}: 1\n\nA {${oldName}} and {${oldName}} b.\n` };
    const text = `${emphasisIn(marked)} Rename anyway?`;
    expect(await answerTo(files, oldName, newName)).toMatchObject({ kind: 'question', text, isChanged: false });
    expect(await answerTo(files, oldName, newName, { confirmed: text })).toMatchObject({ kind: 'renamed', isChanged: true });
  });

  it.each<[string, string, Files]>([
    ['one next to a hyphen', 'a_-b', { 'book.adoc': ':web: 1\n\n_see {web}_\n' }],
    ['one behind a hyphen', 'a-_b', { 'book.adoc': ':web: 1\n\n_see {WEB}_\n' }],
    ['two that need no other text', 'a-_b_', { 'book.adoc': ':web: 1\n\nA {web}.\n' }],
    ['four of them', 'x__y__z', { 'book.adoc': ':web: 1\n\nA {web}.\n' }],
    ['one in a cell with a blank line', 'x_', { 'book.adoc': ':web: 1\n\n|===\n|_see\n\nA {web}\n|===\n' }],
    ['one in a listing with a blank line', 'x_', { 'book.adoc': ':web: 1\n\n[subs="quotes,attributes"]\n----\n_see\n\nA {web}\n----\n' }],
    ['one in a text that goes on in another file', 'x_', { 'book.adoc': ':web: 1\n\nA {web}\ninclude::part.adoc[]\n', 'part.adoc': '_see\n' }],
    ['one in the first lines of an included file', 'x_', { 'book.adoc': ':web: 1\n\n_see\ninclude::part.adoc[]\n', 'part.adoc': 'A {web}\n\nText\n' }],
    ['one in the last lines of an included file', 'x_', { 'book.adoc': ':web: 1\n\ninclude::part.adoc[]\n_see_\n', 'part.adoc': 'Text\n\nA {web}\n' }],
  ])('asks about underscores where the new name has %s', async (_what, newName, files) => {
    expect(await answerTo(files, 'web', newName)).toMatchObject({ kind: 'question', text: `${emphasisIn(newName)} Rename anyway?`, isChanged: false });
  });

  it.each<[string, string, string, Files]>([
    ['within a word', 'web', 'my_name', { 'book.adoc': ':web: 1\n\n_see {web}_\n' }],
    ['of a name that no text shows', 'web', 'x_', { 'book.adoc': ':web: 1\n\n_see_ a_b_\n' }],
    ['of a name that only a condition asks for', '_x', 'web', { 'book.adoc': 'ifdef::_x[]\n_see_\nendif::[]\n' }],
    ['of a name that stands alone in its text', 'web', 'x_', { 'book.adoc': ':web: 1\nifdef::web[]\nSee {web}.\nendif::web[]\n\n_A_ text\n\nAnd {web}.\n' }],
    ['of such a name in the middle of a file', '__x', 'web', { 'book.adoc': ':__x: 1\n\ninclude::part.adoc[]\n', 'part.adoc': '_Text_\n\nA {__x}\n\n_Text_\n' }],
  ])('is made at once with underscores %s', async (_what, oldName, newName, files) => {
    expect(await answerTo(files, oldName, newName)).toMatchObject({ kind: 'renamed', isChanged: true });
  });

  it.each<[string, Files, string, string, Options | null, string]>([
    ['underscores and the id of a title', { 'book.adoc': 'x\n\n== {web} and {web}\n\nifdef::web[y]\n' }, 'web', 'x_', null, `${emphasisIn('x_')} The id of the title in ${PLACE} 3, changes from \`_web_and_web\` to \`_x_and_x\`. Links to it from outside this project will stop working.`],
    ['underscores and a name that is used', { 'book.adoc': ':web: 1\n\n{web} and {web}\n\nifdef::x[{x_}]\n' }, 'web', 'x_', null, `${emphasisIn('x_')} "x_" is used already, in the reference in ${PLACE} 5. After this you cannot tell the two apart.`],
    ['a name with a meaning of its own that is set', { 'book.adoc': ':web: 1\n' }, 'web', 'toc-title', { 'toc-title': 'In here' }, '"toc-title" has a meaning of its own in Asciidoctor or in the PDF. The page or the PDF can change in a way that is not checked here. "toc-title" is set in the project\'s settings already. After this you cannot tell the two apart.'],
    ['a value for a name without one, and underscores', { 'book.adoc': ':x_: yes\n\nStatus {draft} {draft}.\n' }, 'draft', 'x_', null, `"draft" has no value anywhere. As "x_" it gets one, and ${PLACE} 3, changes. ${emphasisIn('x_')}`],
  ])('asks about all there is in one question: %s', async (_what, files, oldName, newName, options, text) => {
    expect(await answerTo(files, oldName, newName, { options })).toMatchObject({ kind: 'question', text: `${text} Rename anyway?`, isChanged: false });
    expect(await answerTo(files, oldName, newName, { options, confirmed: `${text} Rename anyway?` })).toMatchObject({ kind: 'renamed' });
  });

  it.each<[string, string]>([
    ['the mark at the top of a file', '\uFEFFifdef::web[]\nText\nendif::[]\n'],
    ['the start of a cell that is not shown', 'Text\n\nifdef::x[]\n|===\na|ifdef::web[x]\n|===\nendif::[]\n'],
  ])('reaches a condition behind %s', async (_what, text) => {
    expect(await answerTo({ 'book.adoc': text }, 'web', 'online')).toMatchObject({ texts: [text.replace('::web[', '::online[')] });
  });

  it('reads one page more than the search did, however often a line has the name', async () => {
    const pages = jest.spyOn(ProjectIds.prototype, 'pageOf');
    const looked = jest.spyOn(RegExp.prototype, 'test');
    const effortFor = async (count: number) => {
      pages.mockClear();
      looked.mockClear();
      const book = `:web: 1\n\n${'{web} '.repeat(count)}\n${'-'.repeat(5 * count)}x\n`;
      expect(await answerTo({ 'book.adoc': book }, 'web', 'online')).toMatchObject({ kind: 'renamed' });
      const characters = looked.mock.calls.reduce((sum, [text]) => sum + text.length, 0);
      return { pages: pages.mock.calls.length, characters };
    };
    const [few, many] = [await effortFor(100), await effortFor(1000)];
    jest.restoreAllMocks();
    expect([few.pages, many.pages]).toEqual([1, 1]);
    // Ten times the text is ten times the work, not a hundred times.
    expect(many.characters).toBeLessThan(12 * few.characters);
  });

  it('looks at the PDF as well where something asks for the format', async () => {
    const inPdf = 'ifdef::backend-pdf[]\n{online}\nendif::[]\n';
    const files = { 'book.adoc': `:web: 1\n\n{web}\n\n${inPdf}` };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'refused', text: `Cannot rename "web" to "online": "online" is used already, and ${PLACE} 6, would change.${BY_HAND}` });
  });

  it('names the file in which something would change', async () => {
    const files = { 'book.adoc': ':web: 1\n\ninclude::part.adoc[]\n', 'part.adoc': 'x\n\nifdef::online[]\nText\nendif::[]\n' };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'refused', text: `Cannot rename "web" to "online": "online" is used already, and part.adoc, line 4, would change.${BY_HAND}` });
  });

  it.each([
    ['an include that finds another file', ':web: a\n\ninclude::{online}.adoc[]\n', 3],
    ['an event more', ':web: a\n\n{web}\n\nifdef::online[:b: 1]\n', 5],
    ['a text that is not there any more', ':web: a\n\n{web}\n\nifndef::online[]\nText\nendif::[]\n', 6],
    ['another level', ':web: 1\n\nx\n\n:leveloffset: {online}\n\n== T\n', 5],
  ])('sees %s', async (_what, text, line) => {
    expect(await answerTo({ 'book.adoc': text, 'a.adoc': 'x\n' }, 'web', 'online')).toMatchObject({ kind: 'refused', text: `Cannot rename "web" to "online": "online" is used already, and ${PLACE} ${line}, would change.${BY_HAND}` });
  });

  it.each<[string, string]>([
    ['the only cell of a row', ':web: 1\n\n{web}\n\n[cols=2*]\n|===\n|a |b\n|{online}\n|===\n'],
    ['such a cell that is a document', ':web: 1\n\n{web}\n\n[cols=2*]\n|===\n|a |b\na|{online}\n|===\n'],
    ['such a cell where the PDF alone has a value', '{set:web:1}\n\n{web}\n\n[cols=2*]\n|===\n|a |b\n|{online}\n|===\n'],
  ])('asks where only a row that every render drops has another value: %s', async (_what, text) => {
    const line = text.split('\n').findIndex((written) => written.includes('{online}')) + 1;
    expect(await answerTo({ 'book.adoc': text }, 'web', 'online')).toMatchObject({ kind: 'question', isChanged: false, text: `"online" is used already, in the reference in ${PLACE} ${line}. After this you cannot tell the two apart. Rename anyway?` });
  });

  it.each<[string, string]>([
    ['a row that is shown', ':web: 1\n\n{web}\n\n[cols=2*]\n|===\n|a |b\n|{online} |c\n|===\n'],
    ['such a row where the PDF alone has a value', '{set:web:1}\n\n{web}\n\n[cols=2*]\n|===\n|a |b\n|{online} |c\n|===\n'],
    ['a part introduction that the page leaves out and the PDF shows', ':web: 1\n\n{web}\n\n[partintro]\nAbout {online}\n'],
    ['a line that the page drops for want of a value that the PDF has', ':attribute-missing: drop-line\n\n{set:web:1}\n\n{web}\n\n* {online}\n'],
  ])('is refused where a value changes in %s', async (_what, text) => {
    const line = text.split('\n').findIndex((written) => written.includes('{online}')) + 1;
    expect(await answerTo({ 'book.adoc': text }, 'web', 'online')).toMatchObject({ kind: 'refused', isChanged: false, text: `Cannot rename "web" to "online": "online" is used already, and ${PLACE} ${line}, would change.${BY_HAND}` });
  });

  it('is made at once where only a dropped row takes a value from the settings, which are left', async () => {
    const answer = await answerTo({ 'book.adoc': '[cols=2*]\n|===\n|a |b\n|{web}\n|===\n' }, 'web', 'online', { options: { web: 'yes' } });
    expect(answer).toMatchObject({ kind: 'renamed', texts: ['[cols=2*]\n|===\n|a |b\n|{online}\n|===\n'], warnings: ['The project\'s settings still set "web".'] });
  });

  it('sees that a file is not read any more', async () => {
    const files = { 'book.adoc': ':web: gone\n\ninclude::{online}.adoc[]\n', 'a.adoc': 'x\n' };
    expect(await answerTo(files, 'web', 'online', { options: { online: 'a' } })).toMatchObject({ kind: 'refused', text: expect.stringContaining('would change') });
  });

  it('that was begun in the editor is compared with the text before that', async () => {
    const retyped = { definitionAlreadyRenamed: true };
    expect(await answerTo({ 'book.adoc': ':online: 1\n\n{web}\n' }, 'web', 'online', retyped)).toMatchObject({ kind: 'renamed', texts: [':online: 1\n\n{online}\n'] });
    expect(await answerTo({ 'book.adoc': ':online: 1\n\n{web}\n\nifdef::online[]\nText\nendif::[]\n' }, 'web', 'online', retyped)).toMatchObject({ kind: 'refused', text: expect.stringContaining('line 6, would change') });
    expect(await answerTo({ 'book.adoc': ':toc: 1\n\nifdef::web[]\nendif::[]\n' }, 'web', 'toc', retyped)).toMatchObject({ kind: 'question' });
  });

  it.each(['repeat', 'undo'] as const)('is not compared where it continues another one: %s', async (continues) => {
    expect(await answerTo({ 'book.adoc': ':web: 1\n\n{web}\n\nifdef::online[]\nText\nendif::[]\n' }, 'web', 'online', { continues })).toMatchObject({ kind: 'renamed', isChanged: true });
  });

  it('says where the old name is left', async () => {
    const files = { 'book.adoc': ':web: 1\n\n{web}\n\n[subs=attributes]\n----\ninclude::a.txt[]\n----\n', 'a.txt': '{web}\n' };
    expect(await answerTo(files, 'web', 'online', { options: { web: '1' } })).toHaveProperty('warnings', ['The project\'s settings still set "web".', 'a.txt uses {web} as well and was not changed.']);
    expect(await answerTo(files, 'web', 'online', { options: { web: '1' }, continues: 'repeat' })).toHaveProperty('warnings', []);
    expect(await answerTo({ 'book.adoc': ':web: 1\n\n{web}\n' }, 'web', 'online', { options: { web: '1' } })).toMatchObject({ kind: 'renamed', warnings: ['The project\'s settings still set "web".'] });
  });

  it('is asked about again where the question is another one by now', async () => {
    const files = { 'book.adoc': ':web: 1\n\n{web}\n\nifdef::x[{online}]\n' };
    expect(await answerTo(files, 'web', 'online', { confirmed: `The question about ${PLACE} 4` })).toMatchObject({ kind: 'question', isChanged: false });
  });

  it('names the link that would stop working in a file that does not have the title', async () => {
    const files = { 'book.adoc': 'See <<_other>>, xref:part.adoc#_web_notes[the notes] and _web_notes.\n', 'part.adoc': '\n== {web} notes\n\nifdef::web[y]\n' };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'question', text: 'The id of the title in part.adoc, line 2, changes from `_web_notes` to `_online_notes`. The link to it in book.adoc, line 1, will stop working. Rename anyway?' });
    const unlinked = { ...files, 'book.adoc': 'The id _web_notes is no link.\n' };
    expect(await answerTo(unlinked, 'web', 'online')).toMatchObject({ kind: 'question', text: expect.stringContaining('Links to it from outside this project') });
  });

  it('changes a name in its case alone', async () => {
    const files = { 'book.adoc': ':web: 1\n\n{web}\n\nifdef::web[]\nText\nendif::[]\n' };
    expect(await answerTo(files, 'web', 'Web')).toMatchObject({ kind: 'renamed', texts: [':Web: 1\n\n{Web}\n\nifdef::Web[]\nText\nendif::[]\n'] });
    expect(await answerTo({ 'book.adoc': ':Web: 1\n\n{web}\n' }, 'web', 'Web', { definitionAlreadyRenamed: true })).toMatchObject({ kind: 'renamed', texts: [':Web: 1\n\n{Web}\n'] });
  });

  it.each(['{f}.txt', 'texts-{f}.txt', '{f}'])('sees a text file that is included by an attribute: %s', async (target) => {
    const files = { 'book.adoc': `:web: 1\n:f: n\n\ninclude::${target}[]\n`, 'n.txt': '{web}\n', 'texts-n.txt': '{web}\n', n: '{web}\n' };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'refused', text: expect.stringContaining('would change') });
  });

  it('reads no text file that an include cannot name', async () => {
    const project = await projectWith({ 'book.adoc': ':web: 1\n\ninclude::part-{web}.txt[]\n\ninclude::b.csv[]\n', 'part-2.txt': 'x', 'part.txt': 'x', 'part-1.csv': 'x', 'b.csv': 'x', 'part-1.zip': 'x' });
    const reading = jest.spyOn(project.store, 'read');
    await project.rename('web', 'online', { symbolKind: 'attribute' });
    const read = new Set(reading.mock.calls.map(([, path]) => path.value));
    expect([...read].toSorted()).toEqual(['/b.csv', '/book.adoc', '/part-2.txt']);
  });

  it('that was begun in the editor is compared in every document with the file, also in those that only include it', async () => {
    const files = { 'book.adoc': 'x\n', 'names.adoc': ':online: 1\n', 'other.adoc': 'include::names.adoc[]\n\nifdef::online[]\nText\nendif::[]\n' };
    expect(await answerTo(files, 'web', 'online', { definitionAlreadyRenamed: true })).toMatchObject({ kind: 'refused', text: expect.stringContaining('other.adoc, line 4, would change') });
  });

  it('is refused where the PDF alone is too large to compare', async () => {
    const files = { 'book.adoc': `:web: 1\n\nifdef::backend-pdf[]\n${'include::long.adoc[]\n'.repeat(7)}endif::[]\n`, 'long.adoc': `// ${'{'.repeat(200_000)}\n` };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'refused', text: TOO_LARGE, isChanged: false });
  });

  it('is refused where a file is too long to look through, as is that of an anchor', async () => {
    const files = { 'book.adoc': ':web: 1\n\n[[a]]{web}\n', 'long.adoc': '{'.repeat(1_250_001) };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'refused', text: TOO_LARGE, isChanged: false });
    expect(await answerTo(files, 'a', 'b', { symbolKind: 'anchor' })).toMatchObject({ kind: 'refused', text: TOO_LARGE, isChanged: false });
    // No line and no brace takes much.
    expect(await answerTo({ ...files, 'long.adoc': 'x'.repeat(1_250_001) }, 'web', 'online')).toMatchObject({ kind: 'renamed' });
  });

  it('is refused where the project is too large to look at all of it', async () => {
    const files = { 'book.adoc': `:web: 1\n\n${'include::long.adoc[]\n\n'.repeat(41)}`, 'other.adoc': 'include::long.adoc[]\n\n{web}\n', 'long.adoc': '//\n'.repeat(99_999) };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'refused', text: TOO_LARGE, isChanged: false });
  });

  it('is no matter of a file nobody includes, however long it is', async () => {
    const files = { 'book.adoc': ':web: 1\n:data: a.txt\n\n{web}\n\ninclude::{data}[]\n', 'a.txt': 'x\n', 'log.csv': '{'.repeat(1_250_001) };
    expect(await answerTo(files, 'web', 'online')).toMatchObject({ kind: 'renamed' });
    expect(await answerTo({ ...files, 'book.adoc': files['book.adoc'].replace('a.txt', 'log.csv') }, 'web', 'online')).toMatchObject({ kind: 'refused', text: TOO_LARGE });
  });

  it('asks about plain text also below a definition that was retyped', async () => {
    const files = { 'book.adoc': ':online: 1\n\n{web}\n\nifdef::x[]\n[subs=attributes]\nendif::[]\n----\n{web}\n----\n' };
    expect(await answerTo(files, 'web', 'online', { definitionAlreadyRenamed: true })).toMatchObject({ kind: 'question', text: expect.stringContaining(`${PLACE} 9, uses "web" in one setting`) });
  });

  it('is not taken for harmless where a part of a page was not looked at', async () => {
    /** Gives pages of which nobody was told the parts. */
    class Silent extends ProjectIds {
      pageOf(...[file, render]: Parameters<ProjectIds['pageOf']>): ReturnType<ProjectIds['pageOf']> {
        return super.pageOf(file, render, (part) => part);
      }
    }
    const project = new Silent([{ fileId: 'a', path: 'a.adoc', content: 'x\n' }], 'a', new Map(), aboutNames('web', 'online'));
    await expect(judgeRename({ oldName: 'web', newName: 'online', known: null, before: project, after: project, documents: ['a'], edited: [], taken: [], hasValue: false, asksForRender: false })).rejects.toThrow('was not noted');
  });

  it('is recorded only once it is made', async () => {
    const project = await projectWith({ 'book.adoc': ':web: 1\n' });
    await project.rename('web', 'toc', { symbolKind: 'attribute' });
    expect(await project.audit.findAll()).toHaveLength(0);
    const asked = await project.rename('web', 'toc', { symbolKind: 'attribute' });
    await project.rename('web', 'toc', { symbolKind: 'attribute', confirmed: asked.success ? asked.value.question : '' });
    expect(await project.audit.findAll()).toHaveLength(1);
  });
});
