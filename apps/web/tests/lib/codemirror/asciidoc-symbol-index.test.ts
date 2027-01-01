import { makeIncludeResolver, type ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import { inOneGo } from '@/lib/steps';
import { ReadingStore } from '@/lib/codemirror/reading-store';
import { indexOf } from './helpers/index-of';
import { valueAt } from './helpers/value-at';

const FILES: Record<string, { path: string; content: string }> = {
  main: {
    path: 'main.adoc',
    content: '= Book\n:author: Ada\n\n[[overview]]\n== Overview\n\ninclude::chapter1.adoc[]\n',
  },
  chapter1: {
    path: 'chapter1.adoc',
    content: '[[intro]]\n== Chapter One\n\nSee <<overview>>.\n\ninclude::../escape.adoc[]\n',
  },
};
const PATH_TO_ID: Record<string, string> = { 'main.adoc': 'main', 'chapter1.adoc': 'chapter1' };

const getContent = (id: string) => FILES[id]?.content ?? null;
const getMainContentOnly = (id: string) => (id === 'main' ? FILES.main.content : null);
const pathOf = (id: string) => FILES[id]?.path ?? null;
const resolveInclude = makeIncludeResolver(
  (id) => FILES[id]?.path ?? null,
  (path) => PATH_TO_ID[path] ?? null,
);

/** The value an attribute has at the start of a line of a file, or below its last one. */
function valueIn(index: ProjectSymbolIndex, file: string, name: string, line?: number): string | null {
  const content = index.getContent(file) ?? '';
  return valueAt(index.book, { file, content }, line ?? content.split('\n').length, name);
}

const childOf = makeIncludeResolver(
  (id) => ({ m: 'm.adoc', c: 'c.adoc' })[id] ?? null,
  (path) => ({ 'm.adoc': 'm', 'c.adoc': 'c' })[path] ?? null,
);

describe('buildProjectSymbolIndex', () => {
  test('aggregates symbols across the include tree', () => {
    const index = indexOf('main', getContent, resolveInclude);
    expect(index.files.files.toSorted()).toEqual(['chapter1', 'main']);
    expect(index.symbols.some((s) => s.name === 'overview')).toBe(true);
    expect(index.symbols.some((s) => s.name === 'intro')).toBe(true);
  });

  test('holds every name and place of a file with 200,000 of each', () => {
    const content = Array.from({ length: 200_000 }, (_, index) => `[[a${index}]]{a}`).join('\n');
    const index = indexOf('main', (id) => (id === 'main' ? content : null), resolveInclude);
    expect(index.resolveXref('a199999')).toMatchObject({ kind: 'anchor' });
    expect(inOneGo(index.book.attributesInSteps({ file: 'main', content }))).toHaveLength(200_000);
  });

  test('has no title of a table row that the page drops, as no link leads there', () => {
    const index = indexOf('main', (id) => (id === 'main' ? '= Book\n\n== Above\n\n[cols=2*]\n|===\n|a |b\n\na|\n== Dropped\n|===\n' : null), resolveInclude);
    expect(index.symbols.flatMap(({ kind, name }) => (kind === 'section' ? [name] : []))).toEqual(['_above']);
  });

  test('resolves a cross-file xref through the index', () => {
    const index = indexOf('main', getContent, resolveInclude);
    // chapter1 references <<overview>> which is defined in main.
    expect(index.resolveXref('overview')).not.toBe('unresolved');
    expect(index.resolveXref('does-not-exist')).toBe('unresolved');
  });

  test('resolves an xref to a heading that a conditional holds on its line', () => {
    const content = ':draft:\n\nSee <<_draft_notes>>.\n\nifdef::draft[== Draft notes]\n';
    const index = indexOf('main', (id) => (id === 'main' ? content : null), resolveInclude);
    expect(index.resolveXref('_draft_notes')).toMatchObject({ kind: 'section', range: { from: content.indexOf('== Draft') } });
  });

  test('resolves an attribute reference to its definition; unknown ⇒ unresolved', () => {
    const index = indexOf('main', getContent, resolveInclude);
    // main defines `:author: Ada`.
    expect(index.resolveAttribute('author')).not.toBe('unresolved');
    expect(index.resolveAttribute('nope')).toBe('unresolved');
  });

  test('offsetOf returns the accumulated level offset for a file', () => {
    const index = indexOf('main', getContent, resolveInclude);
    expect(index.book.offsetOf('chapter1')).toBe(0);
  });

  test('offsetOf keeps what it read, so a repeated call does not re-walk the include tree (hot-path perf)', () => {
    let reads = 0;
    const countingGetContent = (id: string) => {
      reads += 1;
      return FILES[id]?.content ?? null;
    };
    const index = indexOf('main', countingGetContent, resolveInclude);
    const first = index.book.offsetOf('chapter1');
    const readsAfterFirst = reads;
    const second = index.book.offsetOf('chapter1');
    expect(second).toBe(first);
    // The second call is served from the per-index cache — it re-reads no file content. Called on
    // every editor render, an unmemoized full-tree walk here is O(files × bytes) of main-thread work.
    expect(reads).toBe(readsAfterFirst);
  });

  test('a child starts with what the parent defines above its include; the root has no such start', () => {
    const index = indexOf('main', getContent, resolveInclude);
    // main defines `:author: Ada` before `include::chapter1.adoc[]`.
    expect(index.book.startOf('chapter1')?.text.get('author')).toBe('Ada');
    expect(index.book.startOf('main')).toBeNull();
    expect(index.book.startOf('unknown')).toBeNull();
  });

  test('a value a child starts with has its own references replaced', () => {
    const files: Record<string, string> = { m: ':first: Jane\n:full: {first} Doe\ninclude::c.adoc[]\n', c: '= C\n' };
    const index = indexOf('m', (id) => files[id] ?? null, childOf);
    expect(index.book.startOf('c')?.text.get('full')).toBe('Jane Doe');
    expect(valueIn(index, 'c', 'full')).toBe('Jane Doe');
  });

  test('what a file defines wins over what it starts with', () => {
    const files: Record<string, string> = { m: ':v: parent\ninclude::c.adoc[]\n', c: ':v: child\n' };
    const index = indexOf('m', (id) => files[id] ?? null, childOf);
    expect(index.book.startOf('c')?.parser.get('v')).toBe('parent');
    expect(valueIn(index, 'c', 'v')).toBe('child');
  });

  test('a default a file sets in a conditional on one line gives way to what the file starts from', () => {
    const files: Record<string, string> = {
      m: ':name: book\n\ninclude::c.adoc[]\n',
      c: ':folder: web\nifdef::backend-pdf[:folder: print]\nifndef::name[:name: ch]\nifndef::other[:other: ch]\nifndef::option[:option: ch]\nifndef::backend-html5[:print: yes]\n',
    };
    const index = indexOf('m', (id) => files[id] ?? null, childOf, 'm', () => null, new Map([['option', 'set']]));
    expect(['name', 'folder', 'other', 'option', 'print'].map((name) => valueIn(index, 'c', name))).toEqual(['book', 'web', 'ch', 'set', null]);
    expect(index.names).toEqual(new Set(['name', 'folder', 'other', 'option', 'print']));
    expect(index.resolveAttribute('print')).not.toBe('unresolved');
  });

  test.each([
    ['ifndef::name[:name: ch]\nifdef::backend-pdf[]\nifndef::name[:name: pdf]\nendif::[]\n', 'ch', 'ch'],
    [':name: a\nifdef::backend-pdf[:name: b]\nifdef::backend-html5[]\nifdef::name[:name: c]\nendif::[]', 'c', 'b'],
    [':name: a\nifdef::backend-pdf[:name!:]', 'a', undefined],
    ['ifndef::version[:version: 1]\nifdef::backend-pdf[:print: , print]\n:name: Guide {version}{print}\n', 'Guide 1{print}', 'Guide 1, print'],
  ])('a conditional on one line counts in the render that reads it: %j', (content, html, pdf) => {
    const index = indexOf('m', () => content, () => null);
    expect(valueIn(index, 'm', 'name')).toBe(html);
    expect(inOneGo(index.book.pdfInSteps()).header.get('name')).toBe(pdf);
  });

  test('an attribute below a listing opened once per output is known', () => {
    const content = 'ifdef::backend-html5[]\n[source,ruby]\n----\nendif::[]\nifdef::backend-pdf[]\n[source]\n----\nendif::[]\nputs 1\n----\n\n:name: a\nifndef::other[:other: b]\n';
    expect(indexOf('m', () => content, () => null).names).toEqual(new Set(['name', 'other']));
  });

  test('what stands below a listing opened once per output is known to the files that refer to it', () => {
    const files = new Map([
      ['main.adoc', 'ifdef::backend-pdf[]\n[[pdf]]\n[source]\n----\n<<skipped>>\nendif::[]\nifndef::backend-pdf[]\n[source,ruby]\n----\nendif::[]\n<<shown>>\n----\n\n[[real]]\n== Real\n\n<<_part>>\n\ninclude::c.adoc[]\n'],
      ['c.adoc', '== Part\n\nSee <<real>> and <<pdf>>.\n'],
    ]);
    const index = indexOf('main.adoc', (id) => files.get(id) ?? null, (_from, target) => target);
    const targets = ['_part', 'real', 'pdf'];
    expect(targets.filter((target) => index.resolveXref(target) === 'unresolved')).toEqual([]);
    const real = index.symbols.find(({ kind, name }) => kind === 'anchor' && name === 'real');
    expect(files.get('main.adoc')?.slice(real?.range.from, real?.range.to)).toContain('[[real]]');
  });

  test('an open block whose comment style the render skips defines its anchors', () => {
    const content = 'ifdef::draft[]\n[comment]\nendif::[]\n--\n[[in]]Text\n--\n';
    const index = indexOf('m', () => content, () => null);
    expect(index.symbols.map(({ name }) => name)).toEqual(['in']);
  });

  test('a comment that an attribute of an included file switches on defines nothing', () => {
    const fence = 'ifdef::draft[]\n////\nendif::[]\n';
    const files = new Map([
      ['main.adoc', `include::attributes.adoc[]\n\n${fence}\n[[hidden]]\n== Hidden\n\n${fence}\n[[after]]\n== After\n`],
      ['attributes.adoc', ':draft:\n'],
    ]);
    const anchors = () => indexOf('main.adoc', (id) => files.get(id) ?? null, (_from, target) => target)
      .symbols.filter(({ kind }) => kind === 'anchor').map(({ name }) => name);
    expect(anchors()).toEqual(['after']);
    files.set('attributes.adoc', ':final:\n');
    expect(anchors()).toEqual(['hidden', 'after']);
  });

  test('a name is known below the line that unsets it, but not where nothing sets it', () => {
    const index = indexOf('m', () => 'ifndef::draft[:draft: yes]\nText\n\n:draft!:\n:beta!:\n', () => null);
    expect(index.names).toEqual(new Set(['draft']));
    expect(valueIn(index, 'm', 'draft')).toBeNull();
  });

  test('an inline `{set:}` and a counter define an attribute as an entry does', () => {
    const index = indexOf('m', () => '{set:basedir:src/main}\nBuilt in {basedir}, {counter:Build}.\n', () => null);
    expect(index.names).toEqual(new Set(['basedir', 'build']));
    expect(valueAt(index.book, { file: 'm', content: `${index.getContent('m')}` }, 3, 'basedir', true)).toBe('src/main');
    expect(index.resolveAttribute('basedir')).not.toBe('unresolved');
  });

  test('a child finds a `{set:}` of its parent', () => {
    const files: Record<string, string> = { m: '{set:env:prod}\n\ninclude::c.adoc[]\n', c: '= C\nMode {env}.\n' };
    const index = indexOf('m', (id) => files[id] ?? null, childOf);
    expect(index.book.startOf('c')?.text.get('env')).toBe('prod');
  });

  test('a name an included file defines is known, also above it, where it has no value yet', () => {
    const files: Record<string, string> = { m: 'Running {edition} edition.\n\ninclude::c.adoc[]\n', c: ':Edition: Pro\n' };
    const index = indexOf('m', (id) => files[id] ?? null, childOf);
    expect(index.names).toEqual(new Set(['edition']));
    expect(valueIn(index, 'm', 'edition', 1)).toBeNull();
    expect(valueIn(index, 'm', 'edition')).toBe('Pro');
  });

  test('skips files whose content is unavailable when aggregating', () => {
    // The include graph lists chapter1 as a node, but getContent only returns
    // content for main, exercising the `content === null` continue branch.
    const index = indexOf('main', getMainContentOnly, resolveInclude);
    expect(index.files.files).toContain('chapter1');
    expect(index.symbols.every((s) => s.fileId === 'main')).toBe(true);
  });

  test('records an out-of-sandbox include as unresolved (Constitution IX)', () => {
    const index = indexOf('main', getContent, resolveInclude);
    // chapter1 includes ../escape.adoc which escapes the project root.
    expect(index.files.missing.some(({ file, target }) => file === 'chapter1' && target === '../escape.adoc')).toBe(true);
  });

  test('falls back to the open file when no main file (current-file scope)', () => {
    const index = indexOf('chapter1', getContent, resolveInclude);
    expect(index.files.files).toEqual(['chapter1']);
    expect(index.symbols.some((s) => s.name === 'intro')).toBe(true);
  });
});

describe('go-to-definition locators', () => {
  test('pathOf maps a file id to its project-relative path; unknown ⇒ null', () => {
    const index = indexOf('main', getContent, resolveInclude, 'main', pathOf);
    expect(index.pathOf('chapter1')).toBe('chapter1.adoc');
    expect(index.pathOf('ghost')).toBeNull();
  });

  test('pathOf returns null when no path resolver is supplied', () => {
    const index = indexOf('main', getContent, resolveInclude);
    expect(index.pathOf('chapter1')).toBeNull();
  });

  test('lineOf converts a character offset to a 1-based line within the file', () => {
    const index = indexOf('main', getContent, resolveInclude, 'main', pathOf);
    // chapter1.adoc: '[[intro]]\n== Chapter One\n...': the '== Chapter One' heading starts on line 2.
    const heading = index.symbols.find((s) => s.kind === 'section' && s.fileId === 'chapter1');
    expect(heading).toBeDefined();
    expect(index.lineOf('chapter1', heading!.range.from)).toBe(2);
  });

  test('lineOf returns 1 when the file content is unavailable', () => {
    const index = indexOf('main', getContent, resolveInclude, 'main', pathOf);
    expect(index.lineOf('ghost', 0)).toBe(1);
  });

  test('hands back a file’s raw text, and null for a file it cannot read', () => {
    // Consumers that re-parse a file (heading levels, include tracing) read it through the index
    // rather than holding their own reader, so the two never disagree about what a file contains.
    const index = indexOf('main', getContent, resolveInclude, 'main', pathOf);
    expect(index.getContent('chapter1')).toBe(FILES.chapter1.content);
    expect(index.getContent('ghost')).toBeNull();
  });

  test('resolves an include target through the same sandboxed resolver the walk used', () => {
    const index = indexOf('main', getContent, resolveInclude, 'main', pathOf);
    expect(index.resolveInclude('main', 'chapter1.adoc')).toBe('chapter1');
    expect(index.resolveInclude('main', '../secret.adoc')).toBeNull();
  });
});

describe('makeIncludeResolver (Constitution IX sandbox)', () => {
  test('resolves a sibling include to its file id', () => {
    expect(resolveInclude('main', 'chapter1.adoc')).toBe('chapter1');
  });
  test('rejects traversal escaping the root', () => {
    expect(resolveInclude('main', '../secret.adoc')).toBeNull();
  });
  test('rejects remote targets', () => {
    expect(resolveInclude('main', 'https://evil.example/x.adoc')).toBeNull();
  });
  test('returns null when the referencing file has no known path', () => {
    expect(resolveInclude('ghost', 'chapter1.adoc')).toBeNull();
  });
});

describe('the attributes on a line of the project', () => {
  test('an imagesdir set by a file included in the header applies to the images below it', () => {
    const files: Record<string, string> = { main: '= T\ninclude::chapter1.adoc[]\n\nimage::x.png[]\n', chapter1: ':imagesdir: images\n' };
    const index = indexOf('main', (id) => files[id] ?? null, resolveInclude, 'main', pathOf);

    expect(valueIn(index, 'main', 'imagesdir', 4)).toBe('images');
  });

  test('decides the include tree, the inherited attributes and offsets with the project\'s render options', () => {
    const files: Record<string, string> = {
      main: 'ifeval::["{doctype}" == "book"]\n:imagesdir: book-img\n:leveloffset: +1\ninclude::chapter1.adoc[]\nendif::[]\n',
      chapter1: 'image::x.png[]\n',
    };
    const options = new Map([['doctype', 'book']]);
    const index = indexOf('main', (id) => files[id] ?? null, resolveInclude, 'main', pathOf, options);

    expect(index.files.files).toEqual(['main', 'chapter1']);
    expect(index.book.startOf('chapter1')?.text.get('imagesdir')).toBe('book-img');
    expect(index.book.offsetOf('chapter1')).toBe(1);
    expect(index.book.startOfBook.get('doctype')).toBe('book');
  });

  test.each(['stem', 'showtitle'])('indexes a chapter the HTML preview includes because it sets %s', (name) => {
    const files: Record<string, string> = {
      main: `:flavor: dark\nifdef::${name}[]\ninclude::chapter1.adoc[leveloffset=+1]\nendif::[]\n`,
      chapter1: '== One\n',
    };
    const index = indexOf('main', (id) => files[id] ?? null, resolveInclude, 'main', pathOf);

    expect(index.files.files).toEqual(['main', 'chapter1']);
    expect(index.book.startOf('chapter1')?.text.get('flavor')).toBe('dark');
    expect(index.book.offsetOf('chapter1')).toBe(1);
    expect(index.book.startOfBook.has(name)).toBe(true);
    expect(index.book.startOf('chapter1')?.parser.has(name)).toBe(true);
  });

  test('starts a file\'s regions from what it inherits, with the render options its includers unset hidden', () => {
    const files: Record<string, string> = { main: ':draft!:\n:flavor: dark\ninclude::chapter1.adoc[]\n', chapter1: '== One\n' };
    const options = new Map([['draft', ''], ['doctype', 'book']]);
    const index = indexOf('main', (id) => files[id] ?? null, resolveInclude, 'main', pathOf, options);

    const start = index.book.startOf('chapter1')?.parser;
    expect(['draft', 'flavor', 'doctype-book', 'backend-html5'].map((name) => start?.get(name))).toEqual([undefined, 'dark', '', '']);
  });

  test('the PDF render takes its own conditional branches', () => {
    const files: Record<string, string> = {
      main: 'ifdef::backend-html5[]\n:imagesdir: web\nendif::[]\nifdef::backend-pdf[]\ninclude::chapter1.adoc[]\nendif::[]\n\nimage::x.png[]\n',
      chapter1: ':imagesdir: print\n',
    };
    const index = indexOf('main', (id) => files[id] ?? null, resolveInclude, 'main', pathOf);

    expect(valueIn(index, 'main', 'imagesdir', 8)).toBe('web');
    expect(inOneGo(index.book.pdfInSteps()).pictures).toEqual([{ target: 'x.png', folders: ['print'] }]);
  });

  test('a file included only under a render option inherits what its includer sets', () => {
    const files: Record<string, string> = {
      main: ':imagesdir: images\n\nifeval::["{doctype}" == "book"]\ninclude::chapter1.adoc[]\nendif::[]\n',
      chapter1: 'image::x.png[]\n',
    };
    const options = new Map([['doctype', 'book']]);
    const index = indexOf('main', (id) => files[id] ?? null, resolveInclude, 'main', pathOf, options);

    expect(valueIn(index, 'chapter1', 'imagesdir', 1)).toBe('images');
  });

  test('a file only the PDF render includes inherits what its includer sets', () => {
    const files: Record<string, string> = {
      main: ':imagesdir: images\n\nifdef::backend-pdf[]\ninclude::chapter1.adoc[]\nendif::[]\n',
      chapter1: 'image::x.png[]\n',
    };
    const index = indexOf('main', (id) => files[id] ?? null, resolveInclude, 'main', pathOf);

    expect(valueIn(index, 'chapter1', 'imagesdir', 1)).toBe('images');
    expect(inOneGo(index.book.pdfInSteps()).pictures).toEqual([{ target: 'x.png', folders: ['images'] }]);
  });

  test('an imagesdir the main file unsets above the include unsets the project render option too', () => {
    // Asciidoctor.js 4.4.0 with the render option `imagesdir=proj@` renders the chapter's
    // `image::x.png[]` as `src="x.png"` when main.adoc unsets imagesdir above the include.
    const files: Record<string, string> = { main: ':imagesdir!:\n\ninclude::chapter1.adoc[]\n', chapter1: 'image::x.png[]\n' };
    const index = indexOf(
      'main',
      (id) => files[id] ?? null,
      resolveInclude,
      'main',
      pathOf,
      new Map([['imagesdir', 'proj']]),
    );

    expect(valueIn(index, 'chapter1', 'imagesdir', 1)).toBeNull();
  });
});

describe('a file the document only shows in a listing', () => {
  const files: Record<string, string> = {
    main: '= T\n:dir: src\n\n----\ninclude::sample.adoc[]\ninclude::Code.java[tag=a]\n----\n',
    sample: ':own: 1\n\n[[fig]]\n== Sample\n\nSee <<nowhere>> and {unknown}.\n\ninclude::{dir}/part.adoc[]\n',
    Code: '// tag::a[]\n:own: 2\nString s = "{name} <<id>>";\n// end::a[]\n',
    part: '== Part\n',
    notes: 'include::src/part.adoc[]\n',
  };
  const ids: Record<string, string> = { 'sample.adoc': 'sample', 'Code.java': 'Code', 'src/part.adoc': 'part' };
  const index = indexOf('main', (id) => files[id] ?? null, (_from, target) => ids[target] ?? null, 'main', (id) => `${id}.x`);

  test('is named for every render but one it is part of', () => {
    expect(inOneGo(index.book.pdfInSteps()).verbatimPaths).toEqual(['sample.x', 'part.x', 'Code.x']);
    expect(inOneGo(index.documentOf('notes').pdfInSteps()).verbatimPaths).toEqual([]);
    expect(index.documentOf('main')).toBe(index.book);
    expect(index.documentOf('notes')).toBe(index.documentOf('notes'));
  });

  test('is named when only the HTML render shows it, unless the other includes it as part of the document', () => {
    const conditional: Record<string, string> = {
      main: 'ifdef::backend-html5[]\n----\ninclude::code[]\ninclude::part[]\n----\nendif::[]\nifdef::backend-pdf[]\ninclude::part[]\nendif::[]\n',
      code: 'x\n',
      part: 'y\n',
    };
    const both = indexOf('main', (id) => conditional[id] ?? null, (_from, target) => target, 'main', (id) => id);
    expect(inOneGo(both.book.pdfInSteps()).verbatimPaths).toEqual(['code']);
  });

  test('is in the tree with what it includes, but defines nothing', () => {
    expect(index.files.files).toEqual(['main', 'sample', 'part', 'Code']);
    expect([...index.files.examples]).toEqual(['sample', 'part', 'Code']);
    expect(index.symbols.filter((symbol) => symbol.fileId !== 'main')).toEqual([]);
    expect(index.names).toEqual(new Set(['dir']));
    expect(index.book.startOf('sample')).toBeNull();
    // The level of the project holds in it, as in a document of its own.
    expect(index.book.offsetOf('sample')).toBeNull();
  });
});

/** How often a file of a book is asked for until it is indexed, and once more after an edit in one of its chapters. */
function questionsFor(count: number, chapter: (index: number) => string): { readonly opening: number; readonly edit: number } {
  const files: Record<string, string> = { main: Array.from({ length: count }, (_, index) => `include::c${index}[]`).join('\n\n') };
  for (let index = 0; index < count; index++) files[`c${index}`] = chapter(index);
  let asked = 0;
  const store = new ReadingStore();
  const build = () => {
    asked = 0;
    const { symbols } = indexOf('main', (id) => { asked++; return files[id] ?? null; }, (_from, target) => { asked++; return target; }, 'c0', (id) => id, new Map(), store);
    expect(new Set(symbols.map(({ fileId }) => fileId)).size).toBe(count);
    return asked;
  };
  const opening = build();
  files.c0 = `${files.c0}\n\nMore.`;
  return { opening, edit: build() };
}

describe('a book of many files', () => {
  test.each([
    ['plain chapters', (index: number) => `== Part ${index}\n\nText {product}.`],
    ['chapters that set attributes', (index: number) => `:name: ${index}\n\n== Part {name}\n\nText {name}.`],
    ['chapters with conditions', (index: number) => `:name: ${index}\n\nifdef::draft[]\n== Draft\nendif::[]\n\n== Part {name}`],
  ])('is indexed with as many questions for each file however many it has: %s', (_what, chapter) => {
    const [few, many] = [questionsFor(20, chapter), questionsFor(80, chapter)];
    expect(many.opening / 80).toBeLessThan((few.opening / 20) * 1.25);
    expect(many.edit / 80).toBeLessThan((few.edit / 20) * 1.25);
  });
});

/** A book with a title for each edition, which only that edition has, and one within it that takes another condition. */
function bookOfEditions(count: number, preface: string): string {
  const editions = Array.from({ length: count }, (_, index) => {
    const outer = index === count - 1 ? 'last' : 'edition';
    const inner = index === count - 2 ? 'last' : 'details';
    const details = `ifdef::part${index % 5}[]\n[[${inner}]]\n=== Details\n\nendif::[]`;
    return `ifdef::edition${index}[]\n[[${outer}]]\n== Edition ${index}\n\n${details}\nendif::[]\n`;
  });
  return ['= Book', '', preface, '', ...editions].join('\n');
}

/** Indexes a book of which nothing matters but its texts. */
const indexBook = (files: Readonly<Record<string, string>>, store?: ReadingStore): ProjectSymbolIndex =>
  indexOf('main', (id) => files[id] ?? null, (_from, target) => (target in files ? target : null), 'main', (id) => id, new Map(), store);

describe('the order of what a project defines', () => {
  test('is that of the files in the document, and within a file that of the lines', () => {
    const index = indexBook({
      main: '= Book\n\n[[top]]\n== Top\n\n:late: 1\n\ninclude::z.adoc[]\n\ninclude::a.adoc[]\n\nifdef::draft[]\n== Draft\nendif::[]\n\n== End',
      'z.adoc': '== Zebra\n\n:zebra: 1',
      'a.adoc': ':ape: 1\n\n== Ape',
    });
    expect(index.symbols.map(({ fileId, name }) => `${fileId} ${name}`)).toEqual([
      'main top', 'main top', 'main late', 'main _draft', 'main _end',
      'z.adoc _zebra', 'z.adoc zebra',
      'a.adoc ape', 'a.adoc _ape',
    ]);
  });

  // How many there are decides where the text falls into the pieces that are read again.
  test.each([80, 82])('is the same after each edit as in a new index, so that a name that stands twice leads to the same place: %d editions', (count) => {
    const store = new ReadingStore();
    for (const preface of ['One.', 'One two.', 'One two.\n\nThree.', ':edition3:', 'Four.']) {
      const main = bookOfEditions(count, preface);
      const [kept, fresh] = [indexBook({ main }, store), indexBook({ main })];
      expect(kept.symbols).toEqual(fresh.symbols);
      expect(kept.resolveXref('last')).toEqual(fresh.resolveXref('last'));
      expect(kept.resolveXref('last')).toMatchObject({ kind: 'anchor', range: { from: main.indexOf('[[last]]') } });
    }
  });
});
