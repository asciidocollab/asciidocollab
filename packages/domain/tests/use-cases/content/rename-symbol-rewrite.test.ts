import {
  computeEdits,
  nameMatcher,
  hasConflictingDefinition,
} from '../../../src/use-cases/content/rename-symbol-rewrite';
import { ProjectIds, type NamesInFile } from '../../../src/use-cases/content/project-ids';
import { applyEdits } from '../../../src/use-cases/content/rewrite-file';

/** What a file without a project around it defines and refers to. */
const namesIn = (content: string): Promise<NamesInFile> => new ProjectIds([{ fileId: 'f', path: 'f.adoc', content }], null, new Map()).namesIn('f');

/**
 * Direct unit coverage for the pure rename-rewrite core. These cases also pin the
 * anchor↔section-id interaction: a code review flagged that renaming an anchor whose id collides
 * with a section heading might rewrite `<<id>>` references without updating the heading. That does
 * not happen because (a) an explicit-id heading (`[#id]` / `[[id]]`) is extracted as an ANCHOR
 * symbol too, so the definition pass rewrites it and the section's id follows; and (b) an
 * auto-generated section id always begins with `_`, which an anchor name (`[A-Za-z]…`) can never
 * match — so a non-underscore anchor rename cannot collide with an auto-id. These tests guard both.
 */
describe('computeEdits / applyEdits', () => {
  test('renames an anchor definition and its reference', async () => {
    const content = '[[intro]]\nText\n\nSee <<intro>>.\n';
    const names = await namesIn(content);
    const result = applyEdits(content, computeEdits('anchor', 'intro', 'overview', content, names, nameMatcher('anchor', 'intro')));
    expect(result).toBe('[[overview]]\nText\n\nSee <<overview>>.\n');
  });

  test('renames an attribute definition and its references (case-insensitive)', async () => {
    const content = ':Ver: 1\n\nVersion {ver} / {Ver}.\n';
    const names = await namesIn(content);
    const result = applyEdits(content, computeEdits('attribute', 'Ver', 'rel', content, names, nameMatcher('attribute', 'Ver')));
    expect(result).toBe(':rel: 1\n\nVersion {rel} / {rel}.\n');
  });

  test('renaming an anchor that backs a section id (explicit [#id]) updates both the id and the xref', async () => {
    const content = '[#intro]\n== Introduction\n\nSee <<intro>>.\n';
    const names = await namesIn(content);
    const result = applyEdits(content, computeEdits('anchor', 'intro', 'overview', content, names, nameMatcher('anchor', 'intro')));
    expect(result).toBe('[#overview]\n== Introduction\n\nSee <<overview>>.\n');
    expect(result).not.toContain('<<intro>>');
  });

  test('a cross-file xref target keeps its file prefix when the fragment id is renamed', async () => {
    const content = 'See xref:book.adoc#intro[here] and <<intro>>.\n';
    const names = await namesIn(content);
    const result = applyEdits(content, computeEdits('anchor', 'intro', 'overview', content, names, nameMatcher('anchor', 'intro')));
    expect(result).toContain('xref:book.adoc#overview[here]');
    expect(result).toContain('<<overview>>');
  });

  test('a macro that leads to a file is no link to an anchor of the same name', async () => {
    const content = '[[c.2]]\nText\n\nSee xref:c.2[a], <<c.2>> and xref:#c.2[b].\n';
    const result = applyEdits(content, computeEdits('anchor', 'c.2', 'new', content, await namesIn(content), nameMatcher('anchor', 'c.2')));
    expect(result).toBe('[[new]]\nText\n\nSee xref:c.2[a], <<new>> and xref:#new[b].\n');
  });

  test('a name that reads like the macro it stands in is renamed, not the macro', async () => {
    const anchors = 'anchor:ref[] anchor:anchor[] See xref:ref[ref], xref:x[] and xref:anchor[].\n';
    const renameAnchor = async (content: string, from: string) =>
      applyEdits(content, computeEdits('anchor', from, 'new', content, await namesIn(content), nameMatcher('anchor', from)));
    expect(await renameAnchor(anchors, 'ref')).toBe('anchor:new[] anchor:anchor[] See xref:new[ref], xref:x[] and xref:anchor[].\n');
    expect(await renameAnchor('[[:x]]\n<<:x>> xref::x[] anchor::x[]\n', ':x')).toBe('[[new]]\n<<new>> xref:new[] anchor:new[]\n');
    expect(await renameAnchor(anchors, 'x')).toBe('anchor:ref[] anchor:anchor[] See xref:ref[ref], xref:new[] and xref:anchor[].\n');
    expect(await renameAnchor(anchors, 'anchor')).toBe('anchor:ref[] anchor:new[] See xref:ref[ref], xref:x[] and xref:new[].\n');

    const attributes = '{set:set:1}{set}\n';
    const result = applyEdits(attributes, computeEdits('attribute', 'set', 'new', attributes, await namesIn(attributes), nameMatcher('attribute', 'set')));
    expect(result).toBe('{set:new:1}{new}\n');
  });

  test('renaming onto an existing (explicit) section id is detected as a conflict', async () => {
    const content = '[#target]\n== Target\n\n[[src]]\ntext\n';
    const names = await namesIn(content);
    expect(
      hasConflictingDefinition(names.symbols, 'anchor', nameMatcher('anchor', 'target'), nameMatcher('anchor', 'src')),
    ).toBe(true);
  });
});
