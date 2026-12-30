import { namesOfHeadings } from '../../src/reader/heading-names';
import { read } from './reading';

/** The attributes the titles below use. */
const HEADER = ':v: Val ue\n:two-words: x-y_z\n:pt: pass:[a_b]';

/** The id of a title in a document with some more entries in its header; empty where the render gives none. */
const idOf = (title: string, ...entries: readonly string[]): string => namesOfHeadings(read([HEADER, ...entries, '', `== ${title}`, '', 'T.'].join('\n'), { attributes: { embedded: '' } }))[0].names.at(0) ?? '';

/** What Asciidoctor gives. */
const IDS: ReadonlyArray<readonly [title: string, id: string]> = [
  ['Intro', '_intro'], ["What's new?", '_whats_new'], ['Über Größe', '_über_größe'], ['日本語 の', '_日本語_の'], ['x/y-z.q', '_xy_z_q'], ['A & B', '_a_b'], ['C++ and C++', '_c_and_c'],
  ['v1.2', '_v1_2'], ['a.b-c_d', '_a_b_c_d'], ['  spaces   in  it', '_spaces_in_it'], ['-- step 1.', '_step_1'], ['-', ''], ['Notes --', '_notes'], ['a -- b', '_ab'], ['a--b', '_ab'],
  ['a...b', '_ab'], ['(C) (R) (TM)', ''], ['-> => <- <=', ''], ["it's 'q'", '_its_q'], ['*bold* **x**y', '_bold_xy'], ['_em_ __e__f', '_em_ef'], ['`code` ``c``d', '_code_cd'],
  ['#mark# ##m##n', '_mark_mn'], ['^sup^ ~sub~', '_sup_sub'], ['"`curly`" \'`one`\'', '_curly_one'], ['\\*x* \\_y_ \\`z`', '_x_y_z'], ['[.r]#role# [#idd]#t#', '_role_t'],
  ['{v} {empty}{plus}', '_val_ue'], ['{nope} {two-words}', '_nope_x_y_z'], [String.raw`\{v}`, '_v'], ['&amp; &#167; &#x2014; &nbsp;', ''], ['<b>', '_b'], ['a<b>c</b>', '_abcb'],
  ['<b a="x">t</b>', '_b_axtb'], ['+a_b+ ++<i>++ +++<u>+++', '_a_b_i'], ['$$a_b$$', '_a_b'], ['pass:[<u>x</u>] pass:q[*b*]', '_x_b'], ['stem:[x^2] latexmath:[a]', '_x2_a'],
  ['`+a_b+`', '_a_b'], ['[x-]+a_b+', '_a_b'], ['https://a.b/c[Site]', '_site'], ['https://a.b/c', '_httpsa_bc'], ['<https://a.b/c>', '_httpsa_bc'], ['link:u.html[Here]', '_here'],
  ['link:u.html[a, b]', '_a_b'], ['link:u.html[a=b]', '_u_html'], ['link:u.html[]', '_u_html'], ['link:++u v++[]', '_u_v'], ['mailto:a@b.c[M]', '_m'], ['a@b.org', '_ab_org'],
  ['xref:z[Text]', '_text'], ['xref:a.adoc[]', '_a_html'], ['xref:a.adoc#k[T, u]', '_t_u'], ['<<z,Txt>>', '_txt'], ['<<a.adoc#k>>', '_a_html'], ['<<#z,>>', '_z'], ['image:i.png[Alt]', ''],
  ['image:pic-one_two.png[]', ''], ['image:i.png[alt=A b,title=x]', ''], ['icon:x-y_z[]', '_x_y_z'], ['icon:heart[alt=q r]', '_q_r'], ['((v))', '_v'], ['((idx)) (((a,b)))', '_idx'],
  ['indexterm:[q] indexterm2:[w]', '_w'], ['footnote:[note]', '_1'], ['footnote:[a] footnote:[b]', '_1_2'], ['footnoteref:[k,t]', '_1'], ['kbd:[Ctrl+C] btn:[OK]', '_kbdctrlc_btnok'],
  ['menu:File[Save]', '_menufilesave'], ['menu:File[A > B]', '_menufilea_b'], ['[[in]]Text', '_text'], ['a [[in,L]] b', '_a_b'], ['anchor:an[L] x', '_x'], [String.raw`a\_b_`, '_a_b'],
  ['*a* _b_', '_a_b'], [String.raw`\pass:[a]`, '_passa'], [String.raw`\https://a.b`, '_httpsa_b'], ['100% 50 €', '_100_50'], ['ß İ ı ﬁ ² ½', '_ß_i_ı_ﬁ_²_½'], ['👍 emoji', '_emoji'],
  ['a\u{A0}b\u{200B}c', '_abc'], ['{counter:c} {counter:c}', '_1_2'], ['{set:z:1}x', '_x'], ['{sp}a', '_a'], ['image:i.png[Alt]**x**y<<a.adoc#k>>footnote:q[r]', '_xya_htmlfootnoteq_altr'],
  ['a </t> b', '_a_t_b'], ['[x]', '_x'], ['x[y]', '_xy'], [String.raw`x\+y`, '_xy'], [String.raw`a \-- b`, '_a_b'], ['a [quoted] ```x```', '_a_quoted_x'], ['[.a]``b`` c', '_b_c'],
  ['<<z>> x', '_z_x'], ['<<#z>>', '_z'], ['<<a/b.adoc#>>', '_ab_html'], ['<<a.adoc#k,T>>', '_t'], ['xref:a.adoc#[]', '_a_html'], ['xref:#z[]', '_z'], ['xref:a.pdf[]', '_a_pdf'],
  ['xref:a.b/c[]', '_a_bc'], ['<<a b>>', '_a_b'], [String.raw`\<<z>>`, '_z'], [String.raw`\link:u[a]`, '_linkua'], [String.raw`\footnote:[a] b`, '_footnotea_b'],
  [String.raw`\((a)) b`, '_a_b'], [String.raw`\(((a))) b`, '_a_b'], ['(((a))) b', '_b'], ['((a >> b)) c', '_a_c'], ['((a &> b)) c', '_a_c'], ['https://a.b.', '_httpsa_b'],
  ['(https://a.b);', '_httpsa_b'], ['https://a.b:', '_httpsa_b'], ['link:https://a.b[c]', '_c'], ['link:https://a.b', '_linkhttpsa_b'], ['"https://a.b"', '_httpsa_b'], ['https://', '_https'],
  ['kbd:[]', '_kbd'], [String.raw`\kbd:[a]`, '_kbda'], ['menu:File[]', '_menufile'], [String.raw`\menu:File[a]`, '_menufilea'], ['"File > Save"', '_file_save'],
  [String.raw`\"File > Save"`, '_file_save'], ['"File"', '_file'], ['menu:&[a]', '_menua'], ['menu:View[Zoom, In]', '_menuviewzoom_in'], ['[[a', '_a'], ['anchor:a', '_anchora'],
  ['anchor:a b[c]', '_anchora_bc'], [String.raw`\[[a]] b`, '_a_b'], [String.raw`\anchor:a[] b`, '_anchora_b'], ['[[a, ]] b', '_b'], ['footnote:[]', '_footnote'], ['footnote:[a', '_footnotea'],
  ['footnoteref:[]', '_footnoteref'], ['image:[a]', '_imagea'], ['image:a.png', '_imagea_png'], [String.raw`\image:a.png[] b`, '_imagea_png_b'], ['icon:pic.svg[]', '_pic'],
  ['link:u<b>v[a]', '_a'], ['image:a/b_c.png[]x', '_x'], ['mailto:a@b.c[M,s,t]', '_m'], [String.raw`\+++a+++`, '_a'], [String.raw`\\++a_b_++`, '_a_b'], ['+++[+a]', '_a'],
  ['+[x-]`a`+', '_x_a'], ['[x-]`a_b_`', '_a_b'], ['[subs]+a+', '_a'], ['pass:c,q[<*b*>]', '_b'], ['pass:a[{v}]', '_val_ue'], ['{pt}', '_a_b'], ['a<', '_a'], ['<>b', '_b'], ['a > b', '_a_b'],
  [String.raw`-> \->`, ''], [String.raw`\(C) a`, '_c_a'], [String.raw`\...`, ''], ["a`'b", '_ab'], ['=> <=', ''], ['&lt;b&gt;', '_b'], ['&zz', '_zz'], ['a &amp;amp; b', '_a_amp_b'],
  ['***a***', '_a'], ['__a__ _b', '_a_b'], ['*a', '_a'], ['[r]*a* b', '_a_b'], ['a*b*c', '_abc'], ['a**b**c', '_abc'],
  [String.raw`a\[r]*b*`, '_arb'], [String.raw`a\[r]**b**`, '_arb'], [String.raw`\[r]**b**`, '_b'], ['footnoteref:[k]', '_k'], ['footnote:q[]', '_q'],
  [String.raw`\https://a.b[x] c`, '_httpsa_bx_c'], ['https://a.b[]', '_httpsa_b'], ['https://a.b[x=y]', '_httpsa_b'], ['<<a#k>>', '_a_html'], ['xref:a#k[]', '_a_html'],
  ['xref:a.pdf#k[]', '_a_pdf'], ['<<a.txt#k>>', '_a_html'], ['<<a.asciidoc#k>>', '_a_html'], ['xref:a.asciidoc[]', '_a_asciidoc'], ['xref:a.asciidoc#k[]', '_a_asciidoc'], ['<<#>>', '_top'],
  ['[r `a`]++b++', '_b'], ['[r +a+]++b++', '_b'], [String.raw`[r]\++b++`, '_b'], ['[r `a`]\\++b++', '_b'], ['[a +++b+++]$$c$$', '_c'], ['[`a_b`]\\$$c$$', '_a_bc'], ['\\[`a`]++b++', '_ab'],
  ['[r +a_b+]+c+', '_c'], ['link:a<b>c[d]', '_d'], ['<s', '_s'], ['<>', ''], ['https://a.b/<c>', '_httpsa_bcgt'], ['xref:a_b_c[]', '_a_b_c'],
];

/** The same with other attributes. */
const IDS_WITH: ReadonlyArray<readonly [entries: readonly string[], ids: ReadonlyArray<readonly [title: string, id: string]>]> = [
  [[':idprefix:'], [
    ["What's new?", 'whats_new'], ['日本語 の', '日本語_の'], ['v1.2', 'v1_2'], ['a.b-c_d', 'a_b_c_d'], ['  spaces   in  it', 'spaces_in_it'], ['-- step 1.', 'step_1'], ['-', ''], ['Notes --', 'notes'],
    ['a -- b', 'ab'], ['a...b', 'ab'], ['+a_b+ ++<i>++ +++<u>+++', 'a_b_i'], ['[x]', 'x'],
  ]],
  [[':idprefix:', ':idseparator:'], [
    ["What's new?", 'whatsnew'], ['日本語 の', '日本語の'], ['v1.2', 'v1.2'], ['a.b-c_d', 'a.b-c_d'], ['  spaces   in  it', 'spacesinit'], ['-- step 1.', 'step1.'], ['-', '-'], ['Notes --', 'notes'],
    ['a -- b', 'ab'], ['a...b', 'ab'], ['+a_b+ ++<i>++ +++<u>+++', 'a_bi'], ['[x]', 'x'],
  ]],
  [[':idseparator: -'], [
    ["What's new?", '_whats-new'], ['日本語 の', '_日本語-の'], ['v1.2', '_v1-2'], ['a.b-c_d', '_a-b-c_d'], ['  spaces   in  it', '_spaces-in-it'], ['-- step 1.', '_step-1'], ['-', '_'],
    ['Notes --', '_notes'], ['a -- b', '_ab'], ['a...b', '_ab'], ['+a_b+ ++<i>++ +++<u>+++', '_a_b-i'], ['[x]', '_x'],
  ]],
  [[':idseparator: .'], [
    ["What's new?", '_whats.new'], ['日本語 の', '_日本語.の'], ['v1.2', '_v1.2'], ['a.b-c_d', '_a.b.c_d'], ['  spaces   in  it', '_spaces.in.it'], ['-- step 1.', '_step.1'], ['-', '_'],
    ['Notes --', '_notes'], ['a -- b', '_ab'], ['a...b', '_ab'], ['+a_b+ ++<i>++ +++<u>+++', '_a_b.i'], ['[x]', '_x'],
  ]],
  [[':idprefix: Sec_', ':idseparator: -_'], [
    ["What's new?", 'Sec_whats-new'], ['日本語 の', 'Sec_日本語-の'], ['v1.2', 'Sec_v1-2'], ['a.b-c_d', 'Sec_a-b-c_d'], ['  spaces   in  it', 'Sec_spaces-in-it'], ['-- step 1.', 'Sec_step-1'],
    ['-', 'Sec_'], ['Notes --', 'Sec_notes'], ['a -- b', 'Sec_ab'], ['a...b', 'Sec_ab'], ['+a_b+ ++<i>++ +++<u>+++', 'Sec_a_b-i'], ['[x]', 'Sec_x'],
  ]],
  [[':experimental:'], [
    ['kbd:[Ctrl+C] btn:[OK]', '_ctrlc_ok'], ['menu:File[Save]', '_file_save'], ['menu:File[A > B]', '_file_a_b'], ['menu:File[]', '_file'], ['menu:&[a]', '_a'],
    ['menu:View[Zoom, In]', '_view_zoom_in'],
  ]],
  [[':compat-mode:'], [
    ['link:u.html[a=b]', '_ab'], ['xref:a.adoc[]', '_a_adoc'], ['<<a.adoc#k>>', '_a_adock'], ['image:i.png[Alt]**x**y<<a.adoc#k>>footnote:q[r]', '_xya_adockfootnoteq_altr'],
    ['[.a]``b`` c', '_ab_c'], ['<<a/b.adoc#>>', '_ab_adoc'], ['xref:a.adoc#[]', '_a_adoc'], ['mailto:a@b.c[M,s,t]', '_mst'], ['+[x-]`a`+', '_a'],
  ]],
  [[':icons: font'], [
    ['icon:x-y_z[]', ''], ['icon:heart[alt=q r]', ''], ['icon:pic.svg[]', ''],
  ]],
  [[':icons:'], [
    ['icon:x-y_z[]', ''], ['icon:heart[alt=q r]', ''], ['icon:pic.svg[]', ''],
  ]],
  [[':hide-uri-scheme:'], [
    ['https://a.b/c', '_a_bc'], ['<https://a.b/c>', '_a_bc'], ['https://a.b.', '_a_b'], ['(https://a.b);', '_a_b'], ['https://a.b:', '_a_b'],
  ]],
  [[':relfileprefix: ../', ':relfilesuffix: .htm'], [
    ['xref:a.adoc[]', '_a_htm'], ['<<a.adoc#k>>', '_a_htm'], ['image:i.png[Alt]**x**y<<a.adoc#k>>footnote:q[r]', '_xy_a_htmfootnoteq_altr'], ['<<a/b.adoc#>>', '_ab_htm'],
    ['xref:a.adoc#[]', '_a_htm'],
  ]],
  [[':experimental:'], [
    ['"File > Save"', '_file_save'], [String.raw`\"File > Save"`, '_file_save'], ['"File > Save', '_file_save'], ['"a b" c', '_a_b_c'], [String.raw`\kbd:[a]`, '_kbda'], ['kbd:[]', '_kbd'],
    ['menu:a [b]', '_menua_b'], [String.raw`\menu:File[a]`, '_menufilea'],
  ]],
  [[':idprefix:'], [
    ['- a', 'a'], ['_a', 'a'], ['[x]- a', 'x_a'], ['-- a', 'a'],
  ]],
  [[':idprefix:', ':idseparator: -'], [
    ['- a', 'a'], ['-a', 'a'], ['_a', '_a'], ['--', ''],
  ]],
  [[':hide-uri-scheme:'], [
    ['https://a.b[]', '_a_b'], ['link:https://a.b[]', '_a_b'],
  ]],
  [[':compat-mode:'], [
    ["'a'", '_a'], ["''a''", '_a'], ['`a_b_c`', '_a_b_c'], ['\\`a`', '_a'], ['[r]`a_b`', '_a_b'], ['\\[r]`a_b`', '_ra_b'], [String.raw`\+a_b_+`, '_a_b'], ['[r]\\`a_b_`', '_ra_b'],
    [String.raw`\'a'`, '_a'], ['``a``', '_a'], ['"`a`"', '_a'],
  ]],
  [[':icons:'], [
    ['icon:a[alt=b]', ''], ['icon:a<b>[alt=c]', ''],
  ]],
];

/** All ids of the titles of a document, in order. */
const idsOfTitles = (text: string): string[] => namesOfHeadings(read(text)).flatMap(({ names }) => names);

describe('the id of a title that has none of its own', () => {
  it.each(IDS)('%j has %j', (title, id) => {
    expect(idOf(title)).toBe(id);
  });

  it.each(IDS_WITH.flatMap(([entries, ids]) => ids.map(([title, id]) => [entries, title, id] as const)))('with %j, %j has %j', (entries, title, id) => {
    expect(idOf(title, ...entries)).toBe(id);
  });

  it('is made of the letters alone where the title is too long to be anything else', () => {
    const [id] = idsOfTitles(`== *${'a_b '.repeat(2500)}*`);
    expect(id).toBe(`_${'a_b_'.repeat(2500).slice(0, -1)}`);
    expect(idsOfTitles(`:x: ${'y'.repeat(900)}\n\n== {x}{x}*z*`)).toEqual([`_${'y'.repeat(1800)}z`]);
  });

  it.each(['[[a', '<<a', '*a', '"`a', 'link:a[', 'image:a[', 'footnote:[', '+++a', 'https://a', '((', '[x-]+a', 'pass:q[', '<a', '&lt;', '\\', '[a]*'])('takes no more searches than its length asks for: %s', (text) => {
    const searchesFor = (length: number): number => {
      const search = jest.spyOn(RegExp.prototype, 'exec');
      idOf(text.repeat(length / text.length));
      const { length: count } = search.mock.calls;
      search.mockRestore();
      return count;
    };
    expect(searchesFor(960)).toBeLessThan(5 * searchesFor(240));
  });

  it('has nothing of the marks passthroughs leave behind while it is made', () => {
    expect(idOf('\u{96}0\u{97}+a+\u{96}1\u{97}+b+')).toBe('_0a1b');
    expect(idOf('+{q}+ pass:a[{q}]', ':q: \u{96}0\u{97}')).toBe('_q');
  });

  it('counts footnotes on from title to title, and sets what the title sets', () => {
    expect(idsOfTitles('== A footnote:[x]\n\n== B footnote:[y]\n\n== C footnote:q[]')).toEqual(['_a_1', '_b_2', '_c_q']);
    expect(idsOfTitles('== {set:v:x}A{v}\n\n== {counter:n}\n\n== {counter:n}')).toEqual(['_ax', '_1', '_2']);
  });

  it.each([
    ['named again', '== A footnote:q[r]\n\n== B footnote:q[]\n\n== C footnote:[x]\n\n== D footnote:q[other]', ['_a_1', '_b_1', '_c_2', '_d_1']],
    ['named again in the older form', '== A footnoteref:[k,t]\n\n== B footnoteref:[k]\n\n== C footnote:k[]\n\n== D footnoteref:[n]', ['_a_1', '_b_1', '_c_1', '_d_n']],
    ['in the title of a block with a reference to an attribute', ':v: x\n\n.T {v} footnote:q[n]\ntext\n\n== A footnote:q[]\n\n== B footnote:[x]', ['_a_1', '_b_2']],
    ['in the title of a block without one', ':v: x\n\n.T footnote:q[n]\ntext\n\n== A footnote:q[]\n\n== B footnote:[x]', ['_a_q', '_b_1']],
    ['in a cell, which knows only its own', '== A footnote:q[r]\n\n[cols="1a"]\n|===\n|\n[discrete]\n== B footnote:q[]\n\n[discrete]\n== C footnote:q[t]\n|===\n\n== D footnote:q[]\n\n== E footnote:[z]', ['_a_1', '_b_q', '_c_2', '_d_1', '_e_3']],
  ])('has the number of a footnote %s', (_, text, ids) => {
    expect(idsOfTitles(text)).toEqual(ids);
  });

  it('has the tag of an address that a passthrough stands in', () => {
    expect(idsOfTitles('== https://a.b/c+++<i>+++\n\n== https://a.b/+x+\n\n== link:https://a.b/+++<i>+++[]\n\n== link:u+++<i>+++[]\n\n== mailto:a+++<i>+++[]\n\n== https://a.b/+++<i>+++[T]')).toEqual(['_classbarehttpsa_bc', '_httpsa_bx', '_classbarehttpsa_b', '_classbareu', '_a', '_t']);
  });
});

describe('a title of any length', () => {
  it('has an id that is put together without looking back at each letter', () => {
    const looking = jest.spyOn(String.prototype, 'endsWith');
    try {
      expect(idsOfTitles(`== ${'a - b. '.repeat(500)}`)).toEqual([`_${'a_b_'.repeat(500).slice(0, -1)}`]);
      expect(looking.mock.calls.length).toBeLessThan(100);
    } finally {
      looking.mockRestore();
    }
  });
});

describe('a title as a list of contents shows it', () => {
  it.each([
    ['*Bold* and `code` and _more_', 'Bold and code and more'], ["What's new?", 'What’s new?'], ['A < B & C > D', 'A < B & C > D'], ['Use link:u.html[the page]', 'Use the page'], ['See https://example.org', 'See https://example.org'], ['Install footnote:[on Linux]', 'Install'],
    [String.raw`\*stays*`, '*stays*'], ['stem:[x] +*raw*+', 'x *raw*'], ['{missing} text', '{missing} text'], ['plain', 'plain'], ['[.role]#Marked#', 'Marked'], ['x'.repeat(1001) + ' *a*', 'x'.repeat(1001) + ' *a*'],
  ])('%s', (title, plain) => {
    expect(read(`== ${title}`).events.flatMap((event) => (event.type === 'heading' ? [event.shownTitle.trim()] : []))).toEqual([plain]);
  });
});
