import {
  definitionSymbols, markedTitleAt, readStructure, setextTitleLevel,
  renderGatingAttributes, RENDER_INTRINSIC_ATTRIBUTES, PDF_RENDER_INTRINSIC_ATTRIBUTES,
} from '../../src';
import { keptValue, MAX_LENGTH_OF_VALUES } from '../../src/attribute-substitution';
import { CountedValues } from '../../src/assembly/counted-values';
import { applyLineAttributes } from '../../src/assembly/line-attributes';
import { applyLevelOffsetEntry } from '../../src/assembly/level-offset';
import { entriesIn, filesFrom, positionsAt, scopesAt, shownValuesIn } from './project';
import { kindsOf, symbolsIn } from '../reader/reading';
import { MAX_INCLUDE_DEPTH, MAX_INCLUDE_EXPANSIONS, MAX_INCLUDED_CHARACTERS } from '../../src/reader/include-selection';

describe('applyLevelOffsetEntry', () => {
  test('a relative +N/-N shifts the current offset', () => {
    expect(applyLevelOffsetEntry(':leveloffset: +2', 1)).toBe(3);
    expect(applyLevelOffsetEntry(':leveloffset: -1', 3)).toBe(2);
  });

  test('an absolute N replaces the current offset', () => {
    expect(applyLevelOffsetEntry(':leveloffset: 4', 1)).toBe(4);
  });

  test('an unset (suffix or prefix) or empty value takes the offset away', () => {
    expect(applyLevelOffsetEntry(':leveloffset!:', 3)).toBe(0);
    expect(applyLevelOffsetEntry(':!leveloffset:', 3)).toBe(0);
    expect(applyLevelOffsetEntry(':leveloffset:', 3)).toBe(0);
  });

  test('a non-`:leveloffset:` line leaves the offset unchanged', () => {
    expect(applyLevelOffsetEntry('== Heading', 3)).toBe(3);
  });

  test('a value that is no number counts as 0: no shift behind a sign, and no offset without one', () => {
    expect(applyLevelOffsetEntry(':leveloffset: +x', 3)).toBe(3);
    expect(applyLevelOffsetEntry(':leveloffset: +', 3)).toBe(3);
    expect(applyLevelOffsetEntry(':leveloffset: two', 3)).toBe(0);
  });
});

test('a value goes on over the next line past a space and a backslash, not where a path ends in one', () => {
  expect(entriesIn(':a: b \\\n  c\n')).toEqual([':a: b \\\n  c']);
  expect(entriesIn(':dir: C:\\temp\\\ntext\n')).toEqual([String.raw`:dir: C:\temp\\`.slice(0, -1)]);
});

/** The lines between two fences, or below one that nothing closes, whose text shows as it is written. */
const sampleLines = (content: string): string[] => content.split('\n').filter((_, index) => kindsOf(content)[index] === 'verbatim');

describe('the lines of a listing', () => {
  test('go on to the end of the document where nothing closes it', () => {
    expect(sampleLines('----\ncode sample\n')).toEqual(['code sample']);
  });

  test('in Markdown fences go on to a bare ``` line', () => {
    expect(sampleLines('====\n```js\nconst teh = 1;\n```ruby\n```\n====\n')).toEqual(['const teh = 1;', '```ruby']);
  });

  test('are none below the underline of a two-line section title', () => {
    expect(sampleLines('Intro.\n\nSee below\n---------\nThe code runs.\n')).toEqual([]);
    expect(sampleLines('Title\n++++++\nText.\n')).toEqual([]);
    expect(sampleLines('----\ncode\n----\nTitle\n-----\nText.\n')).toEqual(['code']);
  });

  test('stand below a fence under a paragraph line, or under one of another length', () => {
    expect(sampleLines('Para\nTitle\n-----\ncode\n-----\n')).toEqual(['code']);
    expect(sampleLines('Title\n-------\ncode\n-------\n')).toEqual(['code']);
  });
});

describe('applyLineAttributes', () => {
  test('applies a set entry, an unset, and an inline `{set:}` in document order', () => {
    const attributes = new CountedValues();
    applyLineAttributes(':author: Ada', attributes);
    expect(attributes.get('author')).toBe('Ada');

    applyLineAttributes('body {set:feature:on} more', attributes);
    expect(attributes.get('feature')).toBe('on');

    applyLineAttributes(':author!:', attributes);
    expect(attributes.has('author')).toBe(false);

    applyLineAttributes(':!feature:', attributes);
    expect(attributes.has('feature')).toBe(false);
  });

  test.each([
    ['pass:[{set:a:1}]', []],
    ['pass:a[{set:a:1}] {set:b:1}', ['a', 'b']],
    ['pass:n[+{set:a:1}+ {set:b:1}]', ['b']],
  ])('leaves out what a passthrough shows as it is, in %j', (line, names) => {
    const attributes = new CountedValues();
    applyLineAttributes(line, attributes);
    expect([...attributes.keys()]).toEqual(names);
  });

  test('sets a value with the mark of a default only where the attribute has none', () => {
    const attributes = new CountedValues([['theme', 'neo']]);
    for (const line of [':theme: base@', ':look: {theme} @', ':look: other@']) applyLineAttributes(line, attributes);
    expect([...attributes]).toEqual([['theme', 'neo'], ['look', 'neo']]);
  });

  test('says which entries do the same as the text of a line, and none for what stays as it is', () => {
    const attributes = new CountedValues([['a', '1']]);
    expect(applyLineAttributes('{set:a:@} {set:A:2} {set:b:3@} {set:a!}', attributes)).toEqual([':a: 2', ':b: 3', ':a!:']);
    expect([...attributes]).toEqual([['b', '3']]);
  });

  test('takes plus signs for monospaced text in the compatibility mode', () => {
    const attributes = new CountedValues([['compat-mode', '']]);
    applyLineAttributes('pass:n[+{set:a:1}+]', attributes);
    expect(attributes.get('a')).toBe('1');
  });
});

const LONG = 'x'.repeat(50_000);

/** What the assembler and the reader make of some entries. */
function valuesOf(lines: readonly string[]): ReadonlyArray<ReadonlyMap<string, string>> {
  const assembled = new CountedValues();
  for (const line of lines) applyLineAttributes(line, assembled);
  return [assembled, readStructure(lines.join('\n'), { file: 'main.adoc' }).attributes];
}

describe('the values of a document', () => {
  test('are kept whole as they are written out, however long a picture in one is', () => {
    const picture = `data:image/png;base64,${'A'.repeat(200_000)}`;
    for (const values of valuesOf([`:logo: ${picture}`, `:name: {empty}${picture}{empty}`])) {
      expect(values.get('logo')).toBe(picture);
      expect(values.get('name')).toBe(picture);
    }
  });

  test('take in what references bring up to a limit, and keep the other references as they are written', () => {
    for (const values of valuesOf([`:long: ${LONG}`, ':once: {long}', ':twice: {long} {long}'])) {
      expect(values.get('once')).toBe(LONG);
      expect(values.get('twice')).toBe(`${LONG} {long}`);
    }
  });

  test('have room together up to a limit, and again once others are gone', () => {
    expect(keptValue('{a}', 'value', MAX_LENGTH_OF_VALUES - 5)).toBe('value');
    expect(keptValue('{a}', 'value', MAX_LENGTH_OF_VALUES - 4)).toBe('{a}');
    const attributes = new CountedValues([['a', 'value'], ['full', 'x'.repeat(MAX_LENGTH_OF_VALUES)]]);
    applyLineAttributes(':b: {a}', attributes);
    expect(attributes.get('b')).toBe('{a}');
    applyLineAttributes(':full!:', attributes);
    applyLineAttributes(':b: {a}', attributes);
    expect(attributes.get('b')).toBe('value');
  });

  test('are counted whatever way they change', () => {
    const values = new CountedValues([['a', 'xx'], ['b', 'yyy']]);
    values.set('a', 'x').set('c', '');
    expect(values.characters).toBe(4);
    expect([values.delete('b'), values.delete('b')]).toEqual([true, false]);
    expect(values.characters).toBe(1);
    values.clear();
    expect([values.characters, values.size]).toEqual([0, 0]);
  });
});

describe('entriesIn', () => {
  test('covers the whole entry — name and value — for every set form', () => {
    const content = ':toc: left\n:toclevels: 3\n:product-name: AsciidoCollab\n';
    expect(entriesIn(content)).toEqual([':toc: left', ':toclevels: 3', ':product-name: AsciidoCollab']);
  });

  test('covers a valueless entry (`:experimental:`) and both unset forms', () => {
    expect(entriesIn(':experimental:\n:sectnums!:\n:!toc:\n')).toEqual([
      ':experimental:',
      ':sectnums!:',
      ':!toc:',
    ]);
  });

  test('covers every `\\`-continuation line of a wrapped value as one span', () => {
    const content = ':description: first part \\\nsecond part\n\nBody.\n';
    expect(entriesIn(content)).toEqual([':description: first part \\\nsecond part']);
  });

  test('excludes an attribute-looking line inside a verbatim block or a `//` comment', () => {
    expect(entriesIn('----\n:toc: left\n----\n')).toEqual([]);
    expect(entriesIn('////\n:toc: left\n////\n')).toEqual([]);
    expect(entriesIn('// :toc: left\n')).toEqual([]);
  });

  test('excludes an INDENTED entry — Asciidoctor recognizes no indented attribute entry', () => {
    expect(entriesIn('  :toc: left\n')).toEqual([]);
  });

  test('excludes a body line that merely contains a colon', () => {
    expect(entriesIn('Note: this line is prose.\nSee section 2: the details.\n')).toEqual([]);
  });

  test('covers entries that set and unset, one below the other', () => {
    const content = ':a: 1\n:b!:\n:c: 3\n';
    expect(entriesIn(content)).toEqual([':a: 1', ':b!:', ':c: 3']);
  });
});

describe('shownValuesIn', () => {
  test('has none for a reference between dollar signs, which show their text as it is', () => {
    expect(shownValuesIn(':c: 1\n\na $$b {c}$$ d $$ {c}').map(({ from }) => from)).toEqual([24]);
  });

  test('resolves a reference to an attribute defined on an earlier line', () => {
    expect(shownValuesIn(':v: 1.2.3\n\nRelease {v}.\n')).toEqual([
      { from: expect.any(Number), to: expect.any(Number), value: '1.2.3' },
    ]);
  });

  test('leaves forward and unknown references unresolved', () => {
    expect(shownValuesIn('See {v}.\n\n:v: 9\n')).toEqual([]);
    expect(shownValuesIn('Use {missing}.\n')).toEqual([]);
  });

  test('does not resolve a definition or reference inside a verbatim block', () => {
    expect(shownValuesIn('----\n:v: hidden\n----\n\n{v}\n')).toEqual([]);
    expect(shownValuesIn(':v: 1\n\n----\n{v}\n----\n')).toEqual([]);
  });

  test('resolves against an inherited seed, case-insensitively', () => {
    const [resolved] = shownValuesIn('{Product}\n', new Map([['product', 'Acme']]));
    expect(resolved.value).toBe('Acme');
  });

  test('resolves an inline `{set:}` in front of a reference on the same line', () => {
    const [resolved] = shownValuesIn('{set:x:on} then {x}\n');
    expect(resolved.value).toBe('on');
  });

  test('knows what a reference in the value of an entry becomes', () => {
    expect(shownValuesIn(':a: 1\n:b: {a}\n')).toEqual([{ from: 10, to: 13, value: '1' }]);
  });
});

describe('definitionSymbols', () => {
  // A heading carrying an explicit `[[intro]]` emits BOTH a section (id `intro`) and an anchor
  // `intro`; a plain heading emits an auto-id section; `:attr:` an attribute.
  const content = '[[intro]]\n== Introduction\n\n== Auto Heading\n\n:attr: val\n';

  test('keeps anchors + auto sections, no attributes, but drops a section an explicit anchor declares', () => {
    const result = definitionSymbols(symbolsIn('', content));
    const names = result.map((symbol) => `${symbol.kind}:${symbol.name}`).toSorted();
    expect(names).toEqual(['anchor:intro', 'section:_auto_heading']);
    // The section named `intro` is the double-report that must be dropped.
    expect(result.some((symbol) => symbol.kind === 'section' && symbol.name === 'intro')).toBe(false);
  });
});

describe('the attributes at positions of one file', () => {
  const content = ':imagesdir: images\n\nimage::a.png[]\n\n:imagesdir: other\n\nimage::b.png[]\n';
  const first = content.indexOf('image::a.png');
  const second = content.indexOf('image::b.png');

  test('gives each position the value defined above it, in the order the positions were asked', () => {
    const [atSecond, atFirst] = scopesAt(content, [second, first], {});
    expect(atFirst.get('imagesdir')).toBe('images');
    expect(atSecond.get('imagesdir')).toBe('other');
  });

  test('starts from the seed, which a definition in the file replaces', () => {
    const [atStart, atFirst] = scopesAt(content, [0, first], { inherited: new Map([['ImagesDir', 'project']]) });
    expect(atStart.get('imagesdir')).toBe('project');
    expect(atFirst.get('imagesdir')).toBe('images');
  });

  test('ignores a definition inside a verbatim block and an unset removes the value', () => {
    const text = '----\n:imagesdir: hidden\n----\n:imagesdir!:\nimage::a.png[]\n';
    const [scope] = scopesAt(text, [text.indexOf('image::')], { inherited: new Map([['imagesdir', 'seeded']]) });
    expect(scope.has('imagesdir')).toBe(false);
    const verbatimOnly = '----\n:imagesdir: hidden\n----\nx\n';
    const [kept] = scopesAt(verbatimOnly, [verbatimOnly.indexOf('x')], { inherited: new Map([['imagesdir', 'seeded']]) });
    expect(kept.get('imagesdir')).toBe('seeded');
  });
});

/** The `imagesdir` in effect at the image of `main.adoc`, following its includes through `files`. */
function scopeAfter(files: Record<string, string>): string | undefined {
  const main = files['main.adoc'];
  const [scope] = scopesAt(main, [main.indexOf('image::x.png')], {
    projectDefaults: new Map([['imagesdir', 'proj']]),
    includes: {
      fileId: 'main.adoc',
      readContent: (id) => files[id] ?? null,
      resolveInclude: (_from, target) => (target in files ? target : null),
      seedAttributes: new Map([['backend-html5', '']]),
    },
  });
  return scope.get('imagesdir');
}

describe('scopesAt', () => {
  // Asciidoctor.js 4.4.0, render option `imagesdir=proj@`, main.adoc `:imagesdir: a`, include of
  // ch.adoc, which holds `image::x.png[]`, `:imagesdir: c`, `image::y.png[]`: the sources are
  // `a/x.png` then `c/y.png`; with no `:imagesdir:` in main.adoc they are `proj/x.png` then `c/y.png`.
  const chapter = 'image::x.png[]\n\n:imagesdir: c\n\nimage::y.png[]\n';
  const positions = [chapter.indexOf('image::x'), chapter.indexOf('image::y')];
  const projectDefaults = new Map([['imagesdir', 'proj']]);

  test('an includer above the include point replaces the project render option', () => {
    const scopes = scopesAt(chapter, positions, {
      projectDefaults,
      inherited: new Map([['imagesdir', 'a']]),
    });
    expect(scopes.map((scope) => scope.get('imagesdir'))).toEqual(['a', 'c']);
  });

  test('the project render option applies where nothing in the document sets the value', () => {
    const scopes = scopesAt(chapter, positions, { projectDefaults });
    expect(scopes.map((scope) => scope.get('imagesdir'))).toEqual(['proj', 'c']);
  });

  test.each([
    // Asciidoctor.js 4.4.0, render option `imagesdir=proj@`, main.adoc then include of ch.adoc holding
    // `image::x.png[]`: the source is the one each case names.
    [':imagesdir!:\n\ninclude::ch.adoc[]\n', undefined],
    ['= T\n:imagesdir!:\n\ninclude::ch.adoc[]\n', undefined],
    ['include::ch.adoc[]\n\n:imagesdir!:\n', 'proj'],
    [':imagesdir!:\n:imagesdir: a\n\ninclude::ch.adoc[]\n', 'a'],
  ])('an includer that holds %j leaves the included image under %s', (main, expected) => {
    const files = new Map([['main.adoc', main], ['ch.adoc', 'image::x.png[]\n']]);
    const { startOf } = filesFrom('main.adoc', (id) => files.get(id) ?? null, (_from, target) => (files.has(target) ? target : null), projectDefaults);
    expect(startOf('ch.adoc')?.get('imagesdir')).toBe(expected);
  });

  describe('with the files the document includes', () => {
    test('a value set by a file included above the position applies', () => {
      expect(scopeAfter({
        'main.adoc': '= T\ninclude::settings.adoc[]\n\nimage::x.png[]\n',
        'settings.adoc': 'include::deeper.adoc[]\n',
        'deeper.adoc': ':imagesdir: images\n',
      })).toBe('images');
    });

    test('a file included below the position does not apply', () => {
      expect(scopeAfter({
        'main.adoc': 'image::x.png[]\n\ninclude::settings.adoc[]\n',
        'settings.adoc': ':imagesdir: images\n',
      })).toBe('proj');
    });

    test('the include target may use an attribute set above it', () => {
      expect(scopeAfter({
        'main.adoc': ':part: settings\ninclude::{part}.adoc[]\n\nimage::x.png[]\n',
        'settings.adoc': ':imagesdir: images\n',
      })).toBe('images');
    });

    test('an include in an inactive conditional region does not apply', () => {
      expect(scopeAfter({
        'main.adoc': 'ifdef::draft[]\ninclude::a.adoc[]\nendif::[]\nifdef::backend-html5[]\ninclude::b.adoc[]\nendif::[]\nimage::x.png[]\n',
        'a.adoc': ':part: a\n:imagesdir: wrong\n',
        'b.adoc': ':imagesdir: {part}images\n',
      })).toBe('{part}images');
    });

    test('an inactive region of an included file contributes nothing', () => {
      expect(scopeAfter({
        'main.adoc': 'include::settings.adoc[]\n\nimage::x.png[]\n',
        'settings.adoc': 'ifdef::print[]\n:imagesdir: print\nendif::[]\n',
      })).toBe('proj');
    });

    test('a region the render leaves out applies inside itself, includes too, and not after its end', () => {
      const main = 'ifdef::backend-pdf[]\ninclude::print.adoc[]\nimage::in.png[]\nendif::[]\nimage::after.png[]\n';
      const files: Record<string, string> = { 'main.adoc': main, 'print.adoc': ':imagesdir: print\n' };
      const scopes = scopesAt(main, [main.indexOf('image::in'), main.indexOf('image::after')], {
        projectDefaults: new Map([['imagesdir', 'proj']]),
        includes: {
          fileId: 'main.adoc',
          readContent: (id) => files[id] ?? null,
          resolveInclude: (_from, target) => (target in files ? target : null),
          seedAttributes: new Map([['backend-html5', '']]),
        },
      });
      expect(scopes.map((scope) => scope.get('imagesdir'))).toEqual(['print', 'proj']);
    });

    test('the file\'s own lines count whatever region holds them', () => {
      expect(scopeAfter({ 'main.adoc': 'ifdef::backend-pdf[]\n:imagesdir: print\n\nimage::x.png[]\nendif::[]\n' })).toBe('print');
    });

    test('regions the render leaves out, nested across an include, leave nothing behind', () => {
      expect(scopeAfter({
        'main.adoc': 'ifdef::backend-pdf[]\ninclude::p.adoc[]\n:imagesdir: mid\nendif::[]\n\nimage::x.png[]\n',
        'p.adoc': ':imagesdir: p\nifdef::print[]\n:imagesdir: q\n:extra: 1\nendif::[]\n',
      })).toBe('proj');
    });

    test('a file included again applies again', () => {
      expect(scopeAfter({
        'main.adoc': 'include::reset.adoc[]\ninclude::two.adoc[]\ninclude::reset.adoc[]\n\nimage::x.png[]\n',
        'reset.adoc': ':imagesdir: images\n',
        'two.adoc': ':imagesdir: two\n',
      })).toBe('images');
    });

    test.each(['tag=intro', 'lines=1..3'])('an include with %s applies only the part it takes', (selector) => {
      expect(scopeAfter({
        'main.adoc': `include::shared.adoc[${selector}]\n\nimage::x.png[]\n`,
        'shared.adoc': '// tag::intro[]\nText.\n// end::intro[]\n:imagesdir: other\n',
      })).toBe('proj');
    });

    test('files that include each other many times over end the walk', () => {
      const files: Record<string, string> = { 'main.adoc': 'include::f0.adoc[]\n\nimage::x.png[]\n' };
      for (let level = 0; level < 30; level += 1) {
        files[`f${level}.adoc`] = `:imagesdir: images\ninclude::f${level + 1}.adoc[]\ninclude::f${level + 1}.adoc[]\n`;
      }
      // The place is behind more files than are read of one document.
      expect(scopeAfter(files)).toBeUndefined();
    });

    test('files that include each other, and an unknown file, end the walk', () => {
      expect(scopeAfter({
        'main.adoc': 'include::gone.adoc[]\n\ninclude::a.adoc[]\n\nimage::x.png[]\n',
        'a.adoc': ':imagesdir: images\ninclude::main.adoc[]\ninclude::a.adoc[]\n',
      })).toBe('images');
    });
  });

  test('names are matched without regard to case', () => {
    const [scope] = scopesAt('image::x.png[]\n', [0], {
      projectDefaults: new Map([['ImagesDir', 'proj']]),
      inherited: new Map([['IMAGESDIR', 'a']]),
    });
    // Asciidoctor puts the icons into the folder of the images, unless something says where they are.
    expect(Object.fromEntries(scope)).toEqual({ imagesdir: 'a', iconsdir: 'a/icons' });
  });
});

test.each([
  ['== One', 'One'], ['##  Two ', 'Two'], ['== Three ==', 'Three'], ['== Four ===', 'Four ==='], ['== ==', '=='], ['== Five==', 'Five=='],
  ['==', null], ['== ', null], ['==One', null], ['Text', null], ['======= Seven', null],
])('the title behind the marker of %j is %j', (line, title) => {
  expect(markedTitleAt(line)).toBe(title);
});

describe('setextTitleLevel', () => {
  test.each([
    ['Title', '=====', 0], ['Title', '-----', 1], ['Title', '~~~~', 2], ['Title', '^^^^^^', 3], ['Title', '+++++', 4],
    ['Hi', '--', 1], ['A', '-', 1], ['(Title)', '-------', 1], ['* item', '------', 1], ['Title ', '-----', 1],
  ])('%j over %j is level %i', (title, underline, level) => {
    expect(setextTitleLevel(title, underline)).toBe(level);
  });

  test.each([
    ['Title', '-------'], ['Title', '---'], ['.Title', '------'], ['// c', '----'], [':a: b', '------'],
    ['[x]', '---'], ['[[id]]', '------'], ['ifdef::x[]', '----------'], ['include::a[]', '------------'],
    ['----', '----'], ['Title', '-=-=-'], ['Title', '#####'], ['', '--'],
  ])('%j over %j is no title', (title, underline) => {
    expect(setextTitleLevel(title, underline)).toBeNull();
  });
});

describe('renderGatingAttributes', () => {
  test('a doctype option moves the flags derived from the doctype', () => {
    const gating = renderGatingAttributes(RENDER_INTRINSIC_ATTRIBUTES, new Map([['doctype', 'book']]));
    expect(gating.get('doctype')).toBe('book');
    expect(gating.has('doctype-book')).toBe(true);
    expect(gating.has('backend-html5-doctype-book')).toBe(true);
    expect(gating.has('basebackend-html-doctype-book')).toBe(true);
    expect(gating.has('doctype-article')).toBe(false);
    expect(gating.has('backend-html5-doctype-article')).toBe(false);
  });

  test('without a doctype option the renderer\'s own flags stay', () => {
    expect(renderGatingAttributes(RENDER_INTRINSIC_ATTRIBUTES, new Map([['print', '']]))).toEqual(
      new Map([...RENDER_INTRINSIC_ATTRIBUTES, ['print', '']]),
    );
  });

  test('an option names the notation of formulas for both renders, and does not replace what the HTML render sets over it', () => {
    const options = new Map([['stem', 'latexmath'], ['showtitle', 'no']]);
    const page = renderGatingAttributes(RENDER_INTRINSIC_ATTRIBUTES, options);
    expect([page.get('stem'), page.get('showtitle')]).toEqual(['latexmath', '']);
    expect(renderGatingAttributes(RENDER_INTRINSIC_ATTRIBUTES, new Map()).get('stem')).toBe('');
    expect(renderGatingAttributes(PDF_RENDER_INTRINSIC_ATTRIBUTES, options).get('stem')).toBe('latexmath');
    expect(renderGatingAttributes(PDF_RENDER_INTRINSIC_ATTRIBUTES, new Map()).has('showtitle')).toBe(false);
  });

  test('a PDF render that no option gives a doctype is gated as the article it renders', () => {
    const gating = renderGatingAttributes(PDF_RENDER_INTRINSIC_ATTRIBUTES, new Map([['print', '']]));
    expect(gating.get('doctype')).toBe('article');
    expect(gating.has('doctype-article')).toBe(true);
    expect(gating.has('backend-pdf-doctype-article')).toBe(true);
    expect(gating.has('basebackend-html-doctype-article')).toBe(true);
    expect(gating.get('print')).toBe('');
  });
});

describe('conditions read what the document itself declares over the render seed', () => {
  const pdfSeed = renderGatingAttributes(PDF_RENDER_INTRINSIC_ATTRIBUTES, new Map([['sectnums', '']]));

  /** The `imagesdir` at the image of `main.adoc`, gated as the PDF render with `sectnums` on. */
  function imagesdirAtImage(files: Record<string, string>): string | undefined {
    const main = files['main.adoc'];
    const [scope] = scopesAt(main, [main.indexOf('image::x.png')], {
      projectDefaults: new Map([['imagesdir', 'proj'], ['sectnums', '']]),
      includes: {
        fileId: 'main.adoc',
        readContent: (id) => files[id] ?? null,
        resolveInclude: (_from, target) => (target in files ? target : null),
        seedAttributes: pdfSeed,
      },
    });
    return scope.get('imagesdir');
  }

  /** The files the include graph reaches from `main.adoc`, gated the same way. */
  function reached(files: Record<string, string>): readonly string[] {
    return filesFrom(
      'main.adoc', (id) => files[id] ?? null, (_from, target) => (target in files ? target : null), pdfSeed,
    ).tree.nodes;
  }

  const doctypeBook = {
    'main.adoc': '= Book\n:doctype: book\n\nifdef::doctype-article[]\ninclude::front.adoc[]\nendif::[]\n\nimage::x.png[]\n',
    'front.adoc': ':imagesdir: art\n',
  };
  const sectnumsOff = {
    'main.adoc': ':sectnums!:\n\nifdef::sectnums[]\ninclude::front.adoc[]\nendif::[]\n\nimage::x.png[]\n',
    'front.adoc': ':imagesdir: art\n',
  };

  test.each([['a header doctype moves the flags derived from it', doctypeBook], ['an unset option is unset', sectnumsOff]])(
    'in a document\'s scopes, %s',
    (_case, files) => {
      expect(imagesdirAtImage(files)).toBe('proj');
    },
  );

  test.each([['a header doctype moves the flags derived from it', doctypeBook], ['an unset option is unset', sectnumsOff]])(
    'in the include graph, %s',
    (_case, files) => {
      expect(reached(files)).toEqual(['main.adoc']);
    },
  );
});

describe('what a region the render skips sets or unsets, in the include graph', () => {
  const htmlSeed = renderGatingAttributes(RENDER_INTRINSIC_ATTRIBUTES, new Map());

  /** What `ch.adoc` inherits in the HTML render's include graph. */
  function inherited(main: string): ReadonlyMap<string, string> | undefined {
    const files: Record<string, string> = { 'main.adoc': main, 'ch.adoc': 'image::a.png[]\n' };
    return filesFrom('main.adoc', (id) => files[id] ?? null, (_from, target) => (target in files ? target : null), htmlSeed).inheritedBy('ch.adoc');
  }

  test('reaches no file included after the region', () => {
    expect(inherited('ifdef::backend-pdf[]\n:imagesdir: pdfimg\n{set:extra:1}\nendif::[]\ninclude::ch.adoc[]\n')).toEqual(new Map());
  });

  test('leaves what was set above the region in place', () => {
    expect(inherited(':imagesdir: web\nifdef::backend-pdf[]\n:imagesdir!:\nendif::[]\ninclude::ch.adoc[]\n')?.get('imagesdir')).toBe('web');
  });
});

describe('positionsAt', () => {
  test('tells which positions the render shows, with or without the files the document includes', () => {
    const main = 'ifdef::backend-pdf[]\nimage::pdf.png[]\nendif::[]\nimage::both.png[]\n';
    const positions = [main.indexOf('image::pdf'), main.indexOf('image::both')];
    const seedAttributes = new Map([['backend-html5', '']]);
    const withIncludes = positionsAt(main, positions, {
      includes: { fileId: 'main.adoc', readContent: () => null, resolveInclude: () => null, seedAttributes },
    });
    expect(withIncludes.map(({ rendered }) => rendered)).toEqual([false, true]);
    expect(positionsAt(main, positions, {}).map(({ rendered }) => rendered)).toEqual([false, true]);
  });
});

describe('positionsAt behind a region the render skips that includes a lot', () => {
  test('still follows the includes the render expands after it', () => {
    // 101 × 100 expansions inside a PDF-only region: more than the render's own limit, none of them rendered.
    const files = new Map([
      ['fan.adoc', 'include::leaf.adoc[]\n'.repeat(100)],
      ['leaf.adoc', 'Text.\n'],
      ['settings.adoc', ':imagesdir: img\n'],
    ]);
    const main = `ifdef::backend-pdf[]\n${'include::fan.adoc[]\n'.repeat(101)}endif::[]\ninclude::settings.adoc[]\n\nimage::x.png[]\n`;
    const [position] = positionsAt(main, [main.indexOf('image::')], {
      includes: {
        fileId: 'main.adoc',
        readContent: (id) => files.get(id) ?? null,
        resolveInclude: (_from, target) => target,
        seedAttributes: new Map([['backend-html5', '']]),
      },
    });
    expect(position.scope.get('imagesdir')).toBe('img');
    expect(position.complete).toBe(true);
  });

  test('is incomplete inside that region, below the include it could not follow', () => {
    const files = new Map([['fan.adoc', 'include::leaf.adoc[]\n'.repeat(100)], ['leaf.adoc', 'Text.\n']]);
    const main = `ifdef::backend-pdf[]\n${'include::fan.adoc[]\n'.repeat(101)}\nimage::inside.png[]\nendif::[]\n`;
    const [position] = positionsAt(main, [main.indexOf('image::inside')], {
      includes: {
        fileId: 'main.adoc',
        readContent: (id) => files.get(id) ?? null,
        resolveInclude: (_from, target) => target,
        seedAttributes: new Map([['backend-html5', '']]),
      },
    });
    expect(position.complete).toBe(false);
  });
});

describe('positionsAt after an included file leaves a skipped region open', () => {
  test('is in the region still, which goes on behind the include', () => {
    const files = new Map([
      ['chapter.adoc', 'ifdef::backend-pdf[]\n:imagesdir: pdf-img\n'],
    ]);
    const main = 'include::chapter.adoc[]\n\nimage::a.png[]\n';
    const [position] = positionsAt(main, [main.indexOf('image::')], {
      includes: {
        fileId: 'main.adoc',
        readContent: (id) => files.get(id) ?? null,
        resolveInclude: (_from, target) => target,
        seedAttributes: new Map([['backend-html5', '']]),
      },
    });
    expect(position.rendered).toBe(false);
  });
});

/**
 * The include graph from `main.adoc`, every target named by its file id.
 *
 * @param files - File id → content.
 * @returns The graph, with whether the render stays within its include limits.
 */
function graphOf(files: Map<string, string>): ReturnType<typeof filesFrom> {
  return filesFrom('main.adoc', (id) => files.get(id) ?? null, (_from, target) => (files.has(target) ? target : null));
}

describe('filesFrom tells whether the render stays within its include limits', () => {

  test('a small project stays within them', () => {
    expect(graphOf(new Map([['main.adoc', 'include::a.adoc[]\ninclude::a.adoc[]\n'], ['a.adoc', 'A\n']])).isWithinLimits).toBe(true);
  });

  test('a part included more often than the render expands does not', () => {
    const main = 'include::p.adoc[]\n'.repeat(MAX_INCLUDE_EXPANSIONS + 1);
    expect(graphOf(new Map([['main.adoc', main], ['p.adoc', 'P\n']])).isWithinLimits).toBe(false);
  });

  test('a part the graph walks once still counts every time it is included, with what it includes', () => {
    // Each of the two hundred includes of `p.adoc` expands it and its fifty includes of `q.adoc`.
    const files = new Map([
      ['main.adoc', 'include::p.adoc[]\n'.repeat(200)],
      ['p.adoc', 'include::q.adoc[]\n'.repeat(50)],
      ['q.adoc', 'Q\n'],
    ]);
    expect(graphOf(files).isWithinLimits).toBe(false);
  });

  test('includes that take more characters between them than the render does not', () => {
    const files = new Map([['main.adoc', 'include::big.adoc[]\n'.repeat(3)], ['big.adoc', 'x'.repeat(MAX_INCLUDED_CHARACTERS / 2)]]);
    expect(graphOf(files).isWithinLimits).toBe(false);
  });

  test('a file a cycle cut short counts in full when another path reaches it', () => {
    // The render reaches `x.adoc` twice, through main and through `b.adoc`, and includes `c.adoc` both
    // times; inside `x.adoc`, `b.adoc` stops at the cycle back to it, which a path from main does not.
    const files = new Map([
      ['main.adoc', 'include::x.adoc[]\ninclude::b.adoc[]\n'],
      ['x.adoc', 'include::b.adoc[]\ninclude::c.adoc[]\n'],
      ['b.adoc', 'include::x.adoc[]\n'],
      ['c.adoc', 'c'.repeat(MAX_INCLUDED_CHARACTERS / 2 + 10)],
    ]);
    expect(graphOf(files).isWithinLimits).toBe(false);
  });

  test('an include the render refuses as a cycle costs nothing', () => {
    // Each file is longer than half the limit, so counting the cycle back to `main.adoc` would pass it.
    const files = new Map([
      ['main.adoc', `include::a.adoc[]\n${'m'.repeat(MAX_INCLUDED_CHARACTERS / 2)}`],
      ['a.adoc', `include::main.adoc[]\n${'a'.repeat(MAX_INCLUDED_CHARACTERS / 2 + 10)}`],
    ]);
    expect(graphOf(files).isWithinLimits).toBe(true);
  });

  test('includes count the part they take, not the whole file', () => {
    const big = `// tag::snippet[]\nputs 1\n// end::snippet[]\n${'x'.repeat(MAX_INCLUDED_CHARACTERS / 2)}\n`;
    const files = new Map([['main.adoc', 'include::big.adoc[tag=snippet]\n'.repeat(3)], ['big.adoc', big]]);
    expect(graphOf(files).isWithinLimits).toBe(true);
  });

  test('includes nested deeper than the render follows are none, as in the render', () => {
    const files = new Map(Array.from({ length: MAX_INCLUDE_DEPTH + 2 }, (_, index) => [
      index === 0 ? 'main.adoc' : `f${String(index)}.adoc`,
      `include::f${String(index + 1)}.adoc[]\n`,
    ]));
    expect(graphOf(files).tree.nodes).toHaveLength(MAX_INCLUDE_DEPTH + 1);
    expect(graphOf(files).isWithinLimits).toBe(true);
  });
});

describe('positionsAt past the characters the render includes', () => {
  test('is not known below an include that is refused for its size', () => {
    const main = 'include::big.adoc[]\ninclude::big.adoc[]\ninclude::dirs.adoc[]\nimage::x.png[]\n';
    const files = new Map([['big.adoc', 'x'.repeat(MAX_INCLUDED_CHARACTERS / 2)], ['dirs.adoc', ':imagesdir: img\n']]);
    const [position] = positionsAt(main, [main.indexOf('image::')], {
      includes: { fileId: 'main.adoc', readContent: (id) => files.get(id) ?? null, resolveInclude: (_from, target) => target },
    });
    expect(position.scope.has('imagesdir')).toBe(false);
    expect(position.complete).toBe(false);
  });
});

/**
 * The files the include graph reaches from a main file that may include `a.adoc`.
 *
 * @param main - The main file's text.
 * @returns The reached file ids, in walk order.
 */
function reachedFrom(main: string): readonly string[] {
  const files = new Map([['main.adoc', main], ['a.adoc', 'A\n']]);
  return filesFrom('main.adoc', (id) => files.get(id) ?? null, (_from, target) => target).tree.nodes;
}

describe('the include graph reads directives where the preprocessor does', () => {

  test('a region a listing block opens gates the include below it', () => {
    expect(reachedFrom('----\nifdef::nope[]\n----\ninclude::a.adoc[]\nendif::[]\n')).toEqual(['main.adoc']);
  });

  test('a directive inside a comment block opens nothing', () => {
    expect(reachedFrom('////\nifdef::nope[]\n////\ninclude::a.adoc[]\n')).toEqual(['main.adoc', 'a.adoc']);
  });
});
