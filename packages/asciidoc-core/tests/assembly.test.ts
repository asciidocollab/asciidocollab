import {
  MAX_INCLUDED_CHARACTERS,
  assembleIncludes,
  type AssembleIncludesDependencies,
  type AssembleIncludesOptions,
  type SandboxPathResolver,
} from '../src';
import { MAX_LENGTH_OF_VALUES } from '../src/attribute-substitution';
import { TAG_MARKER_RE } from '../src/reader/include-selection';
import { FileLines } from '../src/reader/source-line';
import { MAX_SEARCHED_CHARACTERS } from '../src/reader/spent';

// A minimal in-memory sandbox resolver mirroring the boundary contract the primitive depends on:
// reject remote/absolute/traversal targets, otherwise fold to a project-relative path.
const resolver: SandboxPathResolver = (fromPath, target) => {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) return { ok: false, reason: 'remote' };
  if (target.startsWith('/')) return { ok: false, reason: 'absolute' };
  const segments = fromPath.split('/').slice(0, -1);
  for (const segment of target.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (segments.length === 0) return { ok: false, reason: 'traversal' };
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  if (segments.length === 0) return { ok: false, reason: 'traversal' };
  return { ok: true, path: segments.join('/') };
};

function deps(files: Record<string, string>): AssembleIncludesDependencies {
  return {
    readFile: (path) => (path in files ? files[path] : null),
    resolveSandboxedPath: resolver,
    buildPlaceholder: (target) => `[placeholder ${target}]`,
  };
}

describe('assembleIncludes shared primitive', () => {
  it('inlines an in-sandbox include', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'Intro\ninclude::child.adoc[]\nOutro',
      'child.adoc': 'Child body',
    }));
    expect(result.content).toBe('Intro\nChild body\nOutro');
    expect(result.unresolved).toEqual([]);
  });

  it('reports a missing root document', () => {
    const result = assembleIncludes('nope.adoc', deps({}));
    expect(result.content).toBe('');
    expect(result.unresolved).toEqual([{ from: '', target: 'nope.adoc', reason: 'not-found' }]);
  });

  it('marks a missing include target without reading it', () => {
    const result = assembleIncludes('main.adoc', deps({ 'main.adoc': 'include::gone.adoc[]' }));
    expect(result.content).toContain('Unresolved directive in main.adoc - include::gone.adoc[]');
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'gone.adoc', reason: 'not-found' }]);
  });

  it.each([
    ['in the title of the document', '= Doc {set:compat-mode:}', 'Child body'],
    ['in the title of a section, as Asciidoctor does', '= Doc\n\n== One {set:compat-mode:}', 'include::child.adoc[]'],
  ])('decides an include by an assignment of compat-mode %s', (_where, above, last) => {
    const { content } = assembleIncludes('main.adoc', deps({
      'main.adoc': `${above}\n\nifdef::compat-mode[]\ninclude::child.adoc[]\nendif::[]`,
      'child.adoc': 'Child body',
    }));
    expect(content.split('\n').at(-2)).toBe(last);
  });

  it('rejects a remote target via the injected sandbox boundary', () => {
    const result = assembleIncludes('main.adoc', deps({ 'main.adoc': 'include::https://evil/x.adoc[]' }));
    expect(result.unresolved[0].reason).toBe('remote');
    expect(result.content).toContain('Unresolved directive');
  });

  it('includes no file for a target Asciidoctor reads as a URL, and the file itself from the current folder', () => {
    const files = { 'main.adoc': 'include::ch:one.adoc[]\ninclude::./ch:one.adoc[]', 'ch:one.adoc': 'Chapter one' };
    const result = assembleIncludes('main.adoc', deps(files));
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'ch:one.adoc', reason: 'remote' }]);
    expect(result.content).toBe('Unresolved directive in main.adoc - include::ch:one.adoc[]\nChapter one');
  });

  it('guards a cycle', () => {
    const result = assembleIncludes('a.adoc', deps({
      'a.adoc': 'include::b.adoc[]',
      'b.adoc': 'include::a.adoc[]',
    }));
    expect(result.unresolved.some((u) => u.reason === 'cycle')).toBe(true);
  });

  it('guards excessive depth', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': 'body',
    }), { maxDepth: 0 });
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'child.adoc', reason: 'depth' }]);
  });

  it('caps total expansions (fan-out budget)', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': 'body',
    }), { maxExpansions: 0 });
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'child.adoc', reason: 'limit' }]);
  });

  it('applies a tags= filter', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[tags=a]',
      'child.adoc': '// tag::a[]\nAlpha\n// end::a[]\nBeta',
    }));
    expect(result.content).toBe('Alpha');
  });

  it('applies a lines= filter', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[lines=2]',
      'child.adoc': 'L1\nL2\nL3',
    }));
    expect(result.content).toBe('L2');
  });

  it('emits scoped leveloffset around an include option', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[leveloffset=+1]\nAfter',
      'child.adoc': '== Child',
    }));
    expect(result.content).toBe(':leveloffset: +1\n\n== Child\n\n:leveloffset!:\nAfter');
  });

  it('gates an include inside an inactive conditional region (target never read)', () => {
    const files = {
      'main.adoc': 'ifdef::flag[]\ninclude::child.adoc[]\nendif::[]',
      'child.adoc': 'Secret',
    };
    const off = assembleIncludes('main.adoc', deps(files));
    expect(off.content).not.toContain('Secret');
    expect(off.content).toContain('ifdef::flag[]');

    const on = assembleIncludes('main.adoc', deps(files), { seedAttributes: new Map([['flag', '']]) });
    expect(on.content).toContain('Secret');
  });

  it('substitutes {attr} in the target using seeded + document attributes', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::{partsdir}/c.adoc[]',
      'parts/c.adoc': 'Part body',
    }), { seedAttributes: new Map([['partsdir', 'parts']]) });
    expect(result.content).toBe('Part body');
  });

  it('takes no include target from an entry inside a region the render skips', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':partsdir: web\nifdef::backend-pdf[]\n:partsdir: print\nendif::[]\ninclude::{partsdir}/c.adoc[]',
      'web/c.adoc': 'Web part',
      'print/c.adoc': 'Print part',
    }), { seedAttributes: new Map([['backend-html5', '']]) });
    expect(result.content).toContain('Web part');
    expect(result.content).not.toContain('Print part');
  });

  it('hide mode carries no entry out of a region the render skips', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': ':kept: yes\nifdef::backend-pdf[]\n:skipped: yes\nText {set:inline:yes}\nendif::[]\nHello',
    }), { showIncludes: false, seedAttributes: new Map([['backend-html5', '']]) });
    expect(result.content).toContain(':kept: yes');
    expect(result.content).not.toContain('skipped');
    expect(result.content).not.toContain('inline');
  });

  it('expands no include past its share of included characters', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::big.adoc[]\ninclude::big.adoc[]\ninclude::big.adoc[]',
      'big.adoc': 'x'.repeat(100),
    }), { maxIncludedCharacters: 250 });
    expect(result.content.split('x'.repeat(100))).toHaveLength(3);
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'big.adoc', reason: 'limit' }]);
  });

  it('bounds the included characters by default', () => {
    expect(MAX_INCLUDED_CHARACTERS).toBeGreaterThan(0);
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::big.adoc[]\n'.repeat(3),
      'big.adoc': 'x'.repeat(Math.ceil(MAX_INCLUDED_CHARACTERS / 2)),
    }));
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'big.adoc', reason: 'limit' }]);
  });

  const SELECTIONS = ['tag=a', 'lines=3', 'tags=a;!b', 'lines=3..3'];
  it.each(SELECTIONS)('reads a file once and goes through its lines once however often %s of it is included', (selection) => {
    const readFile = jest.fn((path: string): string | null => ({
      'main.adoc': `include::code.txt[${selection}]\n`.repeat(50),
      'code.txt': '// tag::b[]\n// end::b[]\nword\n// tag::a[]\nword\n// end::a[]\n',
    })[path] ?? null);
    const splitting = jest.spyOn(FileLines.prototype, 'once');
    const looking = jest.spyOn(TAG_MARKER_RE, 'exec');
    const { content } = assembleIncludes('main.adoc', { ...deps({}), readFile });
    const [looked, asked] = [looking.mock.calls.length, splitting.mock.contexts];
    jest.restoreAllMocks();
    expect(content.match(/word/g)).toHaveLength(50);
    expect(readFile.mock.calls).toEqual([['main.adoc'], ['code.txt']]);
    expect(new Set(asked).size).toBe(1);
    expect(looked).toBe(selection.startsWith('tag') ? 4 : 0);
  });

  it('takes parts of large files up to a limit, and whole files behind it', () => {
    const files = { 'code.txt': `word\n${'x'.repeat(MAX_SEARCHED_CHARACTERS / 4)}`, 'part.adoc': 'Text.' };
    const { content, unresolved } = assembleText(`${'include::code.txt[lines=1]\n'.repeat(5)}include::part.adoc[lines=1]\ninclude::part.adoc[]`, files);
    expect(content.split('\n')).toEqual([
      'word', 'word', 'word',
      'Unresolved directive in main.adoc - include::code.txt[]', 'Unresolved directive in main.adoc - include::code.txt[]',
      'Unresolved directive in main.adoc - include::part.adoc[]', 'Text.',
    ]);
    expect(unresolved.map(({ target, reason }) => [target, reason])).toEqual([['code.txt', 'limit'], ['code.txt', 'limit'], ['part.adoc', 'limit']]);
  });

  it('hide mode leaves references to the render once values have made the text much longer', () => {
    const value = 'x'.repeat(MAX_LENGTH_OF_VALUES / 2);
    const { content } = assembleIncludes('main.adoc', deps({ 'main.adoc': `:a: ${value}\n\n{a}\n{a}\n{a}\n{a}` }), { showIncludes: false });
    expect(content.split('\n').slice(2).map((line) => (line === value ? 'the value' : line))).toEqual(['the value', 'the value', 'the value', '{a}']);
  });

  it('hide mode writes an entry for what a hidden text sets, and none for a default of what is set already', () => {
    const child = ':a: one\n\nText {set:a:@}{set:b:two}\nText {set:b:three@}\nText {set:b:three}';
    const { content } = assembleIncludes('main.adoc', deps({ 'main.adoc': 'include::child.adoc[]\n\n{b}', 'child.adoc': child }), { showIncludes: false });
    expect(content.split('\n').filter((line) => line.startsWith(':'))).toEqual([':a: one', ':b: two', ':b: three']);
    expect(content.split('\n').at(-1)).toBe('three');
  });

  it('hide mode leaves what the render starts with to the render, until the text gives it another value', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '{dash} {own}\n\n:own: a{dash}\n\n{own}\n\n:dash: new\n\n{dash}',
    }), { showIncludes: false, seedAttributes: new Map([['dash', '&amp;#8211;']]) });
    expect(result.content).toBe('{dash} {own}\n\n:own: a{dash}\n\n{own}\n\n:dash: new\n\nnew');
  });

  it('hide mode leaves the characters with a name to the render, so that an empty one starts no other block', () => {
    const text = '  {empty}:: a {plus} b `{plus}`';
    expect(assembleIncludes('main.adoc', deps({ 'main.adoc': text }), { showIncludes: false }).content).toBe(text);
    expect(assembleIncludes('main.adoc', deps({ 'main.adoc': `:plus: and\n\n${text}` }), { showIncludes: false }).content).toBe(':plus: and\n\n  {empty}:: a and b `and`');
  });

  it('hide mode suppresses the body but preserves attribute state via a placeholder', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': ':foo: bar\nHello',
    }), { showIncludes: false });
    expect(result.content).toContain('[placeholder child.adoc]');
    expect(result.content).toContain(':foo: bar');
    expect(result.content).not.toContain('Hello');
  });

  it('produces a source map parallel to the assembled content', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'Intro\ninclude::child.adoc[]',
      'child.adoc': 'Child',
    }), { withSourceMap: true });
    expect(result.sourceMap).toBeDefined();
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
    expect(result.sourceMap!.lineToSource[0]).toEqual({ path: 'main.adoc', sourceLine: 1 });
  });

  it.each(['lines=3..4', 'tag=part'])('maps a part an include with %s takes to its lines in the file', (selector) => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': `include::child.adoc[${selector}]`,
      'child.adoc': 'One\n// tag::part[]\nThree\nFour\n// end::part[]',
    }), { withSourceMap: true });
    const lines = result.content.split('\n');
    expect(result.sourceMap!.lineToSource[lines.indexOf('Three')]).toEqual({ path: 'child.adoc', sourceLine: 3 });
    expect(result.sourceMap!.lineToSource[lines.indexOf('Four')]).toEqual({ path: 'child.adoc', sourceLine: 4 });
  });
});

// The child used by the tag-wildcard suite: two tagged regions separated and surrounded by untagged
// lines, so `*` (tagged-only), `**` (everything) and `!*` (untagged-only) are distinguishable.
const TAGGED_CHILD = [
  'before',
  '// tag::a[]',
  'Alpha',
  '// end::a[]',
  'between',
  '// tag::b[]',
  'Beta',
  '// end::b[]',
  'after',
].join('\n');

// Assemble TAGGED_CHILD, or another child, through a single `tags=<selector>` include and return the inlined content.
const runTagFilter = (selector: string, child = TAGGED_CHILD): string =>
  assembleIncludes('main.adoc', deps({
    'main.adoc': `include::child.adoc[tags=${selector}]`,
    'child.adoc': child,
  })).content;

describe('assembleIncludes tag-filter wildcards', () => {
  it('`**` selects every line, tagged and untagged (markers excluded)', () => {
    expect(runTagFilter('**')).toBe('before\nAlpha\nbetween\nBeta\nafter');
  });

  it('`*` selects only tagged regions', () => {
    expect(runTagFilter('*')).toBe('Alpha\nBeta');
  });

  it('`!*` selects only untagged content', () => {
    expect(runTagFilter('!*')).toBe('before\nbetween\nafter');
  });

  it('`!**` deselects everything', () => {
    expect(runTagFilter('!**')).toBe('');
  });

  it('a named region overrides the base selection', () => {
    expect(runTagFilter('a')).toBe('Alpha');
  });

  it('`!*` behind a named tag selects that tag alone, as only a leading `*` or `!*` says anything about untagged lines', () => {
    expect(runTagFilter('a;!*')).toBe(runTagFilter('a'));
    expect(runTagFilter('!a;*')).toBe(runTagFilter('*;!a'));
  });

  it('ends tags that overlap one by one', () => {
    const child = ['before', '// tag::a[]', 'in a', '// tag::b[]', 'in both', '// end::a[]', 'in b', '// end::b[]', 'after'].join('\n');
    expect(runTagFilter('a;b', child)).toBe('in a\nin both\nin b');
    expect(runTagFilter('a', child)).toBe('in a\nin both');
  });

  it('`!**` with an explicit exclusion still wildcard-selects other tagged regions', () => {
    // base deselected (`!**`), the named region stays excluded, but a remaining exclusion implies a
    // `*` wildcard so any OTHER tagged region is selected.
    const result = runTagFilter('!**;!a');
    expect(result).toContain('Beta');
    expect(result).not.toContain('Alpha');
  });

  it('a nested unlisted tag inside a deselected region stays deselected', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[tags=!*]',
      // With `!*` the base is untagged-only; the outer region is deselected, so the inner unlisted
      // region must remain deselected (it must not "re-select" via the wildcard).
      'child.adoc': 'top\n// tag::outer[]\nO1\n// tag::inner[]\nI1\n// end::inner[]\nO2\n// end::outer[]\nbottom',
    })).content;
    expect(result).toBe('top\nbottom');
  });
});

describe('assembleIncludes hide mode (showIncludes:false)', () => {
  const hide = { showIncludes: false, withSourceMap: true } as const;

  it('keeps an include in the document header out of the placeholders but keeps its attribute entries', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\nAna Rita\n:toc:\ninclude::attrs.adoc[]\n\nIntro {product}.\n\ninclude::ch1.adoc[]',
      'attrs.adoc': ':product: Tidewater\n',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).not.toContain('[placeholder attrs.adoc]');
    expect(result.content).toContain(':product: Tidewater');
    expect(result.content).toContain('Intro Tidewater.');
    expect(result.content).toContain('[placeholder ch1.adoc]');
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('treats a leading run of attribute entries as a header', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':toc:\ninclude::attrs.adoc[]\n\ninclude::ch1.adoc[]',
      'attrs.adoc': ':product: Tidewater',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).not.toContain('[placeholder attrs.adoc]');
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('drops the placeholder for a missing include in the header but keeps the one after it', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\ninclude::gone.adoc[]\n\ninclude::gone.adoc[]',
    }), hide);
    expect(result.content.match(/\[placeholder gone\.adoc\]/g)).toHaveLength(1);
    expect(result.unresolved).toHaveLength(2);
  });

  it('keeps an include out of the placeholders when entries, a blank line and an anchor precede the title', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':icons: font\n\n[[top]]\n= Guide\ninclude::secret.adoc[]\n\ninclude::ch1.adoc[]',
      'secret.adoc': ':product: Tidewater',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).not.toContain('[placeholder secret.adoc]');
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('keeps an include above a title that a blank line separates from it out of the placeholders', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':icons: font\n\ninclude::attrs.adoc[]\n\n= Guide\n\ninclude::ch1.adoc[]',
      'attrs.adoc': ':product: Tidewater',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).not.toContain('[placeholder attrs.adoc]');
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('places a placeholder for an include after the line that follows the author and revision lines', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\nAna Rita\nv1.0\nIntro paragraph.\ninclude::hidden.adoc[]',
      'hidden.adoc': 'Hidden.',
    }), hide);
    expect(result.content).toContain('[placeholder hidden.adoc]');
  });

  it('places a placeholder for an include after a body line that ends an untitled entry run', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':toc:\nSome prose.\ninclude::ch1.adoc[]',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('places a placeholder for an include after an untitled entry run and a blank line', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':toc:\n\ninclude::ch1.adoc[]',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('skips a comment block above the title, as Asciidoctor does', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '////\nCopyright 2026\n////\n= Guide\nAna Rita\ninclude::attrs.adoc[]\n\ninclude::ch1.adoc[]',
      'attrs.adoc': ':product: Tidewater',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).not.toContain('[placeholder attrs.adoc]');
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('skips a comment block inside the header without counting its lines as the byline', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\n////\nnote one\nnote two\n////\nAna Rita\ninclude::attrs.adoc[]\n\ninclude::ch1.adoc[]',
      'attrs.adoc': ':product: Tidewater',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).not.toContain('[placeholder attrs.adoc]');
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('reads a triple-slash line under the title as the author line, not a comment', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\n///x\nv1.0\nBody.\ninclude::ch1.adoc[]',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('adds no blank line for a hidden include that defines no attributes, so the header goes on', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\nAna Rita\ninclude::legal.adoc[]\n:toc:\n\nBody.',
      'legal.adoc': '// licence\nSome prose.',
    }), hide);
    expect(result.content).toBe('= Guide\nAna Rita\n:toc:\n\nBody.');
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('ignores the lines of an inactive conditional region when it follows the header', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\nifdef::backend-pdf[]\nPDF Author\n\nendif::[]\nAna Rita\ninclude::attrs.adoc[]\n\ninclude::ch1.adoc[]',
      'attrs.adoc': ':product: Tidewater',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).not.toContain('[placeholder attrs.adoc]');
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('emits nothing but attribute entries for an include nested under a header include', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\ninclude::attrs.adoc[]\n:toc:\n\nBody.',
      'attrs.adoc': ':a: 1\ninclude::missing.adoc[]\ninclude::more.adoc[]',
      'more.adoc': ':b: 2\nSome prose.',
    }), hide);
    expect(result.content).toBe('= Guide\n:a: 1\n:b: 2\n:toc:\n\nBody.');
  });

  it('continues an untitled entry run past a wrapped attribute entry', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':description: a long \\\n  value\ninclude::attrs.adoc[]\n:toc:\n\nBody',
      'attrs.adoc': ':product: Tidewater',
    }), hide);
    expect(result.content).toBe(':description: a long \\\n  value\n:product: Tidewater\n:toc:\n\nBody');
  });

  it('continues the header past a wrapped attribute entry', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\nAna Rita\nv1.0\n:description: a long \\\n  value\ninclude::attrs.adoc[]\n:toc:\n\ninclude::ch1.adoc[]',
      'attrs.adoc': ':product: Tidewater',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).not.toContain('[placeholder attrs.adoc]');
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  // An untitled document's header is its leading run of attribute entries, blank lines included. A
  // placeholder block in it would end the header, so the header-only entries after it would not apply.
  it('holds a placeholder above the title back until the header material below it has passed', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':toc:\n\ninclude::notes.adoc[]\n\n:doctype: book\n\nText',
      'notes.adoc': 'Some prose.',
    }), hide);
    expect(result.content).toBe(':toc:\n\n\n:doctype: book\n\n[placeholder notes.adoc]\nText');
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('holds placeholders back past a later hidden include that defines header attributes', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::missing.adoc[]\ninclude::attrs.adoc[]\n\nBody',
      'attrs.adoc': ':toc:',
    }), hide);
    expect(result.content).toBe(':toc:\n\n[placeholder missing.adoc]\n[placeholder attrs.adoc]\nBody');
  });

  it('reads an active single-line conditional as the text it holds, which ends an untitled entry run', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':flag:\nifdef::flag[Intro.]\ninclude::missing.adoc[]\n\nBody',
    }), hide);
    expect(result.content).toBe(':flag:\nifdef::flag[Intro.]\n[placeholder missing.adoc]\n\nBody');
  });

  it('reads a single-line conditional with trailing whitespace as the text it holds', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':flag:\nifdef::flag[Intro.] \ninclude::missing.adoc[]\n\nBody',
    }), hide);
    expect(result.content).toBe(':flag:\nifdef::flag[Intro.] \n[placeholder missing.adoc]\n\nBody');
  });

  it('reads an inactive single-line conditional as nothing, so the untitled entry run goes on', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':other:\nifdef::flag[Intro.]\ninclude::attrs.adoc[]\n\nBody',
      'attrs.adoc': ':a: 1',
    }), hide);
    expect(result.content).not.toContain('[placeholder attrs.adoc]');
  });

  it('closes a header comment block at a fence with trailing whitespace, as Asciidoctor does', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\n////\nnote\n////\t\nAna Rita\n\ninclude::missing.adoc[]',
    }), hide);
    expect(result.content).toContain('[placeholder missing.adoc]');
  });

  it('ends an untitled entry run at a block attribute line, so an include under it keeps its placeholder', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':toc:\n[.lead]\ninclude::intro.adoc[]\n\nBody',
      'intro.adoc': 'Intro text.',
    }), hide);
    expect(result.content).toBe(':toc:\n[.lead]\n\n[placeholder intro.adoc]\nBody');
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('releases a held placeholder above the block attribute line of the block after it', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::missing.adoc[]\n[source,ruby]\n----\nputs 1\n----',
    }), hide);
    expect(result.content).toBe('[placeholder missing.adoc]\n[source,ruby]\n----\nputs 1\n----');
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('releases a held placeholder above the anchor and title of the block after it', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':toc:\n\ninclude::missing.adoc[]\n\n[[top]]\n// note\n.Caption\nParagraph.',
    }), hide);
    expect(result.content).toBe(':toc:\n\n\n[placeholder missing.adoc]\n[[top]]\n// note\n.Caption\nParagraph.');
  });

  it('keeps the anchor written for a second held include on that include, not on the block after both', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]\n[#b]\ninclude::b.adoc[]\nText',
    }), hide);
    expect(result.content).toBe('[placeholder a.adoc]\n[#b]\n[placeholder b.adoc]\nText');
    expect(result.sourceMap!.lineToSource.map((entry) => entry.sourceLine)).toEqual([1, 2, 3, 4]);
  });

  it('puts the attribute entries of a hidden include before its placeholder, so they stay in the header', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::attrs.adoc[]\n\nText',
      'attrs.adoc': ':doctype: book',
    }), hide);
    expect(result.content).toBe(':doctype: book\n\n[placeholder attrs.adoc]\nText');
  });

  it.each([
    ['several entries', ':doctype: book\n:toc:'],
    ['an entry whose value wraps', ':toc:\n:description: one \\\n  two'],
  ])('keeps every held placeholder below the header a later hidden include writes: %s', (_label, entries) => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]\ninclude::b.adoc[]\n\nText',
      'a.adoc': 'Body',
      'b.adoc': entries,
    }), hide);
    expect(result.content.trimStart()).toBe(`${entries}\n\n[placeholder a.adoc]\n[placeholder b.adoc]\nText`);
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('keeps held placeholders in the order of their includes below an entry whose value goes on at the end', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]\ninclude::b.adoc[]\n\n:description: one \\',
      'a.adoc': 'Body',
      'b.adoc': 'More',
    }), hide);
    expect(result.content).toBe('\n:description: one \\\n[placeholder a.adoc]\n[placeholder b.adoc]');
    expect(result.sourceMap!.lineToSource.map((entry) => entry.sourceLine)).toEqual([3, 4, 1, 2]);
  });

  it('never parts a wrapped entry of the root from its value', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]\n:description: one \\\n  two\n\nText',
      'a.adoc': 'Body',
    }), hide);
    expect(result.content).toContain(':description: one \\\n  two\n');
  });

  it('places a placeholder after a title that a block style turns into a section', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '[abstract]\n= Title\nAna Rita\ninclude::part.adoc[]\n\nBody',
      'part.adoc': 'Part.',
    }), hide);
    expect(result.content).toContain('[placeholder part.adoc]');
  });

  it('places a placeholder after a title that a block title turns into a section', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '.Caption\n= Title\nAna Rita\ninclude::part.adoc[]\n\nBody',
      'part.adoc': 'Part.',
    }), hide);
    expect(result.content).toContain('[placeholder part.adoc]');
  });

  it('ignores entries in an inactive region when deciding whether the header goes on', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::missing.adoc[]\nifdef::never[]\n:x: 1\nendif::[]\nBody text',
    }), hide);
    expect(result.content).toContain('[placeholder missing.adoc]');
  });

  it('puts the placeholder of an include under a paragraph line before its entries, ending the paragraph', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'Some prose.\ninclude::vars.adoc[]',
      'vars.adoc': '\n:product: Foo',
    }), hide);
    expect(result.content).toBe('Some prose.\n[placeholder vars.adoc]\n:product: Foo');
  });

  it('leaves out an entry an include brings right under a paragraph line, where it is text', () => {
    const files = { 'main.adoc': 'Some prose.\ninclude::vars.adoc[]\n\n{product}', 'vars.adoc': ':product: Foo' };
    expect(assembleIncludes('main.adoc', deps(files), hide).content).toBe('Some prose.\n[placeholder vars.adoc]\n\n{product}');
  });

  it('keeps placeholders when the title below them sits in a region the hidden includes turn off', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]\ninclude::b.adoc[]\nifdef::draft[]\n= Title\nendif::[]\nBody',
      'a.adoc': ':draft:',
      'b.adoc': ':draft!:',
    }), hide);
    expect(result.content).toContain('[placeholder a.adoc]');
    expect(result.content).toContain('[placeholder b.adoc]');
  });

  it('places a placeholder for an include that opens a document without a header', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'Some prose.\ninclude::ch1.adoc[]',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).toContain('[placeholder ch1.adoc]');
  });

  it('places a placeholder for a header-looking include in an included file', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '= Guide\n\ninclude::part.adoc[]',
      'part.adoc': '= Part\ninclude::ch1.adoc[]',
      'ch1.adoc': '== One',
    }), { showIncludes: false });
    expect(result.content).toContain('[placeholder part.adoc]');
  });

  it('emits a placeholder for a rejected (remote) target and tracks the source map', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::https://evil/x.adoc[]',
    }), hide);
    expect(result.content).toContain('[placeholder https://evil/x.adoc]');
    expect(result.unresolved[0].reason).toBe('remote');
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('emits a placeholder for a not-found target', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::gone.adoc[]',
    }), hide);
    expect(result.content).toContain('[placeholder gone.adoc]');
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'gone.adoc', reason: 'not-found' }]);
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('emits a placeholder when a cycle is detected', () => {
    const result = assembleIncludes('a.adoc', deps({
      'a.adoc': 'include::b.adoc[]',
      'b.adoc': 'include::a.adoc[]',
    }), hide);
    expect(result.content).toContain('[placeholder');
    expect(result.unresolved.some((u) => u.reason === 'cycle')).toBe(true);
  });

  it('emits a placeholder for a direct self-include cycle at the visible level', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::main.adoc[]',
    }), hide);
    expect(result.content).toContain('[placeholder main.adoc]');
    expect(result.unresolved.some((u) => u.reason === 'cycle')).toBe(true);
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('emits a placeholder when max depth is exceeded', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': 'body',
    }), { ...hide, maxDepth: 0 });
    expect(result.content).toContain('[placeholder child.adoc]');
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'child.adoc', reason: 'depth' }]);
  });

  it('emits a placeholder when the fan-out budget is spent', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': 'body',
    }), { ...hide, maxExpansions: 0 });
    expect(result.content).toContain('[placeholder child.adoc]');
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'child.adoc', reason: 'limit' }]);
  });

  it('preserves the child\'s attribute state and scoped leveloffset behind the placeholder', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[leveloffset=+1]\nAfter',
      'child.adoc': ':foo: bar\n:leveloffset: 3\n== Child',
    }), hide);
    // Of the file only its entries are left, and the level offset returns below them.
    expect(result.content).toBe(':foo: bar\n:leveloffset: 3\n:leveloffset!:\n[placeholder child.adoc]\nAfter');
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('goes through no attributes for a line of a hidden file that sets none', () => {
    const files = { 'child.adoc': `:a: 1\n\n${'Text {a}\n'.repeat(500)}{set:b:2}{set:a!}` };
    const going = jest.spyOn(Map.prototype, 'keys');
    const { content } = assembleIncludes('main.adoc', deps({ 'main.adoc': 'include::child.adoc[]\n\n{b}', ...files }), { showIncludes: false });
    const times = going.mock.calls.length;
    going.mockRestore();
    expect(content).toContain(':a: 1\n:b: 2\n:a!:');
    expect(times).toBeLessThan(50);
  });

  it('synthesizes attribute set/unset lines from a hidden child\'s inline directives', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      // Inline `{set:}` / `{set:!}` on prose lines mutate attribute state that must survive as
      // synthetic entry lines even though the prose body itself is hidden.
      'child.adoc': '{set:foo:bar}\n{set:foo!}\n\n:baz: qux',
    }), { showIncludes: false });
    expect(result.content).toContain('[placeholder child.adoc]');
    expect(result.content).toContain(':foo: bar');
    expect(result.content).toContain(':foo!:');
    expect(result.content).toContain(':baz: qux');
    // The raw prose directive lines are never emitted.
    expect(result.content).not.toContain('{set:foo:bar}');
  });

  it('substitutes resolved {attr} references into visible prose in hide mode', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':who: world\nHello {who}\ninclude::child.adoc[]',
      'child.adoc': 'hidden',
    }), { showIncludes: false });
    expect(result.content).toContain('Hello world');
  });
});

describe('assembleIncludes inline conditional include (ifdef::flag[include::…])', () => {
  const files = {
    'main.adoc': 'ifdef::flag[include::child.adoc[]]',
    'child.adoc': 'Gated body',
  };

  it('expands the inner include only when the flag is set', () => {
    const on = assembleIncludes('main.adoc', deps(files), {
      seedAttributes: new Map([['flag', '']]),
      withSourceMap: true,
    });
    // The renderer cannot read the directive, so the text stands in the place of the whole line.
    expect(on.content).toBe('Gated body');
    expect(on.sourceMap!.lineToSource).toEqual([{ path: 'child.adoc', sourceLine: 1 }]);
  });

  it('does not read the inner target when the flag is unset', () => {
    const off = assembleIncludes('main.adoc', deps(files));
    expect(off.content).not.toContain('Gated body');
    expect(off.content).toContain('ifdef::flag[include::child.adoc[]]');
  });

  const flag = new Map([['flag', '']]);

  it('keeps the lines around it on their own source lines', () => {
    const { content, sourceMap } = assembleIncludes('main.adoc', deps({
      'main.adoc': 'Above\n\nifdef::flag[include::child.adoc[leveloffset=+1]]\n\nBelow',
      'child.adoc': '== One\n\n== Two',
    }), { seedAttributes: flag, withSourceMap: true });
    expect(content).toBe('Above\n\n:leveloffset: +1\n\n== One\n\n== Two\n\n:leveloffset!:\n\nBelow');
    expect(sourceMap!.lineToSource.map(({ path, sourceLine }) => `${path}:${sourceLine}`)).toEqual([
      'main.adoc:1', 'main.adoc:2', 'main.adoc:3', 'main.adoc:3', 'child.adoc:1', 'child.adoc:2', 'child.adoc:3', 'main.adoc:3', 'main.adoc:3', 'main.adoc:4', 'main.adoc:5',
    ]);
  });

  it('leaves the placeholder alone in its place when included files are hidden', () => {
    const { content, sourceMap } = assembleIncludes('main.adoc', deps({ ...files, 'main.adoc': `Above\n\n${files['main.adoc']}` }), {
      seedAttributes: flag, showIncludes: false, withSourceMap: true,
    });
    expect(content).toBe('Above\n\n[placeholder child.adoc]');
    expect(sourceMap!.lineToSource.map(({ sourceLine }) => sourceLine)).toEqual([1, 2, 3]);
  });

  it('keeps what a hidden file sets, and nothing else of it, below the line', () => {
    const { content } = assembleIncludes('main.adoc', deps({
      'main.adoc': 'Intro\n\ninclude::a.adoc[]\n\nSee {name}.',
      'a.adoc': 'ifdef::flag[include::names.adoc[]]\nifndef::flag[include::gone.adoc[]]',
      'names.adoc': ':name: b\n\nText',
    }), { seedAttributes: flag, showIncludes: false });
    expect(content).toBe('Intro\n\n[placeholder a.adoc]\n:name: b\n\nSee b.');
  });

  it.each([
    ['a missing file', 'ifdef::flag[include::gone.adoc[]]', 'Unresolved directive in main.adoc - include::gone.adoc[]'],
    ['a listing', '----\nifdef::flag[include::child.adoc[]]\n----', '----\nGated body\n----'],
    ['a listing, skipped', '----\nifndef::flag[include::child.adoc[]]\n----', '----\nifndef::flag[include::child.adoc[]]\n----'],
    ['a region the render skips', 'ifndef::flag[]\nifdef::flag[include::child.adoc[]]\nendif::[]', 'ifndef::flag[]\nifdef::flag[include::child.adoc[]]\nendif::[]'],
    ['an indented conditional, which is text', ' ifdef::flag[include::child.adoc[]]', ' ifdef::flag[include::child.adoc[]]'],
    ['an indented include, which is text', 'ifdef::flag[ include::child.adoc[]]', 'ifdef::flag[ include::child.adoc[]]'],
  ])('reads it as the renderer reads the line, for %s', (_what, main, expected) => {
    expect(assembleIncludes('main.adoc', deps({ ...files, 'main.adoc': main }), { seedAttributes: flag }).content).toBe(expected);
  });
});

describe('assembleIncludes attribute-value continuation', () => {
  it('joins a `\\`-wrapped attribute value for tracking while emitting each physical line', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':desc: line one \\\ncontinued two\ninclude::{desc-part}.adoc[]',
      // The wrapped value is tracked (joined) but each physical line is emitted verbatim; assert both.
      'x.adoc': 'unused',
    }), { withSourceMap: true });
    expect(result.content).toContain(':desc: line one \\');
    expect(result.content).toContain('continued two');
    expect(result.sourceMap!.lineToSource).toHaveLength(result.content.split('\n').length);
  });

  it('reads the include below a path that ends in a backslash', () => {
    const files = { 'main.adoc': ':dir: C:\\temp\\\ninclude::x.adoc[]', 'x.adoc': 'text' };
    expect(assembleIncludes('main.adoc', deps(files)).content).toBe(':dir: C:\\temp\\\ntext');
  });
});

describe('assembleIncludes with a level offset the render starts with', () => {
  it('returns to it below an include with a level offset', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[leveloffset=+1]',
      'child.adoc': '== Child',
    }), { seedAttributes: new Map([['leveloffset', '2']]) });
    expect(result.content).toBe(':leveloffset: +1\n\n== Child\n\n:leveloffset: 2');
  });
});

describe('assembleIncludes source map over rejected, gated, and offset-shifting directives', () => {
  const withMap = { withSourceMap: true } as const;

  it('attributes the marker of a sandbox-rejected directive to the directive line', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'Intro\ninclude::https://evil/x.adoc[]',
    }), withMap);
    expect(result.content).toContain('Unresolved directive');
    expect(result.sourceMap!.lineToSource).toEqual([
      { path: 'main.adoc', sourceLine: 1 },
      { path: 'main.adoc', sourceLine: 2 },
    ]);
  });

  it('attributes a cycle marker to the directive line in the file that closed the cycle', () => {
    const result = assembleIncludes('a.adoc', deps({
      'a.adoc': 'include::b.adoc[]',
      'b.adoc': 'include::a.adoc[]',
    }), withMap);
    expect(result.content).toBe('Unresolved directive in b.adoc - include::a.adoc[]');
    expect(result.sourceMap!.lineToSource).toEqual([{ path: 'b.adoc', sourceLine: 1 }]);
  });

  it('attributes a depth-guard marker to the directive line', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': 'body',
    }), { ...withMap, maxDepth: 0 });
    expect(result.content).toBe('Unresolved directive in main.adoc - include::child.adoc[]');
    expect(result.sourceMap!.lineToSource).toEqual([{ path: 'main.adoc', sourceLine: 1 }]);
  });

  it('attributes a fan-out-budget marker to the directive line', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': 'body',
    }), { ...withMap, maxExpansions: 0 });
    expect(result.content).toBe('Unresolved directive in main.adoc - include::child.adoc[]');
    expect(result.sourceMap!.lineToSource).toEqual([{ path: 'main.adoc', sourceLine: 1 }]);
  });

  it('attributes the synthesized leveloffset set and restore lines to the include directive', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[leveloffset=+1]\nAfter',
      'child.adoc': '== Child',
    }), withMap);
    expect(result.content).toBe(':leveloffset: +1\n\n== Child\n\n:leveloffset!:\nAfter');
    expect(result.sourceMap!.lineToSource).toEqual([
      { path: 'main.adoc', sourceLine: 1 },
      { path: 'main.adoc', sourceLine: 1 },
      { path: 'child.adoc', sourceLine: 1 },
      { path: 'main.adoc', sourceLine: 1 },
      { path: 'main.adoc', sourceLine: 1 },
      { path: 'main.adoc', sourceLine: 2 },
    ]);
  });

  it('attributes conditional region directive lines to their own source lines', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'ifdef::flag[]\nBody\nendif::[]',
    }), { ...withMap, seedAttributes: new Map([['flag', '']]) });
    expect(result.content).toBe('ifdef::flag[]\nBody\nendif::[]');
    expect(result.sourceMap!.lineToSource).toEqual([
      { path: 'main.adoc', sourceLine: 1 },
      { path: 'main.adoc', sourceLine: 2 },
      { path: 'main.adoc', sourceLine: 3 },
    ]);
  });

  it('attributes a gated include directive left verbatim to its own source line', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'ifdef::flag[]\ninclude::child.adoc[]\nendif::[]',
      'child.adoc': 'Secret',
    }), withMap);
    expect(result.content).toBe('ifdef::flag[]\ninclude::child.adoc[]\nendif::[]');
    expect(result.sourceMap!.lineToSource).toEqual([
      { path: 'main.adoc', sourceLine: 1 },
      { path: 'main.adoc', sourceLine: 2 },
      { path: 'main.adoc', sourceLine: 3 },
    ]);
  });
});

describe('assembleIncludes hide mode without a provenance map', () => {
  const hide = { showIncludes: false } as const;

  it('emits a placeholder for a sandbox-rejected target', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::https://evil/x.adoc[]',
    }), hide);
    expect(result.content).toBe('[placeholder https://evil/x.adoc]');
    expect(result.sourceMap).toBeUndefined();
    expect(result.unresolved[0].reason).toBe('remote');
  });

  it('shows no placeholder for an include commented out above the title', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': '////\ninclude::old.adoc[]\n////\n\nBody text.',
      'old.adoc': 'Old.',
    }), hide);
    expect(result.content).toBe('////\ninclude::old.adoc[]\n////\n\nBody text.');
  });

  it('emits a placeholder for a not-found target', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::gone.adoc[]',
    }), hide);
    expect(result.content).toBe('[placeholder gone.adoc]');
    expect(result.sourceMap).toBeUndefined();
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'gone.adoc', reason: 'not-found' }]);
  });

  it('emits a placeholder for a cyclic target', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::main.adoc[]',
    }), hide);
    expect(result.content).toBe('[placeholder main.adoc]');
    expect(result.sourceMap).toBeUndefined();
    expect(result.unresolved.some((rejection) => rejection.reason === 'cycle')).toBe(true);
  });

  it('emits a placeholder when the nesting cap is exceeded', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': 'body',
    }), { ...hide, maxDepth: 0 });
    expect(result.content).toBe('[placeholder child.adoc]');
    expect(result.sourceMap).toBeUndefined();
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'child.adoc', reason: 'depth' }]);
  });

  it('emits a placeholder when the fan-out budget is spent', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::child.adoc[]',
      'child.adoc': 'body',
    }), { ...hide, maxExpansions: 0 });
    expect(result.content).toBe('[placeholder child.adoc]');
    expect(result.sourceMap).toBeUndefined();
    expect(result.unresolved).toEqual([{ from: 'main.adoc', target: 'child.adoc', reason: 'limit' }]);
  });
});

describe('assembleIncludes hide mode over a nested include subtree', () => {
  const hide = { showIncludes: false } as const;

  it("keeps a nested child's attributes and scoped offset without a second placeholder", () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]',
      'a.adoc': ':a: 1\ninclude::b.adoc[leveloffset=+1]',
      'b.adoc': ':b: 2',
    }), hide);
    // One placeholder for the visible include; the hidden grandchild contributes its entries and the one
    // that returns to the level offset only.
    expect(result.content).toBe(':a: 1\n:b: 2\n:leveloffset!:\n[placeholder a.adoc]');
  });

  it('drops a rejected or missing directive inside the hidden subtree entirely', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]',
      'a.adoc': 'include::https://evil/x.adoc[]\ninclude::gone.adoc[]\n:kept: yes',
    }), hide);
    expect(result.content.match(/\[placeholder/g)).toHaveLength(1);
    expect(result.content).toContain(':kept: yes');
    expect(result.content).not.toContain('Unresolved directive');
    expect(result.unresolved).toEqual([
      { from: 'a.adoc', target: 'https://evil/x.adoc', reason: 'remote' },
      { from: 'a.adoc', target: 'gone.adoc', reason: 'not-found' },
    ]);
  });

  it('reports but does not render a nesting-cap rejection inside the hidden subtree', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]',
      'a.adoc': 'include::b.adoc[]',
      'b.adoc': 'body',
    }), { ...hide, maxDepth: 1 });
    expect(result.content.match(/\[placeholder/g)).toHaveLength(1);
    expect(result.unresolved).toEqual([{ from: 'a.adoc', target: 'b.adoc', reason: 'depth' }]);
  });

  it('reports but does not render a budget rejection inside the hidden subtree', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]',
      'a.adoc': 'include::b.adoc[]',
      'b.adoc': 'body',
    }), { ...hide, maxExpansions: 1 });
    expect(result.content.match(/\[placeholder/g)).toHaveLength(1);
    expect(result.unresolved).toEqual([{ from: 'a.adoc', target: 'b.adoc', reason: 'limit' }]);
  });

  it("suppresses a hidden subtree's conditional directives and gated includes", () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'include::a.adoc[]',
      'a.adoc': 'ifdef::flag[]\ninclude::b.adoc[]\nendif::[]\nifdef::flag[include::b.adoc[]]\n:kept: yes',
      'b.adoc': 'Body',
    }), hide);
    expect(result.content).toContain(':kept: yes');
    // Leaking the child's conditional or its gated include into the parent would corrupt the
    // renderer's preprocessor state and make it resolve the raw target in the wrong context.
    expect(result.content).not.toContain('ifdef::flag[]');
    expect(result.content).not.toContain('include::b.adoc[]');
    expect(result.content).not.toContain('Body');
  });
});

describe('assembleIncludes without a provenance map', () => {
  it('emits every physical line of a wrapped attribute value verbatim', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':desc: line one \\\ncontinued two\nUses {desc}',
    }));
    expect(result.content).toBe(':desc: line one \\\ncontinued two\nUses {desc}');
    expect(result.sourceMap).toBeUndefined();
  });
});

describe('assembleIncludes tag-filter selector tokens', () => {
  it('ignores a bare `!` selector token', () => {
    expect(runTagFilter('!;a')).toBe('Alpha');
  });

  it('applies `**` before `*`, so `**;!*` keeps only untagged lines', () => {
    expect(runTagFilter('**;!*')).toBe('before\nbetween\nafter');
  });
});

describe('assembleIncludes hide mode under the entries of an untitled document', () => {
  const hide = { showIncludes: false } as const;

  it('shows a placeholder for each include that holds text', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':toc:\ninclude::ch1.adoc[]\ninclude::ch2.adoc[]\n',
      'ch1.adoc': '== One',
      'ch2.adoc': ':b: 1\n\nText',
    }), hide);
    expect(result.content.trimEnd()).toBe(':toc:\n:b: 1\n\n[placeholder ch1.adoc]\n[placeholder ch2.adoc]');
  });

  it('shows one for an include that cannot be read', () => {
    const result = assembleIncludes('main.adoc', deps({ 'main.adoc': ':toc:\ninclude::gone.adoc[]\n\nBody' }), hide);
    expect(result.content).toContain('[placeholder gone.adoc]\nBody');
  });

  it('shows none when a title follows', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': ':toc:\ninclude::ch1.adoc[]\n= Guide\n\nText',
      'ch1.adoc': 'Text',
    }), hide);
    expect(result.content).not.toContain('[placeholder');
  });
});

describe('assembleIncludes hide mode under a two-line document title', () => {
  const hide = { showIncludes: false } as const;

  it('keeps placeholders out of the header', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'My Guide\n========\nAna Rita\n:toc:\ninclude::attrs.adoc[]\n\ninclude::ch1.adoc[]',
      'attrs.adoc': 'Text\n\n:a: 1',
      'ch1.adoc': '== One',
    }), hide);
    expect(result.content).toBe('My Guide\n========\nAna Rita\n:toc:\n:a: 1\n\n[placeholder ch1.adoc]');
  });

  it('shows one after a two-line section title, which opens no header', () => {
    const result = assembleIncludes('main.adoc', deps({ 'main.adoc': 'Part\n----\ninclude::ch1.adoc[]', 'ch1.adoc': 'Text' }), hide);
    expect(result.content).toBe('Part\n----\n[placeholder ch1.adoc]');
  });
});

/** A main file with one include per doctype, under `header`, and the two parts it includes. */
function doctypeFiles(header: string): Record<string, string> {
  return {
    'main.adoc': `${header}ifdef::doctype-article[]\ninclude::a.adoc[]\nendif::[]\nifdef::backend-html5-doctype-book[]\ninclude::b.adoc[]\nendif::[]\n`,
    'a.adoc': 'Article part',
    'b.adoc': 'Book part',
  };
}

describe('assembleIncludes decides doctype regions by the document\'s doctype', () => {
  const html = new Map([['backend', 'html5'], ['basebackend', 'html'], ['doctype', 'article'], ['doctype-article', ''], ['backend-html5-doctype-article', '']]);

  it('follows a header doctype rather than the seeded flags', () => {
    const { content } = assembleIncludes('main.adoc', deps(doctypeFiles('= Book\n:doctype: book\n\n')), { seedAttributes: html });
    expect(content).toContain('Book part');
    expect(content).not.toContain('Article part');
  });

  it('treats a document no one gives a doctype as an article', () => {
    const { content } = assembleIncludes('main.adoc', deps(doctypeFiles('')), { seedAttributes: new Map([['backend', 'pdf']]) });
    expect(content).toContain('Article part');
  });
});

// Each expectation is what Asciidoctor 4.4.0 does with the same files.
describe('assembleIncludes reads no directive in a comment block', () => {
  const files = {
    'a.adoc': 'AAA',
    'attribute.adoc': ':name: b',
    'fence.adoc': '////',
    'listing.adoc': '----',
    'commented.adoc': '////\nifdef::nope[]\n////',
  };
  const below = '\n\ninclude::a.adoc[]';
  const assemble = (main: string, more: Record<string, string> = {}) =>
    assembleIncludes('main.adoc', deps({ ...files, ...more, 'main.adoc': main }), { withSourceMap: true, seedAttributes: new Map([['set', '']]) });

  it.each([
    ['ifdef', '////\nifdef::nope[]\n////'],
    ['ifndef', '////\nifndef::set[]\n////'],
    ['ifeval', '////\nifeval::[1 == 2]\n////'],
    ['a directive under a shorter fence', '/////\n////\nifdef::nope[]\n////\n/////'],
    ['a directive between fences with trailing spaces', '////  \nifdef::nope[]\n////\t'],
    ['a directive in a comment under a title', '= Guide\n////\nifdef::nope[]\n////\n:name: b'],
    ['a directive in a comment under a paragraph', 'Text\n////\nifdef::nope[]\n////'],
    ['a directive in a comment under a list', '* item\n\n////\nifdef::nope[]\n////'],
    ['a directive in a comment under a block joined to a list item', '* item\n+\n----\ncode\n----\n\n////\nifdef::nope[]\n////'],
    ['a directive in a comment under a list item with text and a listing joined to it', '. Install:\n+\nRun this:\n+\n----\ncode\n----\n\n////\nifdef::nope[]\n////'],
    ['a directive in a comment under a table with a long fence', '|=====\n|a\n|=====\n\n////\nifdef::nope[]\n////'],
    ['a directive in a comment under an anchor and a two-line title', 'Text\n\n[[usage]]\nUsage\n-----\n////\nifdef::nope[]\n////'],
    ['a directive in a comment at a byte order mark', '\uFEFF////\nifdef::nope[]\n////'],
    ['a directive in a comment under Markdown code', '```js\ncode\n```\n\n////\nifdef::nope[]\n////'],
    ['a directive in a comment under attributes and an ordinary paragraph', '[.lead]\nText\n----\ncode\n----\n\n////\nifdef::nope[]\n////'],
    ['a directive in a comment under a title and the author line', '= Guide\nAna Rita\n////\nifdef::nope[]\n////'],
    ['a directive in a comment under a two-line title', 'Title\n-----\n////\nifdef::nope[]\n////'],
    ['a directive in an included comment', 'include::commented.adoc[]'],
  ])('%s opens no region', (_name, comment) => {
    const { content, sourceMap } = assemble(comment + below);
    expect(content.endsWith('\n\nAAA')).toBe(true);
    expect(sourceMap?.lineToSource).toHaveLength(content.split('\n').length);
  });

  it('keeps every line of a comment block as written, mapped to its own line', () => {
    const comment = '////\ninclude::fence.adoc[]\nifdef::set[include::a.adoc[]]\ninclude::missing.adoc[]\n////';
    const { content, sourceMap, unresolved } = assemble(comment);
    expect(content).toBe(comment);
    expect(sourceMap?.lineToSource.map((entry) => entry.sourceLine)).toEqual([1, 2, 3, 4, 5]);
    expect(unresolved).toEqual([]);
  });

  it('a region the render skips hides the fences in it, so its endif is read', () => {
    const main = 'ifdef::nope[]\n////\nendif::[]\n////\nendif::[]' + below;
    expect(assemble(main).content).toBe(main.replace('include::a.adoc[]', 'AAA'));
  });

  it.each([
    ['an entry', ':name: b'],
    ['a wrapped entry over the fence', ':name: b \\'],
    ['an inline assignment', '{set:name:b}'],
    ['a single-line conditional', 'ifdef::set[{set:name:b}]'],
    ['an include', 'include::attribute.adoc[]'],
  ])('%s in a comment sets nothing', (_name, line) => {
    expect(assemble(`:name: a\n\n////\n${line}\n////\n\ninclude::{name}.adoc[]`).content).toContain('AAA');
  });

  it('keeps an open block styled as a comment as written', () => {
    const comment = '[comment.note]\n.Why\n[#id]\n\n--\n:name: b\n:leveloffset: 2\nifdef::nope[]\ninclude::missing.adoc[]\n--';
    const { content, unresolved } = assemble(`:name: a\n\n${comment}\n\ninclude::{name}.adoc[leveloffset=+1]`);
    expect(content).toBe(`:name: a\n\n${comment}\n\n:leveloffset: +1\n\nAAA\n\n:leveloffset!:`);
    expect(unresolved).toEqual([]);
  });

  it.each([
    ['another style replaces that of a comment', '[comment]\n[abstract]'],
    ['a paragraph takes it', '[comment]\nNote\n'],
    ['a paragraph right under a styled one takes it', '[source]\nputs 1\n[comment]\nNote\n'],
    ['it is text of a list item', '* item\n[comment]'],
    ['it is the author line', '= Guide\n[comment]'],
    ['it is a line of a sample', '[source]\nputs 1\n[comment]\n'],
    ['it is text of an item of a styled list', '[options="compact"]\n* item\n[comment]\n'],
    ['another block holds it', '====\n[comment]'],
  ])('an entry and an include in an open block count where %s', (_name, above) => {
    expect(assemble(`${above}\n--\n:name: a\n\ninclude::{name}.adoc[]\n--`).content).toContain('AAA');
  });

  it('an offset in a comment moves nothing', () => {
    const { content } = assemble('////\n:leveloffset: 2\n////\n\ninclude::a.adoc[leveloffset=+1]');
    expect(content).toBe('////\n:leveloffset: 2\n////\n\n:leveloffset: +1\n\nAAA\n\n:leveloffset!:');
  });

  it.each([
    ['a listing', '----\n////\nifdef::nope[]\n////\n----'],
    ['a listing an included file opens', 'include::listing.adoc[]\n////\nifdef::nope[]\n////\n----'],
    ['an example', '====\n////\nifdef::nope[]\n////\n===='],
    ['a table', '|===\n|a\n////\nifdef::nope[]\n////\n|==='],
    ['a block joined to a list item', '* item\n+\n----\ncode\n----\n+\n////\nifdef::nope[]\n////'],
    ['a block joined to a list item under a title and a blank line', '* item\n+\n\n.Title\n////\nifdef::nope[]\n////'],
  ])('a directive between fences inside %s is read', (_name, block) => {
    expect(assemble(block + below).content).toBe(`${block.replace('include::listing.adoc[]', '----')}${below}`);
  });

  it.each(['====', '****', '____', '--', '|==='])('the fence of a %s block ends a comment left open in it', (fence) => {
    const block = `${fence}\n////\nnote\n${fence}`;
    expect(assemble(`${block}\n\n:name: a\n\ninclude::{name}.adoc[]`).content).toBe(`${block}\n\n:name: a\n\nAAA`);
  });

  it('a fence in the indented paragraph of a list item is its text', () => {
    expect(assemble('* item\n\n  code\n////\n:name: b' + below).content).toContain('AAA');
  });

  it.each(['include::missing.adoc[]', 'include::a.adoc[]'])('%s above a block leaves the include below it as it was', (line) => {
    expect(assemble(`[comment]\n${line}\n\nText${below}`).content).toMatch(/\n\nText\n\nAAA$/);
    expect(assemble(`${line}\nText\n----\n////\n----${below}`).content).toMatch(/\n\nAAA$/);
  });

  it('a fence in a region the render skips opens no comment', () => {
    expect(assemble('ifdef::nope[]\n////\nendif::[]' + below).content).toContain('AAA');
  });

  it.each([
    ['a comment left open', '////\nnote'],
    ['a comment an included file leaves open', 'include::fence.adoc[]\nnote'],
    ['a line of slashes in a listing', '----\n////\n----'],
    ['a line of slashes in a [source] paragraph', '[source,js]\nfoo();\n////////////\nbar();'],
  ])('%s leaves the includes below it expanded', (_name, above) => {
    expect(assemble(above + below).content.endsWith('\n\nAAA')).toBe(true);
  });

  it.each(['source,js', 'listing', 'literal', 'verse'])('a [%s] paragraph holds lines of slashes, and its directives are read', (style) => {
    expect(assemble(`[${style}]\n.Title\n\ncode\n////\nifdef::nope[]\n////${below}`).content).toContain('include::a.adoc[]');
    expect(assemble(`[${style}]\ncode\n\n////\nifdef::nope[]\n////${below}`).content).toContain('AAA');
  });

  it.each([
    ['a listing', '----\n:name: foo \\\n----'],
    ['a paragraph', 'Text\n:name: foo \\\n----\ncode\n----'],
  ])('a wrapped entry in %s is text, and takes in no fence', (_name, block) => {
    const rest = '\n\n----\n////\nifdef::set[]\ninclude::a.adoc[]\nendif::[]\n////\n----';
    expect(assemble(block + rest).content).toBe(block + rest.replace('include::a.adoc[]', 'AAA'));
  });

  // Whether a fence opens a block or is text is not always plain. From such a fence on, no `////` is taken
  // for a comment: at worst its directives are read, but no include that Asciidoctor reads is left out.
  it.each([
    ['a wrapped line in a paragraph under a two-line title', 'Section\n-------\nText\n:name: foo \\\n----\ncode\n----\n\n----\n////\nINCLUDE\n////\n----'],
    ['a wrapped entry under an example', '====\ntext\n====\n:name: v \\\n////\n\nINCLUDE\n\n////\nnote\n////'],
    ['a table with a long fence', '|====\n|a\n////\nINCLUDE\n////\n|===='],
    ['a paragraph under ["source"]', '["source"]\nfoo\n////\nINCLUDE\n////'],
    ['a paragraph under [source , js]', '[source , js]\nfoo\n////\nINCLUDE\n////'],
    ['a [source] paragraph under a comment', '[source]\n////\nnote\n////\nfoo\n////\nINCLUDE\n////'],
    ['a listing under text and an include with an offset', 'Text\ninclude::listing.adoc[leveloffset=+1]\n////\nINCLUDE\n////\n----'],
    ['a listing under a page break and a two-line title', '<<<\nUsage\n----\n\n----\n////\nINCLUDE\n////\n----'],
    ['a listing under a two-line title in brackets', '[*b*]\n----\n\n----\n////\nINCLUDE\n////\n----'],
    ['a listing under the text of a term', 'term::\n\nText\n----\n////\nINCLUDE\n////\n----'],
    ['a listing under an item\'s text with a role', '* item\n[.lead]\nText\n----\n////\nINCLUDE\n////\n----'],
    ['a listing under text right below a joined block', '* item\n+\n====\ntext\n====\nText\n----\n////\nINCLUDE\n////\n----'],
    ['an indented paragraph with an item\'s marker, joined to an item', '* item\n+\n  * code\n////\nINCLUDE\n////'],
    ['a [source] paragraph under an indented one', '  $ run\n[source]\n\ncode\n////\nINCLUDE\n////'],
    ['a [source] paragraph with a title that starts with a dot', '[source]\n..profile\n\ncode\n////\nINCLUDE\n////'],
    ['Markdown code whose first line underlines its fence', '```js\n----\n```\n\n////\nINCLUDE\n////'],
    ['a listing under an author line with a title\'s marker', '= Guide\n== Ana\nText\n----\n////\nINCLUDE\n////\n----'],
    ['a term whose text is a fence', 'term::\n\n\n////\nINCLUDE\n////'],
    ['a fence that is the author line', '= Guide\n----\n\n----\n////\nINCLUDE\n////\n----'],
    ['a fence that underlines a list item', '* item\n------\n\n------\n////\nINCLUDE\n////\n------'],
  ])('an include between lines of slashes is expanded in %s', (_name, main) => {
    const listing = ':leveloffset: +1\n\n----\n\n:leveloffset!:';
    expect(assemble(main.replace('INCLUDE', 'include::a.adoc[]')).content)
      .toBe(main.replace('INCLUDE', 'AAA').replace('include::listing.adoc[leveloffset=+1]', listing));
  });

  it('a wrapped value a hidden include brings leaves the include below it expanded', () => {
    const { content } = assembleIncludes('main.adoc', deps({
      ...files, 'main.adoc': 'Text\n\ninclude::wrapped.adoc[]\n\n////\nifdef::nope[]\nendif::[]\n////' + below, 'wrapped.adoc': ':w: v \\\n----',
    }), { showIncludes: false });
    expect(content.endsWith('\n\n[placeholder a.adoc]')).toBe(true);
  });

  it.each(['a', 'missing'])('the placeholder of a hidden %s.adoc ends what a + above it joins', (target) => {
    const main = `* item\n+\ninclude::${target}.adoc[]\n////\nifdef::nope[]\n////${below}`;
    const { readFile, resolveSandboxedPath } = deps({ ...files, 'main.adoc': main });
    const { content } = assembleIncludes('main.adoc', { readFile, resolveSandboxedPath, buildPlaceholder: () => '++++\nhidden\n++++' }, { showIncludes: false });
    expect(content.endsWith('////\n\n++++\nhidden\n++++')).toBe(true);
  });

  it('a comment an included file opens ends at the fence of the file that includes it', () => {
    expect(assemble('include::fence.adoc[]\n:name: b\n////' + below).content).toBe('////\n:name: b\n////\n\nAAA');
    expect(assemble('include::fence.adoc[]\ninclude::fence.adoc[]' + below).content).toBe('////\n////\n\nAAA');
  });

  it.each(['lines=2..5', 'tag=part'])('reads the comments of the part %s takes', (selector) => {
    const child = '////\n// tag::part[]\nifdef::nope[]\nendif::[]\ninclude::a.adoc[]\n// end::part[]\n////';
    expect(assemble(`include::child.adoc[${selector}]`, { 'child.adoc': child }).content).toContain('AAA');
  });

  it('a hidden include brings no entry of its comments, and leaves none open', () => {
    const result = assembleIncludes('main.adoc', deps({
      'main.adoc': 'Text\n\ninclude::child.adoc[]\ninclude::a.adoc[]',
      'child.adoc': ':kept: yes\n////\n:skipped: yes\n{set:skipped:yes}\n////\n----',
      'a.adoc': ':after: yes',
    }), { showIncludes: false });
    expect(result.content).toBe('Text\n\n[placeholder child.adoc]\n:kept: yes\n[placeholder a.adoc]\n:after: yes');
  });
});

/** A document with a listing that shows `shown`, under an attribute an include below the listing uses. */
const around = (shown: string) => `:dir: src\n\n----\n${shown}\n----\n\ninclude::{dir}/part.adoc[]`;

describe('assembleIncludes: source code a listing shows', () => {
  const code = 'doc = <<~EOS\ninclude::child.adoc[]\n  include::child.adoc[]\nifdef::x[]\n:dir: other\nendif::[]\ninclude::no directive[] here\nEOS';
  const files: Record<string, string> = { 'spec.rb': code, 'src/part.adoc': 'Part', 'child.adoc': 'Child' };
  const assemble = (main: string, options: AssembleIncludesOptions = {}) => assembleIncludes('main.adoc', {
    readFile: (name) => name === 'main.adoc' ? main : files[name] ?? null,
    resolveSandboxedPath: (_from, target) => ({ ok: true, path: target }),
    buildPlaceholder: (target) => `(${target})`,
  }, options);

  it('is text: its directives are escaped, for Asciidoctor to show, and its entries set nothing', () => {
    const { content, unresolved, sourceMap } = assemble(around('include::spec.rb[]'), { withSourceMap: true });
    const shown = code.replace('\ninclude::child', '\n\\include::child').replace('ifdef', String.raw`\ifdef`).replace('endif', String.raw`\endif`);
    expect(content).toBe(around(shown).replace('include::{dir}/part.adoc[]', 'Part'));
    expect(unresolved).toEqual([]);
    expect(sourceMap?.lineToSource[4]).toEqual({ path: 'spec.rb', sourceLine: 2 });
    expect(sourceMap?.lineToSource).toHaveLength(content.split('\n').length);
  });

  it.each([
    ['HTML', '<!-- tag::a[] -->', '<!-- end::a[] -->'],
    ['CSS', '/* tag::a[] */', '/* end::a[] */'],
    ['SQL', '-- tag::a[]', '-- end::a[]'],
    ['code before the marker', 'start(); // tag::a[]', 'stop(); // end::a[]'],
  ])('takes the tagged part of a file whose tags are written as in %s', (_language, start, end) => {
    files['tagged'] = `above\n${start}\nshown\n${end}\nbelow\n`;
    expect(assemble('----\ninclude::tagged[tag=a]\n----').content).toBe('----\nshown\n----');
  });

  it('adds no blank line for the line break a file ends with', () => {
    files['one.rb'] = 'puts 1\n';
    const { content, sourceMap } = assemble('----\ninclude::one.rb[]\nputs 2\n----', { withSourceMap: true });
    expect(content).toBe('----\nputs 1\nputs 2\n----');
    expect(sourceMap?.lineToSource).toHaveLength(4);
  });

  it('keeps the blank line a selected part ends with', () => {
    files['parts.rb'] = '# tag::a[]\none\n\n# end::a[]\n# tag::b[]\ntwo\n# end::b[]\n';
    expect(assemble('----\ninclude::parts.rb[tag=a]\ninclude::parts.rb[tag=b]\n----').content).toBe('----\none\n\ntwo\n----');
  });

  it.each([
    ['an example', '====\nText\n----', '----\n===='],
    ['a block joined to a list item', '* item\n+\n--\n----', '----\n--'],
    ['a table cell', '|===\na|\n....', '....\n|==='],
    ['a block below another listing', '====\n----\n....\n----\n\n[source,ruby]\n----', '----\n===='],
  ])('is text in a listing inside %s too', (_where, above, below) => {
    expect(assemble(`${above}\ninclude::spec.rb[]\n${below}`).content).toContain(String.raw`\include::child.adoc[]`);
  });

  it('sets nothing with includes hidden either', () => {
    expect(assemble(around('include::spec.rb[]'), { showIncludes: false }).content).not.toContain('other');
  });

  it('reads the directives of an AsciiDoc file there', () => {
    files['sample.adoc'] = 'include::child.adoc[]';
    expect(assemble('----\ninclude::sample.adoc[]\n----').content).toBe('----\nChild\n----');
  });
});

/** A document that sets a folder, holds `block`, and then includes a chapter from the folder. */
const aboveInclude = (block: string) => `:dir: src\n\n${block}\n\ninclude::{dir}/ch.adoc[]\n\nIn {dir}`;

describe('assembleIncludes: an attribute entry that is text', () => {
  const files: Record<string, string> = {
    'src/ch.adoc': 'Chapter',
    'other/ch.adoc': 'Wrong',
    'sample.adoc': ':dir: other\n',
    'listing.adoc': '----\n:dir: other\n:leveloffset: 2\n----\n\nText\n:dir: other',
  };
  const assemble = (main: string, options: AssembleIncludesOptions = {}) => assembleIncludes('main.adoc', {
    readFile: (name) => name === 'main.adoc' ? main : files[name] ?? null,
    resolveSandboxedPath: (_from, target) => ({ ok: true, path: target }),
    buildPlaceholder: (target) => `++++\n(${target})\n++++`,
  }, options);

  const blocks: [string, string][] = [
    ['a listing', '----\n:dir: other\n----'],
    ['a listing that shows an unset', '----\n:dir!:\n:!dir:\n----'],
    ['a listing that shows a wrapped value', '----\n:dir: other \\\n  folder\n----'],
    ['a listing that shows an inline assignment', '----\n{set:dir:other}\n----'],
    ['a listing that includes an AsciiDoc file', '----\ninclude::sample.adoc[]\n----'],
    ['a literal block', '....\n:dir: other\n....'],
    ['a passthrough block', '++++\n:dir: other\n++++'],
    ['a Markdown code block', '```asciidoc\n:dir: other\n```'],
    ['a listing in an example', '====\n----\n:dir: other\n----\n===='],
    ['a listing joined to a list item', '* item\n+\n----\n:dir: other\n----'],
    ['a paragraph', 'Text\n:dir: other\nmore'],
    ['a paragraph, with a wrapped value', 'Text\n:dir: other \\\nmore'],
    ['a listing under a paragraph that seems to wrap a value', 'Text\n:x: a \\\n----\n:dir: other\n----'],
    ['a paragraph with a comment line', 'Text\n// note\n:dir: other'],
    ['a paragraph below code with a line of slashes', '----\n//////////\nint x;\n----\n\nText\n:dir: other'],
    ['a paragraph below code under a short last line', 'First do this,\nthen\n----\nnpm install\n----\n\nText\n:dir: other'],
    ['a paragraph below a two-line title', 'Section\n-------\n\nText\n:dir: other'],
    ['a paragraph with a role', '[.lead]\nText\n:dir: other'],
    ['a paragraph that opens with a name with colons', 'std::vector is\n:dir: other'],
    ['a source paragraph', '[source,asciidoc]\nText\n:dir: other'],
    ['a paragraph in an example', '====\nText\n:dir: other\n===='],
    ['a list item', '* item\n:dir: other'],
  ];

  it.each(blocks)('changes no include below it in %s', (_where, block) => {
    const { content, unresolved } = assemble(aboveInclude(block));
    expect(unresolved).toEqual([]);
    expect(content.endsWith('\n\nChapter\n\nIn {dir}')).toBe(true);
  });

  it.each(blocks)('changes nothing below it with includes hidden in %s', (_where, block) => {
    const { content } = assemble(aboveInclude(block), { showIncludes: false });
    expect(content.endsWith('(src/ch.adoc)\n++++\n\nIn src')).toBe(true);
  });

  it('is left out of what a hidden include brings', () => {
    const { content } = assemble(aboveInclude('include::listing.adoc[]'), { showIncludes: false });
    expect(content).not.toContain('other');
    expect(content).not.toContain('leveloffset');
    expect(content.endsWith('In src')).toBe(true);
  });

  it.each([
    ['a listing', '----\n:leveloffset: 2\n----'],
    ['a paragraph', 'Text\n:leveloffset: 2'],
  ])('shifts no heading below it in %s', (_where, block) => {
    const { content } = assemble(`${block}\n\ninclude::src/ch.adoc[leveloffset=+1]`);
    expect(content.endsWith('\n\n:leveloffset: +1\n\nChapter\n\n:leveloffset!:')).toBe(true);
  });

  it('is shown as written in a listing with includes hidden, as is a reference there', () => {
    const block = '----\n:full: {dir}/x\nUse {dir}\n----';
    expect(assemble(aboveInclude(block), { showIncludes: false }).content).toContain(block);
  });

  it('is not what restores the heading level under a chapter that ends without a line break', () => {
    const main = ':dir: src\n\ninclude::ends.adoc[leveloffset=+1]\n:dir: other\n\ninclude::{dir}/ch.adoc[]';
    files['ends.adoc'] = '== Title\n\nText';
    const { content, sourceMap } = assemble(main, { withSourceMap: true });
    expect(content).toBe(':dir: src\n\n:leveloffset: +1\n\n== Title\n\nText\n\n:leveloffset!:\n:dir: other\n\nWrong');
    expect(sourceMap?.lineToSource.slice(6, 10)).toEqual([
      { path: 'ends.adoc', sourceLine: 3 },
      { path: 'main.adoc', sourceLine: 3 },
      { path: 'main.adoc', sourceLine: 3 },
      { path: 'main.adoc', sourceLine: 4 },
    ]);
  });

  it.each([
    ['below', 'include::text.adoc[leveloffset=+1]\n:dir: other'],
    ['at the top of', 'Text\ninclude::sample.adoc[leveloffset=+1]'],
  ])('is not one %s a file included with a heading level, which blank lines set apart', (_where, chapter) => {
    files['text.adoc'] = 'Text';
    files['nested.adoc'] = chapter;
    expect(assemble(aboveInclude(chapter)).content).toContain('Wrong');
    expect(assemble(aboveInclude(chapter), { showIncludes: false }).content).toContain('(other/ch.adoc)');
    expect(assemble(aboveInclude('include::nested.adoc[]'), { showIncludes: false }).content).toContain('(other/ch.adoc)');
  });

  it.each([
    ['a chapter title and its text', '= Chapter\nIntro text.'],
    ['a description', 'term:: text\nmore text'],
    ['a name with colons', 'std::vector is a container.'],
    ['a pipe', 'ls -l |'],
  ])('restores the heading level under a chapter that ends in %s', (_what, chapter) => {
    files['ends.adoc'] = chapter;
    expect(assemble('include::ends.adoc[leveloffset=+1]').content).toBe(`:leveloffset: +1\n\n${chapter}\n\n:leveloffset!:`);
  });

  it('shifts no heading in a file included right under a paragraph line, where its level is text', () => {
    files['nested.adoc'] = 'include::src/ch.adoc[leveloffset=+1]';
    expect(assemble('Text\ninclude::nested.adoc[leveloffset=+1]').content)
      .toBe('Text\n:leveloffset: +1\n\n:leveloffset: +1\n\nChapter\n\n:leveloffset!:\n\n:leveloffset!:');
  });

  it('leaves the directives beside it in the listing in force', () => {
    const { content } = assemble(aboveInclude('----\n:dir: other\ninclude::{dir}/ch.adoc[]\nifdef::nope[]\ninclude::{dir}/ch.adoc[]\nendif::[]\n----'));
    expect(content).toContain('----\n:dir: other\nChapter\nifdef::nope[]\ninclude::');
  });

  it('keeps the inline assignment such a line of a paragraph holds', () => {
    expect(assemble(aboveInclude('Text\n:note: {set:dir:other}')).content).toContain('Wrong');
  });

  it.each([
    ['a title and an author', '= Guide\nAna Rita\n:dir: other'],
    ['a two-line title and an author', 'Guide\n=====\nAna Rita\n:dir: other'],
    ['a title, a licence in a comment and an author', '= Guide\n////\nLicence\n\nText\n////\nAna Rita\n:dir: other'],
    ['an author, a comment block and a revision', '= Guide\nAna Rita\n////\nnote\n////\nv1.0\n:dir: other'],
    ['an entry with a name beyond ASCII', ':über: x\n:dir: other'],
    ['a paragraph and a comment block', 'Text\n////\nnote\n////\n:dir: other'],
    ['a section title', '== Section\n:dir: other'],
    ['a two-line section title', 'Section\n~~~~~~~\n:dir: other'],
    ['a block title', '.Title\n:dir: other'],
    ['an anchor', '[[top]]\n:dir: other'],
    ['block attributes that end a paragraph', 'Text\n[.lead]\n:dir: other'],
    ['a comment', '// note\n:dir: other'],
    ['a picture', 'image::a.png[]\n:dir: other'],
    ['a break', '\'\'\'\n:dir: other'],
    ['a page break', '<<<\n:dir: other'],
    ['a Markdown break', '* * *\n:dir: other'],
    ['a picture in a list item', '* item\nimage::a.png[]\n:dir: other'],
    ['the start of a table cell', '|===\n|Text\na|\n:dir: other\n|==='],
    ['a description', 'term:: text\n:dir: other'],
    ['a description under an item', '* item\nterm:: text\n:dir: other'],
    ['a listing', '----\ncode\n----\n:dir: other'],
    ['a wrapped entry', ':x: a \\\nb\n:dir: other'],
    ['a paragraph and a blank line', 'Text\n\n:dir: other'],
    ['a paragraph the render skips', 'ifdef::nope[]\nText\nendif::[]\n:dir: other'],
  ])('still counts right under %s', (_where, block) => {
    expect(assemble(aboveInclude(block)).content).toContain('Wrong');
  });
});

describe('assembleIncludes with an attribute set in a conditional on one line', () => {
  const files: Record<string, string> = {
    'x.adoc': 'Wrong',
    'ch.adoc': 'Chapter',
    'sets.adoc': 'ifndef::name[:name: ch]\nifdef::nope[:name: x]\nifdef::nope[{set:name:x}]',
    'long.adoc': 'ifndef::name[:name: c \\]\nh',
  };
  const assemble = (main: string, options: AssembleIncludesOptions = {}) =>
    assembleIncludes('main.adoc', deps({ ...files, 'main.adoc': main }), options);

  it.each([
    ['its condition holds', 'ifndef::name[:name: ch]'],
    ['it replaces a value', ':name: x\n\nifdef::name[:name: ch]'],
    ['it is an inline assignment', 'ifndef::name[{set:name:ch}]'],
    ['an included file holds it', 'include::sets.adoc[]'],
  ])('takes the file it names when %s, and leaves the line for the renderer', (_when, above) => {
    const { content, unresolved } = assemble(`${above}\n\ninclude::{name}.adoc[]`);
    expect(unresolved).toEqual([]);
    expect(content).toBe(`${above.replace('include::sets.adoc[]', files['sets.adoc'])}\n\nChapter`);
    expect(assemble(`${above}\n\ninclude::{name}.adoc[]`, { showIncludes: false }).content.endsWith('[placeholder ch.adoc]')).toBe(true);
  });

  it.each([
    ['its condition does not hold', 'ifdef::nope[:name: x]'],
    ['it is an inline assignment that is skipped', 'ifdef::nope[{set:name:x}]'],
    ['it unsets the name but is skipped', 'ifdef::nope[:name!:]'],
    ['it stands in a paragraph', 'Text\nifdef::name[:name: x]'],
    ['it stands in a listing', '----\nifdef::name[:name: x]\n----'],
    ['it stands in a region the render skips', 'ifdef::nope[]\nifdef::name[:name: x]\nendif::[]'],
  ])('keeps the earlier value when %s', (_when, block) => {
    expect(assemble(`:name: ch\n\n${block}\n\ninclude::{name}.adoc[]`).content.endsWith('\n\nChapter')).toBe(true);
  });

  it('brings the entries a hidden include sets that way, and no others', () => {
    const { content } = assemble('Text\n\ninclude::sets.adoc[]\n\nIn {name}', { showIncludes: false });
    expect(content).toBe('Text\n\n[placeholder sets.adoc]\n:name: ch\n\nIn ch');
  });

  it('follows a value that goes on over the next line', () => {
    const wrapped = 'ifndef::name[:name: ch \\]\n\ninclude::{name}.adoc[]';
    expect(assemble(wrapped).content.endsWith('Chapter')).toBe(true);
    expect(assemble('Text\n\ninclude::long.adoc[]', { showIncludes: false }).content.endsWith(':name: c \\\nh')).toBe(true);
  });

  it('returns to the heading level it sets after an include that moves it', () => {
    const { content } = assemble('ifndef::x[:leveloffset: 1]\n\ninclude::ch.adoc[leveloffset=+1]');
    expect(content).toBe('ifndef::x[:leveloffset: 1]\n\n:leveloffset: +1\n\nChapter\n\n:leveloffset: 1');
  });
});

/** Assembles a document that can include the files beside it. */
const assembleText = (text: string, files: Record<string, string>, options: AssembleIncludesOptions = {}) =>
  assembleIncludes('main.adoc', deps({ ...files, 'main.adoc': text }), { withSourceMap: true, ...options });

/** What an include of a file with one title brings with `leveloffset=+1`, which returns by an entry. */
const shiftedPart = (reset: string): string => `:leveloffset: +1\n\n== Part\n\n${reset}`;

describe('assembleIncludes: the lines an include brings', () => {
  const PDF = new Map([['backend', 'pdf']]);
  const HTML = new Map([['backend', 'html5']]);

  it('are none for the line break at the end of the file, which blank lines above it stay without', () => {
    const text = 'Before\ninclude::part.adoc[]\nafter';
    expect(assembleText(text, { 'part.adoc': 'part\n' }).content).toBe('Before\npart\nafter');
    expect(assembleText(text, { 'part.adoc': 'part\r\n' }).content).toBe('Before\npart\nafter');
    expect(assembleText(text, { 'part.adoc': 'part\n\n\n' }).content).toBe('Before\npart\n\n\nafter');
    expect(assembleText(text, { 'part.adoc': '\n' }).content).toBe('Before\n\nafter');
  });

  it.each([
    ['an empty file', 'include::part.adoc[]', ''],
    ['a tag that is not in the file', 'include::part.adoc[tag=b]', 'text\n'],
    ['line numbers behind its end', 'include::part.adoc[lines=9..]', 'text\n'],
    ['an empty file with a level offset', 'include::part.adoc[leveloffset=+1]', ''],
  ])('are none at all for %s', (_what, directive, part) => {
    const { content, unresolved, sourceMap } = assembleText(`Before\n${directive}\nafter`, { 'part.adoc': part });
    expect(content).toBe('Before\nafter');
    expect(unresolved).toEqual([]);
    expect(sourceMap?.lineToSource).toEqual([{ path: 'main.adoc', sourceLine: 1 }, { path: 'main.adoc', sourceLine: 3 }]);
  });

  it('are those `lines` asks for where a tag is given too, indented as `indent` asks', () => {
    const files = { 'part.rb': 'class App\n  # tag::a[]\n  def hello\n    puts "hi"\n  end\n  # end::a[]\nend\n' };
    expect(assembleText('----\ninclude::part.rb[tag=a,indent=0]\n----', files).content).toBe('----\ndef hello\n  puts "hi"\nend\n----');
    expect(assembleText('----\ninclude::part.rb[tag=a,lines=1]\n----', files).content).toBe('----\nclass App\n----');
  });

  it('leave out front matter where Asciidoctor.js reads the document, and keep it in the PDF', () => {
    const files = { 'part.adoc': '---\nx: 1\n---\ntext\n' };
    const text = 'include::part.adoc[opts=skip-front-matter]';
    expect(assembleText(text, files, { seedAttributes: HTML }).content).toBe('text');
    expect(assembleText(text, files, { seedAttributes: PDF }).content).toBe('---\nx: 1\n---\ntext');
  });

  it('take the values of attributes for what the directive asks for', () => {
    expect(assembleText(':part: b\n\ninclude::part.adoc[tag={part}]', { 'part.adoc': 'a\n// tag::b[]\nb\n// end::b[]\n' }).content).toBe(':part: b\n\nb');
  });

  it('are none for a missing file that may be missing, which is reported all the same', () => {
    const { content, unresolved } = assembleText('Before\ninclude::gone.adoc[opts=optional]\nafter', {});
    expect(content).toBe('Before\nafter');
    expect(unresolved).toEqual([{ from: 'main.adoc', target: 'gone.adoc', reason: 'not-found' }]);
  });

  it('count against the limit as they are, not as the file they come from', () => {
    const files = { 'part.adoc': `// tag::a[]\n${'a'.repeat(100)}\n// end::a[]\n${'b'.repeat(1000)}\n` };
    const text = 'include::part.adoc[tag=a]\n\ninclude::part.adoc[tag=a]\n\ninclude::part.adoc[tag=a]';
    const { content, unresolved } = assembleText(text, files, { maxIncludedCharacters: 250 });
    expect(content).toBe(`${'a'.repeat(100)}\n\n${'a'.repeat(100)}\n\nUnresolved directive in main.adoc - include::part.adoc[]`);
    expect(unresolved).toEqual([{ from: 'main.adoc', target: 'part.adoc', reason: 'limit' }]);
  });

  it('come with the file and the line each of them stands in', () => {
    const files = { 'one.adoc': '== One\n\n----\ncode\n----\n', 'two.adoc': 'x\n// tag::a[]\nText of two.\n// end::a[]\n' };
    const { content, sourceMap } = assembleText('include::one.adoc[]\ninclude::two.adoc[tag=a]\n', files);
    expect(content.split('\n').map((line, index) => [line, sourceMap?.lineToSource[index]])).toEqual([
      ['== One', { path: 'one.adoc', sourceLine: 1 }],
      ['', { path: 'one.adoc', sourceLine: 2 }],
      ['----', { path: 'one.adoc', sourceLine: 3 }],
      ['code', { path: 'one.adoc', sourceLine: 4 }],
      ['----', { path: 'one.adoc', sourceLine: 5 }],
      ['Text of two.', { path: 'two.adoc', sourceLine: 3 }],
      ['', { path: 'main.adoc', sourceLine: 3 }],
    ]);
  });

  it('are known by file, with the line where each file starts, one without a line among them', () => {
    const files = { 'empty.adoc': '', 'outer.adoc': 'include::empty.adoc[]\ninclude::inner.adoc[]\n', 'inner.adoc': 'inner\n', 'other.adoc': 'other' };
    const { files: starts } = assembleText('First\ninclude::outer.adoc[]\ninclude::inner.adoc[]\nifdef::x[]\ninclude::other.adoc[]\nendif::[]\ninclude::gone.adoc[]', files);
    expect([...starts]).toEqual([['main.adoc', 1], ['outer.adoc', 2], ['empty.adoc', 2], ['inner.adoc', 2]]);
    expect(assembleIncludes('gone.adoc', deps({})).files.size).toBe(0);
  });

  it('leave a mark of an encoding below them where it is text', () => {
    const { content } = assembleText('include::empty.adoc[]\n\uFEFFText', { 'empty.adoc': '' });
    expect(content).toBe('\uFEFF\uFEFFText');
    expect(assembleText('\uFEFFText', {}).content).toBe('Text');
  });

  it.each(['----\ncode\n  include::part.adoc[]\n----', 'Before\n include::part.adoc[]\nafter.', 'Before\n\tinclude::part.adoc[]', 'Before\ninclude::part.adoc[]\u00A0'])('are none for a directive with a blank before it, or an odd one behind it, which is text: %j', (text) => {
    expect(assembleText(text, { 'part.adoc': 'part' })).toMatchObject({ content: text, unresolved: [] });
  });

  it('are those of a directive with an odd blank behind it in a table cell, which the PDF shows as text', () => {
    const text = '|===\na|\ninclude::part.adoc[]\u00A0\n|===';
    expect(assembleText(text, { 'part.adoc': 'part' }, { seedAttributes: HTML }).content).toBe('|===\na|\npart\n|===');
    expect(assembleText(text, { 'part.adoc': 'part' }, { seedAttributes: PDF }).content).toBe(text);
  });

  describe('with a level offset', () => {
    const chapter = { 'part.adoc': '== Part\n' };

    it.each([
      ['none', 'Text', ':leveloffset!:'],
      ['that of an entry', ':leveloffset: 2', ':leveloffset: 2'],
      ['0, as an entry sets it', ':leveloffset: 0', ':leveloffset: 0'],
      ['none, once an entry unset it', ':leveloffset: 2\n:leveloffset!:', ':leveloffset!:'],
    ])('return to the offset above: %s', (_what, above, reset) => {
      expect(assembleText(`${above}\n\ninclude::part.adoc[leveloffset=+1]`, chapter).content).toBe(`${above}\n\n${shiftedPart(reset)}`);
    });

    it.each([
      ['a listing', '----', '----'],
      ['an example', '====\n:leveloffset: 1\n', '===='],
      ['a list item', '* item\n+\n--\n:leveloffset: 1\n', '--'],
      ['a table', '|===\na|\n:leveloffset: 1\n', '|==='],
    ])('return in %s to the offset above it, as Asciidoctor reads it to its end first', (_where, open, close) => {
      expect(assembleText(`${open}\ninclude::part.adoc[leveloffset=+1]\n${close}`, chapter).content).toBe(`${open}\n${shiftedPart(':leveloffset!:')}\n${close}`);
    });

    it.each([
      ['a list item, whose text it is', '* item\n:leveloffset: 1\n\nNext.', ':leveloffset!:'],
      ['attributes, which end a term', 'term:: text\n[.lead]\n:leveloffset: 1', ':leveloffset: 1'],
      ['attributes of a block joined to a term', 'term:: text\n+\n[.lead]\n:leveloffset: 1', ':leveloffset!:'],
      ['a listing, which ends a list item', '* item\n\n----\ncode\n----\n:leveloffset: 1', ':leveloffset: 1'],
      ['a rule that looks like an item', '- - -\n:leveloffset: 1', ':leveloffset: 1'],
    ])('return to the offset an entry sets, or not, below %s', (_where, above, reset) => {
      expect(assembleText(`${above}\n\ninclude::part.adoc[leveloffset=+1]`, chapter).content).toBe(`${above}\n\n${shiftedPart(reset)}`);
    });

    it.each([
      ['a block, which returns to the offset above it,', HTML, ':leveloffset!:', ':leveloffset: 1'],
      ['text, below which an entry goes on with it,', PDF, ':leveloffset: 1', ':leveloffset!:'],
    ])('take a line of tildes for %s with the attributes of that render', (_what, seedAttributes, inside, below) => {
      const open = '~~~~\n\n:leveloffset: 1\n\n';
      expect(assembleText(`${open}include::part.adoc[leveloffset=+1]\n\n~~~~`, chapter, { seedAttributes }).content).toBe(`${open}${shiftedPart(inside)}\n\n~~~~`);
      const closed = 'Some text\n~~~~\ntext\n~~~~\n:leveloffset: 1\n\n';
      expect(assembleText(`${closed}include::part.adoc[leveloffset=+1]`, chapter, { seedAttributes }).content).toBe(`${closed}${shiftedPart(below)}`);
    });

    /** An entry sets a level below `above`, and a chapter comes one level lower below it. */
    const levelBelow = (above: string, seedAttributes: ReadonlyMap<string, string>): string => {
      const text = `First.\n\n${above}\n:leveloffset: 1\n\n`;
      const { content } = assembleText(`${text}include::part.adoc[leveloffset=+1]`, chapter, { seedAttributes });
      expect(content.startsWith(text)).toBe(true);
      return content.slice(text.length);
    };

    it.each([
      '* item\n+\n\n', '* item\n+\n\n\n', '* item\n----\ncode\n----', 'term:: text\n[.lead]', 'term:: text\n* item\n[.lead]', 'term::\n[.lead]', '+\n* no item\n[.lead]', "'''", '<<<',
      'image::a.png[]', '  indented\n----\ncode\n----', '[source]\ntext\n----', '[quote]\ntext\n----\ncode\n----', '[verse]\n--\n* item\n--', '|===\n|text\n|===', '* item\n------',
      '[source]\n* item\n------', '[.lead]\nterm:: a\n--------', '  text\n[.lead]\n* item\n------',
    ])('return to that of an entry below %j', (above) => {
      expect(levelBelow(above, HTML)).toBe(shiftedPart(':leveloffset: 1'));
    });

    // The entry is text there, or counts only once the include is read as well.
    it.each([
      '* item\nmore\n[.lead]', '* item\nimage::a.png[]', '* item\n+\n  indented\n[.lead]', '* item\n+\n----\ncode\n----', '. item\nterm:: text\n* nested\n[.lead]', 'term:: text',
      'term:: text\n.Title', '* item', '* item\nmore', '* item\n[.lead]', '* item\n// note\n[.lead]', '* item\n.Title', '* item\nmore\nimage::a.png[]', "* item\n'''", '* item\n+\n+',
      '* item\n+\n  indented', '* item\n\n  indented', '* item\n** nested\n[.lead]', 'term:: text\nmore', 'term:: text\n[.lead]\n* item', 'term:: text\n[.lead]\ntext', 'term::', 'term::\n',
      'term::\n// note', 'term::\nword::', 'term:: text\nword:::', 'term::\n\ntext', 'term::\n  indented', 'text\n+', '+', '+\n// note', '  indented', 'text\nterm::', '= Part\ntext',
      '[source]\n* no item', '[verse]\ntext\n[.lead]', '[literal]\ntext\n+', '[custom]\n* item', '["source",ruby]\ntext\n[.lead]', '|===\na|text', '* item\n[.lead]\n+', '* item\n+',
      '* item\n+\n[.lead]', '* item\n\n+', '* item\n\n. nested\n+', '* item\n- nested\n\n\n+\n.Title', 'term:: text\n[.lead]\n\n* item\n+', 'term::\n\n\ntext\n+', '[quote]\n* item\n+',
      '[verse]\n[custom]\n* item\n+', '[verse]\n--\ntext', '[verse]\n____\n\ntext\n\n', '[quote]\n____\ntext\n\n', '* item\n+\n[verse]\ntext\n+',
    ])('return to none below %j', (above) => {
      expect(levelBelow(above, HTML)).toBe(shiftedPart(':leveloffset!:'));
    });

    it('take an indented line with a line separator in it for a paragraph of the item in the PDF alone', () => {
      const above = '* item\n\n indented\u2028text\n[.lead]';
      expect(levelBelow(above, HTML)).toBe(shiftedPart(':leveloffset: 1'));
      expect(levelBelow(above, PDF)).toBe(shiftedPart(':leveloffset!:'));
    });

    it('return below a styled title to the level of the entry under it, which is its header in the PDF alone', () => {
      const text = '[colophon]\n= Guide\nAda\n:leveloffset: 1\n\ninclude::part.adoc[leveloffset=+1]';
      expect(assembleText(text, chapter, { seedAttributes: HTML }).content.endsWith(':leveloffset!:')).toBe(true);
      expect(assembleText(text, chapter, { seedAttributes: PDF }).content.endsWith(':leveloffset: 1')).toBe(true);
    });

    it.each([
      ['* one', '* two'], ['. one', '. two'], ['<1> one', '<2> two'], ['one:: text', 'two:: text'], ['* out\n** one', '** two'], ['* out\n.. one', '* two'],
    ])('return in the item below %j to the level that one sets', (one, two) => {
      const text = `${one}\n+\n:leveloffset: 1\n\n${two}\n+\n`;
      const isNested = text.startsWith('* out');
      expect(assembleText(`${text}include::part.adoc[leveloffset=+1]`, chapter).content).toBe(`${text}${shiftedPart(isNested && two !== '* two' ? ':leveloffset!:' : ':leveloffset: 1')}`);
    });

    it('go on from the level that a file sets without one of its own', () => {
      const files = { ...chapter, 'level.adoc': ':leveloffset: 1' };
      expect(assembleText('include::level.adoc[]\n\ninclude::part.adoc[leveloffset=+1]', files).content).toBe(`:leveloffset: 1\n\n${shiftedPart(':leveloffset: 1')}`);
    });

    it('return below a table to the level above it, where a cell sets one over two lines', () => {
      const table = '|===\na|\n:leveloffset: 1 \\\n  2\n|===\n\n';
      expect(assembleText(`${table}include::part.adoc[leveloffset=+1]`, chapter).content).toBe(`${table}${shiftedPart(':leveloffset: 0')}`);
    });

    it('return to the level above a value that goes on, whatever level the next file seems to set', () => {
      const files = { ...chapter, 'wrapped.adoc': ':v: a \\\n  b \\', 'level.adoc': ':leveloffset: 1' };
      const text = 'include::wrapped.adoc[]\ninclude::level.adoc[]\n\ninclude::part.adoc[leveloffset=+1]';
      expect(assembleText(text, files).content).toBe(`:v: a \\\n  b \\\n:leveloffset: 1\n\n${shiftedPart(':leveloffset!:')}`);
    });

    it('return below a block to the level above it, where a file seems to set one in there', () => {
      const text = '====\nterm::\ninclude::level.adoc[]\n====\n\ninclude::part.adoc[leveloffset=+1]';
      expect(assembleText(text, { ...chapter, 'level.adoc': ':leveloffset: 1' }).content.endsWith(shiftedPart(':leveloffset: 0'))).toBe(true);
    });

    it('return below a table to the level above it, whatever a cell sets', () => {
      const files = { ...chapter, 'level.adoc': ':leveloffset: 1' };
      const table = '|===\na|\n:leveloffset: 1\n|===\n\n';
      expect(assembleText(`${table}include::part.adoc[leveloffset=+1]`, files).content).toBe(`${table}${shiftedPart(':leveloffset: 0')}`);
      expect(assembleText('|===\na|\ninclude::level.adoc[]\n|===\n\ninclude::part.adoc[leveloffset=+1]', files).content).toBe(`${table}${shiftedPart(':leveloffset: 0')}`);
    });

    it('go on from an offset below 0, which an entry can only lower further', () => {
      const text = ':leveloffset: -1\n\ninclude::part.adoc[leveloffset=-1]\n\ninclude::part.adoc[leveloffset=1]';
      expect(assembleText(text, chapter).content)
        .toBe(':leveloffset: -1\n\n:leveloffset: -1\n\n== Part\n\n:leveloffset: -1\n\n:leveloffset: 1\n\n== Part\n\n:leveloffset: -3');
    });
  });

  describe('below `[comment]`', () => {
    it('end in a line that Asciidoctor drops, as it does not look further for the underline of a title', () => {
      const { content, sourceMap } = assembleText('[comment]\ninclude::part.adoc[]\n----\nText', { 'part.adoc': 'Old\n' });
      expect(content).toBe('[comment]\nOld\nifndef::backend[//]\n----\nText');
      expect(sourceMap?.lineToSource[2]).toEqual({ path: 'main.adoc', sourceLine: 2 });
      expect(assembleText('[comment]\n\n[#a]\ninclude::part.adoc[]\nText', { 'part.adoc': 'Old' }).content).toBe('[comment]\n\n[#a]\nOld\nifndef::backend[//]\nText');
      expect(assembleText('[comment]\nOne\nTwo\ninclude::part.adoc[]\nText', { 'part.adoc': 'Old' }).content).toBe('[comment]\nOne\nTwo\nOld\nText');
    });

    it('show from the first blank line on, below text of the comment', () => {
      const { content } = assembleText('[comment]\nNot needed now.\ninclude::old.adoc[]', { 'old.adoc': 'Old first.\n\nOld second.' });
      expect(content).toBe('[comment]\nNot needed now.\nOld first.\n\nOld second.\nifndef::backend[//]');
    });
  });

  it('end in such a line at the end of the document, where they are blank', () => {
    expect(assembleText('----\ninclude::part.adoc[]\n\n', { 'part.adoc': 'code\n\n' }).content).toBe('----\ncode\n\nifndef::backend[//]\n\n');
    expect(assembleText('----\ninclude::part.adoc[]\n----\n', { 'part.adoc': 'code\n\n' }).content).toBe('----\ncode\n\n----\n');
    expect(assembleText('include::part.adoc[]', { 'part.adoc': '' }).content).toBe('');
  });

  describe('of a hidden file', () => {
    const hide = { showIncludes: false };

    it('return to the level offset below its entries, whatever block it leaves open', () => {
      const files = { 'part.adoc': ':a: 1\n\n----\ncode\n', 'inner.adoc': '== Inner' };
      expect(assembleText('Text\n\ninclude::part.adoc[leveloffset=+1]\n\ninclude::inner.adoc[]\n\n{a}', files, hide).content)
        .toBe('Text\n\n[placeholder part.adoc]\n:a: 1\n:leveloffset!:\n\n[placeholder inner.adoc]\n\n1');
    });

    it('stand between the entries of its level where the level above is below 0, to which one entry does not return', () => {
      const seedAttributes = new Map([['leveloffset', '-1']]);
      expect(assembleText('Text\n\ninclude::part.adoc[leveloffset=1]\n\n=== After', { 'part.adoc': 'text' }, { ...hide, seedAttributes }).content)
        .toBe('Text\n\n[placeholder part.adoc]\n:leveloffset: 1\n:leveloffset: -1\n\n=== After');
    });

    it('are no part of the value of an attribute above it, which ends there', () => {
      const files = { 'part.adoc': 'part' };
      expect(assembleText('Text\n\n:v: a \\\n  b \\  \\\t\ninclude::part.adoc[]\n\n{v}.', files, hide).content)
        .toBe('Text\n\n:v: a \\\n  b\n[placeholder part.adoc]\n\na b.');
      expect(assembleText('Text\n\n:v: a \\\ninclude::part.adoc[]\n\n{v}', files).content).toBe('Text\n\n:v: a \\\npart\n\n{v}');
    });

    it('end a value it leaves open, which would take in the line below the include', () => {
      expect(assembleText('Text\n\ninclude::part.adoc[]\nNext {v}', { 'part.adoc': ':v: a \\\n' }, hide).content)
        .toBe('Text\n\n[placeholder part.adoc]\n:v: a\nNext a');
    });

    it('leave a value as it is that nothing follows', () => {
      expect(assembleText('Text\n\ninclude::part.adoc[]\n\n:v: a \\', { 'part.adoc': 'part' }, hide).content).toBe('Text\n\n[placeholder part.adoc]\n\n:v: a \\');
    });

    it('stop no value at a condition, whose lines the render reads', () => {
      const text = 'Text\n\n:v: a \\\nifdef::x[]\nb\nendif::[]\n\ninclude::part.adoc[]';
      expect(assembleText(text, { 'part.adoc': 'part' }, hide).content).toBe('Text\n\n:v: a \\\nifdef::x[]\nb\nendif::[]\n\n[placeholder part.adoc]');
    });
  });
});
