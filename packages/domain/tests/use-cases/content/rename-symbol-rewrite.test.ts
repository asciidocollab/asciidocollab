import { anchorNames, attributeNames, ownDefinitions, type NamesInFile } from '../../../src/use-cases/content/rename-symbol-rewrite';
import { ProjectIds } from '../../../src/use-cases/content/project-ids';
import { applyEdits } from '../../../src/use-cases/content/rewrite-file';
import { aboutNames } from './questions';
import type { FoundUse } from '@asciidocollab/asciidoc-core';

/** What a rename finds in a file without a project around it. */
async function namesIn(kind: 'anchor' | 'attribute', oldName: string, newName: string, content: string): Promise<NamesInFile> {
  const ids = new ProjectIds([{ fileId: 'f', path: 'f.adoc', content }], null, new Map(), aboutNames(oldName.toLowerCase(), newName.toLowerCase()));
  return kind === 'anchor' ? anchorNames(content, await ids.idsIn('f'), oldName, newName) : attributeNames(content, await ids.usesIn('f'), oldName, newName);
}

/** The text of such a file after the rename. */
const renamed = async (kind: 'anchor' | 'attribute', oldName: string, newName: string, content: string): Promise<string> => {
  const { edits } = await namesIn(kind, oldName, newName, content);
  return applyEdits(content, edits);
};

/**
 * Direct unit coverage for the pure rename-rewrite core. These cases also pin the
 * anchor↔section-id interaction: a code review flagged that renaming an anchor whose id collides
 * with a section heading might rewrite `<<id>>` references without updating the heading. That does
 * not happen because (a) an explicit-id heading (`[#id]` / `[[id]]`) is extracted as an ANCHOR
 * symbol too, so the definition pass rewrites it and the section's id follows; and (b) an
 * auto-generated section id always begins with `_`, which an anchor name (`[A-Za-z]…`) can never
 * match — so a non-underscore anchor rename cannot collide with an auto-id. These tests guard both.
 */
describe('the places of a rename', () => {
  test('renames an anchor definition and its reference', async () => {
    const content = '[[intro]]\nText\n\nSee <<intro>>.\n';
    const result = await renamed('anchor', 'intro', 'overview', content);
    expect(result).toBe('[[overview]]\nText\n\nSee <<overview>>.\n');
  });

  test('renames an attribute definition and its references (case-insensitive)', async () => {
    const content = ':Ver: 1\n\nVersion {ver} / {Ver}.\n';
    const result = await renamed('attribute', 'Ver', 'rel', content);
    expect(result).toBe(':rel: 1\n\nVersion {rel} / {rel}.\n');
  });

  test('renaming an anchor that backs a section id (explicit [#id]) updates both the id and the xref', async () => {
    const content = '[#intro]\n== Introduction\n\nSee <<intro>>.\n';
    const result = await renamed('anchor', 'intro', 'overview', content);
    expect(result).toBe('[#overview]\n== Introduction\n\nSee <<overview>>.\n');
    expect(result).not.toContain('<<intro>>');
  });

  test('a cross-file xref target keeps its file prefix when the fragment id is renamed', async () => {
    const content = 'See xref:book.adoc#intro[here] and <<intro>>.\n';
    const result = await renamed('anchor', 'intro', 'overview', content);
    expect(result).toContain('xref:book.adoc#overview[here]');
    expect(result).toContain('<<overview>>');
  });

  test('a macro that leads to a file is no link to an anchor of the same name', async () => {
    const content = '[[c.2]]\nText\n\nSee xref:c.2[a], <<c.2>> and xref:#c.2[b].\n';
    const result = await renamed('anchor', 'c.2', 'new', content);
    expect(result).toBe('[[new]]\nText\n\nSee xref:c.2[a], <<new>> and xref:#new[b].\n');
  });

  test('a name that reads like the macro it stands in is renamed, not the macro', async () => {
    const anchors = 'anchor:ref[] anchor:anchor[] See xref:ref[ref], xref:x[] and xref:anchor[].\n';
    const renameAnchor = async (content: string, from: string) =>
      await renamed('anchor', from, 'new', content);
    expect(await renameAnchor(anchors, 'ref')).toBe('anchor:new[] anchor:anchor[] See xref:new[ref], xref:x[] and xref:anchor[].\n');
    expect(await renameAnchor('[[:x]]\n<<:x>> xref::x[] anchor::x[]\n', ':x')).toBe('[[new]]\n<<new>> xref:new[] anchor:new[]\n');
    expect(await renameAnchor(anchors, 'x')).toBe('anchor:ref[] anchor:anchor[] See xref:ref[ref], xref:new[] and xref:anchor[].\n');
    expect(await renameAnchor(anchors, 'anchor')).toBe('anchor:ref[] anchor:new[] See xref:ref[ref], xref:x[] and xref:new[].\n');

    const attributes = '{set:set:1}{set}\n';
    const result = await renamed('attribute', 'set', 'new', attributes);
    expect(result).toBe('{set:new:1}{new}\n');
  });

  test('renaming onto an existing (explicit) section id is detected as a conflict', async () => {
    const content = '[#target]\n== Target\n\n[[src]]\ntext\n';
    expect(await namesIn('anchor', 'src', 'target', content)).toMatchObject({ oldDefinitions: 1, newDefinitions: 1, isIdOfTitle: false });
  });

  test('the id a title makes itself is taken as well, though no rename changes it', async () => {
    expect(await namesIn('anchor', 'src', '_target', '== Target\n\n[[src]]\ntext\n')).toMatchObject({ newDefinitions: 0, isIdOfTitle: true });
  });

  test.each([
    ['ifdef::a,Old[]\n{old}\nendif::a,OLD[]\n', 'ifdef::a,new[]\n{new}\nendif::a,new[]\n'],
    ['ifndef::old+a[x {old}]\n', 'ifndef::new+a[x {new}]\n'],
    ['ifeval::["{old}" == "1"]\nx\nendif::[]\n', 'ifeval::["{new}" == "1"]\nx\nendif::[]\n'],
    [':a: {old} \\\n  {old}\n:!old:\n', ':a: {new} \\\n  {new}\n:!new:\n'],
    ['{counter:old} {counter2:old:5} {set:old!}\n', '{counter:new} {counter2:new:5} {set:new!}\n'],
    ['ifdef::x[]\n{old}\n\nifdef::y[:old: 2]\nendif::[]\n', 'ifdef::x[]\n{new}\n\nifdef::y[:new: 2]\nendif::[]\n'],
    ['include::{old}.adoc[tag={old}]\n\nimage::{old}.png[{old}]\n', 'include::{new}.adoc[tag={new}]\n\nimage::{new}.png[{new}]\n'],
  ])('an attribute is renamed in %j', async (before, after) => {
    expect(await renamed('attribute', 'old', 'new', before)).toBe(after);
  });

  test('a name that is written like the new one is left as it is', async () => {
    expect(await namesIn('attribute', 'Ver', 'ver', ':Ver: 1\n\n{ver}\n')).toHaveProperty('edits', [{ from: 1, to: 4, insert: 'ver' }]);
  });
});

/** The lines with a definition of `a` that replaces its value. */
const linesOf = async (content: string): Promise<number[]> => {
  const uses = await new ProjectIds([{ fileId: 'f', path: 'f.adoc', content }], null, new Map(), aboutNames('a')).usesIn('f');
  return ownDefinitions(content, uses, (name) => name === 'a').map(({ line }) => line);
};

describe('the definitions of an attribute', () => {
  test.each([
    [':a: 1\n\n:b: 2\n', [1]],
    ['ifndef::a[:a: 1]\n:a: 2\n', [2]],
    ['ifndef::a[]\n:a: 1\nifdef::b[]\n:a: 2\nendif::[]\nendif::[]\n:a: 3\n', [7]],
    ['ifndef::b[]\n:a: 1\nendif::[]\nifdef::a[]\n:a: 2\nendif::[]\n', [2, 5]],
    ['ifndef::a+b[]\n:a: 1\nendif::[]\nifndef::a,b[]\n:a: 2\nendif::[]\n', [2]],
    ['ifndef::a[]\nifeval::["{b}" == "1"]\n:a: 1\n', []],
    ['endif::[]\n:a: 1\n', [2]],
  ])('in %j are those that do not only give it a default', async (content, lines) => {
    expect(await linesOf(content)).toEqual(lines);
  });

  test('are found in one pass over the regions, however many there are', () => {
    let looked = 0;
    const watched = (from: number) => new Proxy({ from, to: from + 1 }, { get: (place, key) => (looked++, Reflect.get(place, key)) });
    const COUNT = 300;
    const uses = Array.from({ length: COUNT }, (_, index): FoundUse => ({ kind: 'definition', name: 'a', file: 'f', line: 1, whole: { from: 0, to: 0 }, place: watched(1_000_000 + index), isShown: true, isInDocument: true }));
    expect(ownDefinitions('ifndef::a[:a: 1]\n'.repeat(COUNT), uses, (name) => name === 'a')).toHaveLength(COUNT);
    expect(looked).toBeLessThan(10 * COUNT);
  });
});
