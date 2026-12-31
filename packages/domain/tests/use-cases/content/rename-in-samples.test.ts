import { ProjectIds } from '../../../src/use-cases/content/project-ids';
import { anchorNames, attributeNames } from '../../../src/use-cases/content/rename-symbol-rewrite';
import { applyEdits } from '../../../src/use-cases/content/rewrite-file';
import { aboutNames } from './questions';

/** Renames `old` to `new` in a text. */
async function rename(kind: 'attribute' | 'anchor', content: string): Promise<string> {
  const ids = new ProjectIds([{ fileId: 'f', path: 'f.adoc', content }], null, new Map(), aboutNames('old', 'new'));
  const { edits } = kind === 'anchor' ? anchorNames(content, await ids.idsIn('f'), 'old', 'new') : attributeNames(content, await ids.usesIn('f'), 'old', 'new');
  return applyEdits(content, edits);
}

const HEAD = ':old: x\n\n{old}\n\n';
const NEW_HEAD = ':new: x\n\n{new}\n\n';

/** What a rename makes of a text below a definition and a use of the attribute. */
async function below(content: string): Promise<string> {
  const renamed = await rename('attribute', HEAD + content);
  expect(renamed.startsWith(NEW_HEAD)).toBe(true);
  return renamed.slice(NEW_HEAD.length);
}

const SAMPLE = '----\n${old} :old:\n----\n';
/** The same where its lines are read by their attributes, which an entry in them is no part of. */
const CHANGED_SAMPLE = '----\n${new} :old:\n----\n';

/** A sample with two links to an id. */
const sample = (name: string) => `----\n<<${name}>> xref:${name}[]\n----\n`;

describe('a rename in a code sample', () => {
  it.each([
    '',
    '[source,ruby]\n',
    '[subs=quotes]\n',
    '[subs="+quotes,-attributes"]\n',
    '.Title of {product}\n',
    '[subs=attributes]\nText.\n\n',
    `[subs=attributes]\n....\nx\n....\n\n`,
    '====\nx\n====\n\n',
    'Title\n=====\n\n====\nx\n====\n\n----\n====\n----\n\n',
    '[square]\n* item\n// note\n+\n',
    'Some longer text.\n',
    '. Install g++\n+\n[source]\n',
    '[[a]]\n[.lead]\n[#b,role=x]\nSome longer text.\n',
    'install::\n\n----\na\n----\n\n',
    '////\nifdef::x[]\n////\n\n',
    '[[a]]\n== Title\n[source]\n',
    '[[a]]\nTitle\n~~~~~\n',
    '[[a]]\nimage::x.png[]\n',
    'ifdef::x[]\n[NOTE]\n====\nText.\n====\nendif::[]\n\n',
    'ifdef::x[]\n[[a]]\nSome text.\n\nendif::[]\n',
    'term::\n\n',
    'term:: text\n\n\n',
    '```ruby\nx\n```\n\n',
    'Some text\n[source]\n',
    'ifdef::x[]\n----\ny\n----\nendif::[]\n\n',
    '----\n====\nifdef::x[]\ny\nendif::[]\n----\n\n',
    "[subs='+macros']\n.Title\n// note\n",
    '[subs="{code-subs}"]\n',
    '[source,{code-options}]\n',
    '[verse]\n',
    'ifdef::x[]\n----\nendif::[]\nifdef::x[]\ncode\n----\nendif::[]\n\n',
    ':note: Long \\\nvalue\nTitle\n-----\nText.\n\n',
    '[source]\nx\nTitle\n~~~~~\n----\ncode\n\n',
    ':y: Long \\\n----\n\n',
    'term::\n\n\n----\ncode\n\n{x}\n----\n\n',
    '[source]\nsome text\n----\ncode\n\n',
    '[quote]\nsome text\n====\n\n----\nx\n====\ny\n\n',
    '[source]\n+\n[NOTE]\n----\ncode\n\n',
    '|===\na|----\ncode\n----\n|===\n\n',
    '====\n----\ncode\n====\n\n',
    '|===\n|x a|y\n|===\n\n',
  ])('leaves a code sample alone below %j', async (above) => {
    expect(await below(`${above}${SAMPLE}Run g++\n`)).toBe(`${above}${SAMPLE}Run g++\n`);
  });

  it.each([
    '[subs=attributes]\n',
    '[source,xml,subs="attributes+"]\n',
    '[subs=normal]\n\n',
    '[subs=attributes]\n////\nnote\n////\n',
    ':code-subs: attributes\n\n[subs="{code-subs}"]\n',
    ':code-options: subs=attributes\n\n[source,{code-options}]\n',
    'ifdef::x[[subs=attributes]]\n',
    'Some text\n[subs=attributes]\n\n',
    '[subs=attributes]\n:y: Long \\\nvalue\n\n',
    '[subs=attributes]\nifdef::x[Text.]\n\n',
    'Some text\n:y: no entry \\\n[subs=attributes]\n',
    'ifdef::x[]\n[subs=attributes]\nendif::[]\n',
    '[subs=attributes]\nifdef::x[]\nText.\nendif::[]\n',
    '--\n|===\n--\n|x\n|===\n----\nx\n----\n\n',
    '|===\n|\n',
    'ifdef::x[]\n|===\nendif::[]\nifndef::x[]\n|===\nendif::[]\n|\n',
    '|===\n|x\nifndef::y[]\n|===\nendif::[]\n|===\n|y\n',
    'ifdef::x[]\n----\nendif::[]\n\n',
    'ifdef::x[----]\n\n',
  ])('renames in a code sample that some setting of the conditions reads by its attributes, below %j', async (above) => {
    expect(await below(above + SAMPLE)).toBe(above + CHANGED_SAMPLE);
  });

  it.each([
    ['a paragraph that reads no macros', '[source,subs=attributes]\ncurl +{old}+\n\n'],
    ['an attribute value with what looks like a comment', ':y: https: \\\n//{old}/lib\n\n'],
    ['a paragraph with a `pass:[]` around a `+`', 'See pass:[x\n+\n{old} y].\n\n'],
    ['a formula with a pass macro', 'stem:[f pass:a[{old}]]\n\n'],
    ['a wrapped list item with what looks like a comment', 'term:: text\n more\n// {old}\n\n'],
    ['a block in a list item with what looks like a title', '. x\n[source,subs=attributes]\n== Sec\n// {old}\n\n'],
    ['a block macro with attributes in a list', '* item\n[subs="+attributes"]\nimage::{old}.png[]\n{old} +++x+++\n\n'],
    ['a paragraph with a plus before a passthrough', 'Adds +5\nto {old}. See +++<b>raw</b>+++ {old}.\n\n'],
    ['a list below a line with a plus', 'C+\n{old}\n* a ++x++ {old}\n\n'],
    ['an attribute value around a condition', ':y: https: \\\nifdef::x[]\n//{old}/lib\nendif::[]\n{set:old:y}\n\n'],
    ['an attribute value below text that the render may skip', 'ifdef::x[]\nText\nendif::[]\n:y: a \\\n{set:old:y}\n\n'],
    ['an attribute value and a paragraph right below it', ':y: v \\\n// {old}\npass:a[{old}]\n\n'],
    ['a verse', '[verse]\nRoses\n// {old}\n\n'],
    ['a verse with what looks like a sample', '[verse]\n____\n....\n{old}\n....\n____\n\n'],
    ['an open block with the style of a sample', '[source,subs=attributes]\n--\n+{old}+\n// {old}\n--\n\n'],
  ])('renames all of %s, and no sample below it', async (_what, text) => {
    expect(await below(text + SAMPLE)).toBe(text.replaceAll('old', 'new') + SAMPLE);
  });

  it('leaves a literal alone beside a plus within a word or between two parts of a list item', async () => {
    const text = '* Press Ctrl+C.\n+\nWrite `+{old}+` or +++{old}+++.\n';
    expect(await below(text)).toBe(text);
  });

  it.each([
    ['See pass:[{old} and\n{old}].\n', 'See pass:[{old} and\n{old}].\n'],
    ['C++\n{old}\n* a ++x++ {old}\n', 'C++\n{old}\n* a ++x++ {new}\n'],
    ['|===\n|x a|y ! stem:[{old}] {old}\n|===\n', '|===\n|x a|y ! stem:[{old}] {new}\n|===\n'],
    ['[subs=attributes]\n----\n\\{old}\n----\n', '[subs=attributes]\n----\n\\{old}\n----\n'],
  ])('leaves what a passthrough or a backslash shows as it is written, in %j', async (before, after) => {
    expect(await below(before)).toBe(after);
  });

  it('renames an anchor in a sample where that has links', async () => {
    expect(await rename('anchor', `[[old]]\n<<old>>\n\n[subs=macros]\n${sample('old')}\n[subs="specialchars,macros"]\n${sample('old')}\n${sample('old')}`))
      .toBe(`[[new]]\n<<new>>\n\n[subs=macros]\n----\n<<old>> xref:new[]\n----\n\n[subs="specialchars,macros"]\n${sample('new')}\n${sample('old')}`);
  });

  it('renames in a sample that has no end yet as in one with an end', async () => {
    expect(await below('----\n{old}\n')).toBe('----\n{old}\n');
    expect(await below('[subs=attributes]\n----\n{old}')).toBe('[subs=attributes]\n----\n{new}');
  });

  it.each(['ifdef', 'ifndef'])('renames an %s in a code sample, which decides the line all the same', async (condition) => {
    const sample = `${condition}::old[:old: y]\nx ${condition}::old[:old: y]`;
    expect(await rename('attribute', `${condition}::old[:old: y]\n\n----\n${sample}\n----\n`))
      .toBe(`${condition}::new[:new: y]\n\n----\n${condition}::new[:old: y]\nx ${condition}::old[:old: y]\n----\n`);
  });

  it('renames in a comparison in a code sample, which decides the lines below it', async () => {
    expect(await below('----\nifeval::["{old}" == "x"]\n{old}\nendif::[]\n----\n')).toBe('----\nifeval::["{new}" == "x"]\n{old}\nendif::[]\n----\n');
  });

  it('renames every name in the path of an include, wherever that is read', async () => {
    const content = 'include::{old}/{old}.adoc[]\n\n|===\n|x a|include::{old}/{old}.adoc[]\n|===\n\n----\n{old} include::{old}/{old}.adoc[]\n----\n';
    expect(await below(content)).toBe(`${content.slice(0, content.indexOf('----')).replaceAll('old', 'new')}${content.slice(content.indexOf('----'))}`);
  });
});
