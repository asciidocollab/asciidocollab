/** What the render or the PDF engine does with a document that has them set, each name in small letters. */
const NAMES: ReadonlySet<string> = new Set(
  [
    // What the document is, and what is known of it.
    'doctype backend basebackend filetype htmlsyntax outfilesuffix embedded title doctitle document-title',
    'document-subtitle title-separator untitled-label',
    'author authors authorcount authorinitials firstname middlename lastname email revnumber revdate revremark',
    'version-label last-update-label',
    'description keywords subject copyright producer publisher orgname app-name favicon lang nolang encoding',
    'front-matter skip-front-matter',
    'manname mannames manvolnum manpurpose manmanual mansource mantitle manname-id manname-title man-linkstyle',
    // Where it comes from and goes to, and when it is made.
    'docname docfile docfilesuffix docdir docdate doctime docdatetime docyear localdate localtime localdatetime',
    'localyear indir infile outdir outfile user-home',
    'asciidoctor asciidoctor-version safe-mode-level safe-mode-name reproducible',
    // How its source is read.
    'attribute-missing attribute-undefined compat-mode allow-uri-read cache-uri max-include-depth',
    'max-attribute-value-size leveloffset tabsize experimental hardbreaks',
    'relfileprefix relfilesuffix imagesdir docimagesdir iconsdir icontype data-uri asset-uri-scheme uri-project',
    // Titles, numbers and links.
    'sectids idprefix idseparator sectanchors sectlinks sectnums sectnumlevels numbered partnums part-numeral',
    'chapter-numeral chapter-number part-signifier chapter-signifier',
    'part-title chapter-title section-title section-or-chapter-title preface-title xrefstyle hide-uri-scheme',
    'show-link-uri linkattrs',
    'toc toc2 toc-class toc-placement toc-position toc-title toclevels toc-max-pagenum-digits outline',
    'outline-title outlinelevels',
    // What the page looks like.
    'showtitle notitle noheader nofooter nofootnotes footnotes-title prewrap pagewidth cellbgcolor caption role',
    'stylesheet stylesdir linkcss copycss css-signature webfonts max-width docinfo docinfo1 docinfo2 docinfodir',
    'docinfosubs',
    'icons icon-set iconfont-cdn iconfont-name iconfont-prefix iconfont-remote stem eqnums',
    'source-highlighter source-language source-indent highlightjsdir highlightjs-languages highlightjs-mode',
    'highlightjs-stylesheet highlightjs-theme prettifydir prettify-theme',
    // The pages of a PDF.
    'title-page title-logo-image front-cover-image back-cover-image page-count page-layout page-number pagenums',
    'index-pagenum-sequence-style media text-align hyphens scripts optimize compress',
    // What this app adds: the look of the diagrams, the lists of a bibliography, and the extensions of the PDF.
    'mermaid-theme mermaid-config',
    'bibtex-file bibtex-style bibtex-order colophon-placement per-chapter-toc per-chapter-toclevels',
    // Characters that a document can only write by a name.
    'amp apos asterisk backslash backtick blank brvbar caret cpp cxx deg empty endsb gt ldquo lsquo lt nbsp plus',
    'pp quot rdquo rsquo sp startsb tilde two-colons two-semicolons vbar wj zwsp',
  ].flatMap((names) => names.split(' ')),
);

/**
 * What the render asks for once, with the values at the end of the header: the page of the document around its text, and
 * how a PDF is set up. The documentation says "Header Only" of those that Asciidoctor itself has. Its other names of that
 * kind are left out, as `author` and `stem`: an entry further down has an effect on the text below it.
 */
const ONLY_IN_HEADER: ReadonlySet<string> = new Set([
  'doctype toc toc-position lang nolang source-highlighter showtitle notitle noheader title-separator',
  'stylesheet stylesdir linkcss css-signature max-width webfonts favicon docinfo docinfodir docinfosubs',
  'pdf-theme pdf-themesdir pdf-fontsdir pdf-page-size pdf-page-layout pdf-page-margin pdf-page-margin-rotated',
  'pdf-folio-placement pdf-version pdfmark',
  'media optimize title-page title-logo-image front-cover-image bibtex-file bibtex-style bibtex-order',
].flatMap((names) => names.split(' ')));

/** Names that the render puts together. */
const PATTERNS: readonly RegExp[] = [
  /^.+-(?:caption|option|refsig|number|style|css|linenums-mode|unavailable)$/,
  /^(?:pdf|backend|basebackend|doctype|filetype|safe-mode)-.+$/,
  /^(?:author|authorinitials|firstname|middlename|lastname|email)_\d+$/,
];

/**
 * Whether Asciidoctor, the PDF engine or this app does something with a document that has an attribute of this name, so
 * that another name for it can change a page on which nothing shows its value.
 *
 * @param name - The name of an attribute, in small or capital letters.
 * @returns False for a name that only its document gives a meaning, and for one that only blocks have, as `alt`.
 */
export function hasMeaningOfItsOwn(name: string): boolean {
  const inSmallLetters = name.toLowerCase();
  return NAMES.has(inSmallLetters) || PATTERNS.some((pattern) => pattern.test(inSmallLetters));
}

/**
 * Whether an entry for an attribute does nothing below the header.
 *
 * @param name - Its name, in small letters.
 * @returns True for one that is asked for before the text is written, and never again.
 */
export const countsOnlyInHeader = (name: string): boolean => ONLY_IN_HEADER.has(name);
