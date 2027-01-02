import { history, undo } from '@codemirror/commands';
import { activeInlineFormats, inlineFormatAt, toggleInlineFormatChange, type InlineFormat } from '@/lib/codemirror/asciidoc-inline-format';
import { asciidocState } from './helpers/asciidoc-test-language';

/** The document and selected text after toggling `format` with the cursor or selection marked by `‸`. */
function toggle(source: string, format: InlineFormat): { doc: string; selected: string } {
  const state = asciidocState(source);
  const change = toggleInlineFormatChange(state, format);
  if (change === null) throw new Error(`toggling ${format} changed nothing in ${source}`);
  const next = state.update(change).state;
  const { from, to } = next.selection.main;
  return { doc: next.doc.toString(), selected: next.sliceDoc(from, to) };
}

function active(source: string): InlineFormat[] {
  return [...activeInlineFormats(asciidocState(source))].toSorted();
}

describe('activeInlineFormats', () => {
  test.each([
    ['bold', 'some *bo‸ld* text'],
    ['bold', 'some **bo‸ld**text'],
    ['italic', 'some _ita‸lic_ text'],
    ['monospace', 'some `co‸de` text'],
    ['monospace', 'x``co‸de``x'],
    ['highlight', 'some #mar‸ked# text'],
    ['highlight', 'some ##mar‸ked## text'],
    ['subscript', 'H~2‸~O'],
    ['superscript', 'E=mc^2‸^'],
    ['subscript', 'H~~2‸~~O'],
    ['subscript', 'x ~ H~2‸~O'],
  ] as const)('finds %s in %s', (format, source) => {
    expect(active(source)).toEqual([format]);
  });

  test.each([
    ['a paragraph continuation line', 'First line\nsecond *bo‸ld* line'],
    ['an example block body', '====\nbody *bo‸ld* text\n===='],
    ['a table cell', '|===\n| a *bo‸ld* | c\n|==='],
    ['a section title', '== Title *bo‸ld*'],
    ['a block title', '.Title *bo‸ld*'],
    ['a list item', '* item *bo‸ld*'],
    ['a checklist item', '* [x] item *bo‸ld*'],
    ['an admonition paragraph', 'NOTE: see *bo‸ld*'],
    ['an indented paragraph continuation line', 'First line\n  second *bo‸ld* line'],
    ['an indented list item text line', '* item\n  more *bo‸ld* text'],
    ['a description-list term', '*Bo‸ld* term:: definition'],
  ])('finds bold on %s', (_where, source) => {
    expect(active(source)).toEqual(['bold']);
  });

  test('finds both styles when one is nested in another', () => {
    expect(active('_*bo‸th*_')).toEqual(['bold', 'italic']);
    expect(active('*_bo‸th_*')).toEqual(['bold', 'italic']);
  });

  test.each([
    ['outside the span', 'some‸ *bold* text'],
    ['right after the closing mark', 'some *bold*‸ text'],
    ['right before the opening mark', 'some ‸*bold* text'],
    ['in a word that is not styled', 'Some*no‸t*bold'],
    ['inside a listing block', '----\n*bo‸ld*\n----'],
    ['inside a comment block', '////\n*bo‸ld*\n////'],
    ['inside a STEM block', '[stem]\n++++\n*x‸*\n++++'],
    ['inside a literal paragraph', 'Intro.\n\n  $ run *x‸*'],
    ['between two issue numbers', 'see issue #12 and‸ #13 today'],
    ['between two home-relative paths', 'cd ~/a and‸ ~/b'],
    ['between two spaced carets', 'x ^ y and‸ ^ z'],
  ])('finds nothing %s', (_where, source) => {
    expect(active(source)).toEqual([]);
  });

  test('does not read a role span as highlight: Asciidoctor renders it as a styled span, not a mark', () => {
    expect(active('a [.role]#te‸xt# b')).toEqual([]);
    expect(active('a[.role]##te‸xt##b')).toEqual([]);
    expect(active('a [#anchor]#te‸xt# b')).toEqual([]);
  });

  test.each([
    ['a comment line', '[.role]#// see *b‸*#'],
    ['an attribute entry', '_:x: see *b‸*_'],
    ['a heading', '_= see *b‸*_'],
  ])('reads the text inside a style as inline text even when it looks like %s', (_what, source) => {
    expect(active(source)).toContain('bold');
  });

  test('finds the styles written inside a role span', () => {
    expect(active('[.role]#a *b‸* c#')).toEqual(['bold']);
    expect(active('a [.role]#te##‸x##t# b')).toEqual(['highlight']);
  });

  test('needs the selection wholly inside the styled text', () => {
    expect(active('some *‸bold‸* text')).toEqual(['bold']);
    expect(active('so‸me *bold‸* text')).toEqual([]);
  });

  test('reports the span with its marker length', () => {
    const state = asciidocState('a **bo‸ld** b');
    expect(inlineFormatAt(state, 'bold')).toEqual({ from: 2, to: 10, markerLength: 2 });
  });
});

describe('toggleInlineFormatChange', () => {
  test('removes the markers around the cursor and keeps the cursor on the same letter', () => {
    const result = toggle('some *bo‸ld* text', 'bold');
    expect(result.doc).toBe('some bold text');
    const state = asciidocState('some *bo‸ld* text');
    const next = state.update(toggleInlineFormatChange(state, 'bold') ?? {}).state;
    expect(next.selection.main.head).toBe(7);
  });

  test('removes both marks of a doubled subscript', () => {
    expect(toggle('H~~‸2‸~~O', 'subscript')).toEqual({ doc: 'H2O', selected: '2' });
  });

  test('removes a role-prefixed bold with its role, which would otherwise show as text', () => {
    expect(toggle('a [.role]*‸x‸* b', 'bold')).toEqual({ doc: 'a x b', selected: 'x' });
    expect(toggle('a[.role]**‸x‸**b', 'bold')).toEqual({ doc: 'axb', selected: 'x' });
    expect(toggle('a[.role]~‸x‸~b', 'subscript')).toEqual({ doc: 'axb', selected: 'x' });
    expect(toggle('a[.role]^‸x‸^b', 'superscript')).toEqual({ doc: 'axb', selected: 'x' });
  });

  test('removes a highlight already written inside a role span, keeping the span', () => {
    expect(toggle('a [.role]#te##‸x‸##t# b', 'highlight')).toEqual({ doc: 'a [.role]#text# b', selected: 'x' });
  });

  // Any mark written there would pair with the span's own `#`, or with another `##` on the line.
  test.each([
    ['in the middle of a role span', 'a [.role]#te‸xt# b'],
    ['over text in a role span', 'a [.role]#te‸x‸t# b'],
    ['at the start of a role span', 'a [.role]#‸text# b'],
    ['at the end of a role span', 'a [.role]#text‸# b'],
    ['over the whole text of a role span', 'a [.role]#‸text‸# b'],
    ['over a role span’s marks and text', 'a [.role]‸#text#‸ b'],
    ['over a whole role span', 'a ‸[.role]#text#‸ b'],
    ['in a role span’s attribute list', 'a [.ro‸le]#text# b'],
    ['right after a role span', 'a [.role]#text#‸ b'],
    ['inside an unconstrained role span', 'a[.role]##te‸xt##b'],
    ['inside a role span nested in an unconstrained one', '[.a]##x [.b]#y ‸z# w##'],
    ['inside a role span after a lone ##', 'x ## y [.role]#te‸xt#'],
    ['over a bold that holds a role span', '‸a *b [.r]#c# d*‸ e'],
    ['from inside a role span to the next line', 'a [.role]#te‸xt# b\nne‸xt'],
    ['from a list marker over a role span', '‸* [.role]#x#‸ b'],
  ])('writes no highlight %s', (_where, source) => {
    expect(toggleInlineFormatChange(asciidocState(source), 'highlight')).toBeNull();
  });

  test('still removes other styles inside a role span, and the role stays', () => {
    expect(toggle('[.role]#a *b‸* c#', 'bold').doc).toBe('[.role]#a b c#');
  });

  test('leaves text between two lone marks alone and wraps at the cursor instead', () => {
    expect(toggle('see issue #12 and‸ #13 today', 'highlight').doc).toBe('see issue #12 and#highlight# #13 today');
    expect(toggle('cd ~/a and‸ ~/b', 'subscript').doc).toBe('cd ~/a and~sub~ ~/b');
  });

  test('removes unconstrained markers and keeps a selection on the same text', () => {
    expect(toggle('a ##‸mark‸## b', 'highlight')).toEqual({ doc: 'a mark b', selected: 'mark' });
  });

  test('removes only the style asked for when two are nested', () => {
    expect(toggle('_*bo‸th*_', 'bold').doc).toBe('_both_');
    expect(toggle('_*bo‸th*_', 'italic').doc).toBe('*both*');
  });

  test('wraps a selection that is not styled, selecting the wrapped text', () => {
    expect(toggle('some ‸word‸ here', 'bold')).toEqual({ doc: 'some *word* here', selected: 'word' });
  });

  test('inserts a selected placeholder at a bare cursor', () => {
    expect(toggle('a ‸b', 'superscript')).toEqual({ doc: 'a ^sup^b', selected: 'sup' });
    expect(toggle('‸', 'monospace')).toEqual({ doc: '`code`', selected: 'code' });
  });

  test('wraps inside a listing block, where markup is literal', () => {
    expect(toggle('----\n*bo‸ld*\n----', 'bold').doc).toBe('----\n*bo*bold*ld*\n----');
  });
});

describe('two codes with straight quotes in them', () => {
  test.each([
    ['Use `"x" i‸n s` or `s == "x"` now', 'Use "x" in s or `s == "x"` now'],
    ['Use `"x" in s` or `s =‸= "x"` now', 'Use `"x" in s` or s == "x" now'],
    ["Use `'a' i‸n s` or `s == 'a'` now", "Use 'a' in s or `s == 'a'` now"],
  ])('the marks of one go together in %s', (source, without) => {
    expect(toggle(source, 'monospace').doc).toBe(without);
  });

  test('the text between them is no code', () => {
    expect(active('Use `"x" in s` o‸r `s == "x"` now')).toEqual([]);
  });
});

test.each([
  ['superscript', 'Text^<<note,see the no‸te>>^ more'],
  ['subscript', 'a~link:x[b ‸c]~'],
] as const)('a %s holds no blank, also none in the words of a link', (_format, source) => {
  expect(active(source)).toEqual([]);
});

describe('at the edge of curved quotes', () => {
  test.each(['"`_Mo‸by Dick_`"', "'`_Mo‸by Dick_`'", '"`#Mo‸by#`"', '"``Mo‸by``"'])('the marks of %s are text', (source) => {
    expect(active(source)).toEqual([]);
  });

  test.each([
    ['bold', '"`*Mo‸by*`"'],
    ['italic', '"`__Mo‸by__`"'],
    ['italic', '"`(_Mo‸by_)`"'],
    ['italic', '"`of _Mo‸by_`"'],
    ['highlight', '"`[.r]#Mo‸by#`"'],
  ] as const)('%s is found in %s', (format, source) => {
    expect(active(source)).toEqual([format]);
  });
});

describe('a selection of a styled text with its marks', () => {
  it('counts as inside the style, so the toggle removes the marks', () => {
    expect(active('a ‸*bold*‸ b')).toContain('bold');
    expect(toggle('a ‸*bold*‸ b', 'bold').doc).toBe('a bold b');
  });

  it('counts at the start of the line after a closed listing block, which is no longer verbatim', () => {
    expect(active('----\ncode\n----\n‸*bold*‸ text')).toContain('bold');
    expect(toggle('----\ncode\n----\n‸*bold*‸ text', 'bold').doc).toBe('----\ncode\n----\nbold text');
  });
});

describe('the words of a link and the like', () => {
  const PLACES = [
    ['a link', 'link:x.html[a ', ' c]'],
    ['a web address', 'https://a.org[a ', ' c]'],
    ['a link whose words start with a quotation', 'link:x.html["a" b ', ' c]'],
    ['a link with an open quote', 'link:x.html["a ', ' c]'],
    ['an email link with quoted words', 'mailto:me@a.org["a, ', ' c",Subject]'],
    ['an email link', 'mailto:me@a.org[a ', ' c,Subject]'],
    ['a link with quoted words', 'link:x.html["a ', ', c",role=x]'],
    ['a cross-reference macro', 'xref:a[a ', ' c]'],
    ['a cross-reference', '<<a,a ', ' c>>'],
    ['a footnote', 'Text.footnote:[a ', ' c]'],
    ['a visible index term', 'See ((a ', ' c)) now'],
    ['an index term macro', 'See indexterm2:[a ', ' c] now'],
    ['the text of an anchor', 'See [[id,a ', ' c]]now'],
    ['the text of an anchor macro', 'See anchor:id[a ', ' c] now'],
    ['a link in curved quotes', '"`link:x[a ', ' c]`"'],
    ['double curved quotes', 'See "`a ', ' c`" now'],
    ['single curved quotes', "See '`a ", " c`' now"],
    ['a link in a style', '_see link:x.html[a ', ' c] now_'],
    ['a link in a table cell', '|===\n|see link:x.html[a ', ' c]\n|==='],
  ] as const;

  test.each(PLACES)('a style in %s is found and removed', (_where, before, after) => {
    for (const [format, mark] of [['bold', '*'], ['monospace', '`'], ['highlight', '#'], ['subscript', '~'], ['superscript', '^']] as const) {
      expect(active(`${before}${mark}bo‸ld${mark}${after}`)).toContain(format);
      expect(toggle(`${before}${mark}bo‸ld${mark}${after}`, format).doc).toBe(`${before}bold${after}`);
    }
  });

  test.each([
    ['https://a.org[10^‸6^]', 'https://a.org[106]'],
    ['link:x.html[^bo‸ld^]', 'link:x.html[bold]'],
    ['link:x.html[10^‸6^^]', 'link:x.html[106^]'],
    ['link:x.html[10^‸6^,role=x]', 'link:x.html[106,role=x]'],
    ['link:x.html["10^‸6^^",role=x]', 'link:x.html["106^",role=x]'],
  ])('a superscript at the end of a link is found in %s', (source, without) => {
    expect(active(source)).toEqual(['superscript']);
    expect(toggle(source, 'superscript').doc).toBe(without);
  });

  describe('with the same style around them', () => {
    test.each([
      ['a link', 'link:x[a ', ' c]'],
      ['a cross-reference', '<<x,a ', ' c>>'],
      ['a footnote', 'footnote:[a ', ' c]'],
      ['an index term', '((a ', ' c))'],
      ['curved quotes', '"`a ', ' c`"'],
    ])('only the marks in %s go, or only those around it', (_where, before, after) => {
      for (const [format, mark] of [['bold', '*'], ['highlight', '#'], ['italic', '_']] as const) {
        const both = (text: string, inner: string) => `${mark}${text} ${before}${mark}${inner}${mark}${after} d${mark}`;
        expect(toggle(both('b', 'bo‸ld'), format).doc).toBe(`${mark}b ${before}bold${after} d${mark}`);
        expect(toggle(both('‸b', 'bold'), format).doc).toBe(`b ${before}${mark}bold${mark}${after} d`);
      }
    });

    test.each([
      ['a web address', 'https://a.org[a *bo‸ld* c] now*', 'https://a.org[a bold c] now*'],
      ['a footnote with an id', 'footnoteref:[q,a *bo‸ld* c] now*', 'footnoteref:[q,a bold c] now*'],
      ['a cross-reference', '<<x,a *bo‸ld* c>> now*', '<<x,a bold c>> now*'],
      ['curved quotes', '"`a *bo‸ld* c`" now*', '"`a bold c`" now*'],
      ['an index term', '((a *bo‸ld* c)) now*', '((a bold c)) now*'],
    ])('with nothing before %s', (_where, source, without) => {
      for (const [format, mark] of [['bold', '*'], ['italic', '_'], ['highlight', '#']] as const) {
        const written = (text: string) => mark + text.replaceAll('*', mark);
        expect(toggle(written(source), format).doc).toBe(written(without));
      }
    });

    test('only what follows the first mark goes when no mark after the link closes it', () => {
      expect(toggle('*‸b link:x[a *bold* c] d', 'bold').doc).toBe('b link:x[a *bold c] d');
      expect(toggle('*b link:x[a *bo‸ld* c] d', 'bold').doc).toBe('*b link:x[a bold c] d');
    });

    test('what Asciidoctor leaves plain behind the link has no style', () => {
      expect(active('*b link:x[a *bold* c‸] d*')).toEqual([]);
      expect(active('*b link:x[a *bold* c] d‸*')).toEqual([]);
    });

    test('also with two links, and with another style between', () => {
      expect(toggle('*b link:x[a *c* d] link:y[e *f‸* g] h*', 'bold').doc).toBe('*b link:x[a *c* d] link:y[e f g] h*');
      expect(toggle('*b _i link:x[a _j_ *b‸old* c] d_ e*', 'bold').doc).toBe('*b _i link:x[a _j_ bold c] d_ e*');
    });

    test('the role inside a link stays, whatever is around the link', () => {
      expect(active('#b link:x[a [.role]#te‸xt# c] d#')).toEqual(['highlight']);
      expect(toggle('#b link:x[a [.role]#te‸xt# c] d#', 'highlight').doc).toBe('b link:x[a [.role]#text# c] d');
      expect(toggleInlineFormatChange(asciidocState('*b link:x[a [.role]#te‸xt# *c* d] e*'), 'highlight')).toBeNull();
    });
  });

  test('italic is found and removed there too', () => {
    expect(active('link:x.html[a _bo‸ld_ c]')).toEqual(['italic']);
    expect(toggle('link:x.html[a _bo‸ld_ c]', 'italic').doc).toBe('link:x.html[a bold c]');
  });

  test('a style that is the whole text is found, and one around the link as well', () => {
    expect(active('https://a.org[*bo‸ld*]')).toEqual(['bold']);
    expect(active('_see link:x.html[a *bo‸ld* c]_')).toEqual(['bold', 'italic']);
  });

  test('what the link does not show has no style', () => {
    expect(active('link:x*y‸*z.html[words]')).toEqual([]);
    expect(active('link:x.html[words,role=*b‸*]')).toEqual([]);
    expect(active('[[i*d‸*]]words')).toEqual([]);
    expect(active('link:x.html["words,role=*b‸*]')).toEqual([]);
  });

  test('words without the style get it', () => {
    expect(toggle('link:x.html[a ‸bold‸ c]', 'bold')).toEqual({ doc: 'link:x.html[a *bold* c]', selected: 'bold' });
  });

  test('a role in the words of a link does not end them', () => {
    expect(active('link:x.html[a [.role]#text# *bo‸ld* c]')).toEqual(['bold']);
    const highlighted = asciidocState('link:x.html[a [.role]#te‸xt# c]');
    expect(toggleInlineFormatChange(highlighted, 'highlight')).toBeNull();
  });

  test.each([
    ['bold', 'link:x.html[a [.red]*bo‸ld* c]', 'link:x.html[a bold c]'],
    ['italic', 'link:x.html[a [.red]_bo‸ld_ c]', 'link:x.html[a bold c]'],
    ['monospace', 'link:x.html[a [.red]`bo‸ld` c]', 'link:x.html[a bold c]'],
    ['bold', 'Text.footnote:[a [.red]*bo‸ld* c]', 'Text.footnote:[a bold c]'],
    ['bold', '*b link:x.html[a [.red]*bo‸ld* c] d*', '*b link:x.html[a bold c] d*'],
  ] as const)('the role goes with the marks of %s in %s', (format, source, without) => {
    expect(toggle(source, format).doc).toBe(without);
  });

  test.each([
    ['link:x["a" *bo‸ld* = c]'],
    ['link:x["a" role=*bo‸ld*]'],
    ['link:x["a" [.r]*bo‸ld*]'],
    ['link:x[a, b [.r]*bo‸ld*]'],
    ['mailto:a@b.c["a" *bo‸ld*,c]'],
  ])('what Asciidoctor reads as an attribute in %s has no style', (source) => {
    expect(active(source)).toEqual([]);
  });

  test.each([
    ['link:x["a *bo‸ld* = c]', 'link:x["a bold = c]'],
    [String.raw`link:x["a \"q\" *bo‸ld*" role=y]`, String.raw`link:x["a \"q\" bold" role=y]`],
  ])('the words of %s go on after a quotation mark that ends nothing', (source, without) => {
    expect(toggle(source, 'bold').doc).toBe(without);
  });

  test('no highlight is written at a role span in the words', () => {
    const state = asciidocState('<<a,a [.role]#te‸xt# c>>');
    expect(toggleInlineFormatChange(state, 'highlight')).toBeNull();
  });
});

test.each([
  ['bold', 'link:x.html[a *bo‸ld* c]'],
  ['bold', 'link:x.html[a ‸bold‸ c]'],
] as const)('one undo takes back a change of %s in %s', (format, source) => {
  const state = asciidocState(source, history());
  const change = toggleInlineFormatChange(state, format);
  if (change === null) throw new Error('nothing changed');
  let after = state.update(change).state;
  undo({ state: after, dispatch: (transaction) => { after = transaction.state; } });
  expect(after.doc.toString()).toBe(state.doc.toString());
});

describe('a second press takes away what the first one wrote', () => {
  test.each([
    ['monospace', 'in a cell that starts with a dot', '|===\n|‸.gitignore‸ |Ignored files\n|===', '|===\n|`.gitignore` |Ignored files\n|==='],
    ['bold', 'on a further line that starts with a dot', 'First line\n‸.NET‸ is next', 'First line\n*.NET* is next'],
    ['bold', 'in an item that starts with a dot', '* ‸.gitignore‸ lists files', '* *.gitignore* lists files'],
    ['bold', 'in a title that starts with a dot', '== ‸.NET‸ Core', '== *.NET* Core'],
    ['bold', 'on a further line that looks like an item', 'First line\n‸- one‸ two', 'First line\n*- one* two'],
    ['bold', 'in a paragraph with a star of its own', '*Prices may vary\nand ‸shipping‸ is extra', '*Prices may vary\nand *shipping* is extra'],
    ['italic', 'in curved quotes over two lines', '"`‸Hello‸\nto you`"', '"`_Hello_\nto you`"'],
    ['monospace', 'in a quoted cell of delimited data', ',===\n"‸word‸",b\n,===', ',===\n"`word`",b\n,==='],
    ['bold', 'over two cells', '|===\n|a ‸b |c‸ d\n|===', '|===\n|a *b |c* d\n|==='],
    ['superscript', 'right after a link', 'see link:a.html[the notes]‸2‸', 'see link:a.html[the notes]^2^'],
    ['subscript', 'around a superscript with a role', 'x [.red]‸^2^‸', 'x [.red]~^2^~'],
  ] as const)('%s %s', (format, _where, source, written) => {
    const first = asciidocState(source);
    const pressed = first.update(toggleInlineFormatChange(first, format) ?? {}).state;
    expect(pressed.doc.toString()).toBe(written);
    expect(pressed.update(toggleInlineFormatChange(pressed, format) ?? {}).state.doc.toString()).toBe(first.doc.toString());
  });
});

describe('an item with several stars that holds bold text', () => {
  test.each([
    ['* a\n** See ‸Save‸ and **Open**', '* a\n** See *Save* and **Open**'],
    ['* a\n** Press **Sa‸ve** now', '* a\n** Press Save now'],
    ['* a\n*** Press **Sa‸ve** now', '* a\n*** Press Save now'],
    ['* a\n** [x] Press **Sa‸ve** now', '* a\n** [x] Press Save now'],
    ['- a\n** Press **Sa‸ve** now', '- a\n** Press Save now'],
    ['|===\na|** Press **Sa‸ve** now\n|===', '|===\na|** Press Save now\n|==='],
    ['**\tPress **Sa‸ve** now', '**\tPress Save now'],
    ['[cols="1,a"]\n,===\nx,"* one\n** Press **Sa‸ve** now"\n,===', '[cols="1,a"]\n,===\nx,"* one\n** Press Save now"\n,==='],
  ])('keeps its marker when bold is pressed in %j', (source, expected) => {
    expect(toggle(source, 'bold').doc).toBe(expected);
  });

  test.each([
    ['an item', '** see [.red]#a **b** ‸c‸#'],
    ['a Markdown title', '## [.red]##‸Title‸##'],
    ['a later line', 'see [.red]#a\nb ‸c‸ d#'],
    ['the second of two texts', '* ‸one\n** see [.red]#a **b** c‸#'],
  ])('finds the role span in %s, where highlight would end it', (_what, source) => {
    expect(toggleInlineFormatChange(asciidocState(source), 'highlight')).toBeNull();
  });
});

describe('the author and revision lines', () => {
  test.each([
    ['= Guide\nThis is *impor‸tant* text', '= Guide\nThis is important text'],
    ['= Guide\nJane Doe\nv1, *dr‸aft*', '= Guide\nJane Doe\nv1, draft'],
  ])('loses the style around the cursor in %j', (source, expected) => {
    expect(toggle(source, 'bold').doc).toBe(expected);
  });
});

describe('a superscript behind brackets', () => {
  test.each([
    ['see image:my photo.png[the photo]^2‸^ x', 'see image:my photo.png[the photo]2 x'],
    ['see xref:my file.adoc[the file]^2‸^ x', 'see xref:my file.adoc[the file]2 x'],
    ['https://a.org/[the page]^2‸^', 'https://a.org/[the page]2'],
    ['Note:[.red]^2‸^ x', 'Note:2 x'],
    ['E=mc[.red]^2‸^', 'E=mc2'],
  ])('takes a role with it, but not the words of a macro: %j', (source, expected) => {
    expect(toggle(source, 'superscript').doc).toBe(expected);
  });
});

describe('the quoted words of a link', () => {
  test('have no code at their edge, where the quotation marks make the backticks text', () => {
    expect(active('link:x["a `wo‸rd`",role=r]')).toEqual([]);
    expect(active('link:x["`wo‸rd` a",role=r]')).toEqual([]);
    expect(active('link:x["a `wo‸rd` b",role=r]')).toEqual(['monospace']);
  });

  test('have bold at their edge', () => {
    expect(active('link:x["a *wo‸rd*",role=r]')).toEqual(['bold']);
  });

  test('may be in curved quotes', () => {
    expect(active('link:x["`a *wo‸rd*`",role=r]')).toEqual(['bold']);
  });
});

describe('a style that ends in the words of a link, with the same style later in the text', () => {
  test.each([
    ['bold', '‸https://a.org[the manual‸] before *starting* the pump.'],
    ['bold', 'Read ‸<<install,the guide‸>> and press *Start* now.'],
    ['italic', 'See ‸link:a.html[the page‸] and _then_ go.'],
    ['bold', 'A ‸pump ((valve‸)) needs *oil* daily.'],
    ['bold', 'A ‸note.footnote:[See‸ it.] Then *go*.'],
    ['bold', 'Read ‸link:a.html[an _old_ page‸] and *then* go.'],
  ] as const)('is removed by the second press of %s in %j', (format, source) => {
    const first = asciidocState(source);
    const pressed = first.update(toggleInlineFormatChange(first, format) ?? {}).state;
    expect([...activeInlineFormats(pressed)]).toEqual([format]);
    expect(pressed.update(toggleInlineFormatChange(pressed, format) ?? {}).state.doc.toString()).toBe(first.doc.toString());
  });

  test('still keeps the pair that is in the words, also when that is in another style', () => {
    expect(toggle('*se‸e link:x[a *bold* c] now*', 'bold').doc).toBe('see link:x[a *bold* c] now');
    expect(toggle('*se‸e link:x[a _b *bold*_ c] now*', 'bold').doc).toBe('see link:x[a _b *bold*_ c] now');
  });
});

test.each([
  '[source,subs="+quotes"]\n----\nfoo [.red]#b‸ar#\n----',
  ':warn: see [.red]#a ‸text‸ b# now\n\n{warn}',
])('a highlight that would break a role span is not written where the tree has no text: %j', (source) => {
  expect(toggleInlineFormatChange(asciidocState(source), 'highlight')).toBeNull();
});

test('code at the end of quoted link words is code before the mark that opens a new window', () => {
  expect(active('link:https://a.org["Run `np‸mci`^",role=ext]')).toEqual(['monospace']);
  expect(active('link:https://a.org["`np‸mci`^",role=ext]')).toEqual([]);
});
