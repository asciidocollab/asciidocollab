/**
 * The wire protocol between the AsciiDoc render worker and its main-thread callers.
 *
 * This lived twice — once in `asciidoc-render.worker.ts` and once in `use-asciidoc-preview.ts` — and
 * the two copies drifted: the worker has been sending `details` for some time while the hook's copy
 * never declared it, so a consumer reading it had to widen the type at the call site to see a field
 * that was already on the wire. One declaration, imported by both ends, is what stops that recurring.
 *
 * It lives beside the worker rather than in `packages/shared` deliberately. `packages/shared` is for
 * DTOs that cross *package* boundaries; this shape crosses a worker↔main-thread boundary inside a
 * single app, and no package consumes it. Promoting it would widen its blast radius for no gain and
 * would put a browser-only shape somewhere the domain can see.
 */

/**
 * How many characters of text that stands elsewhere in it a document may bring in, for the preview, which is rendered again
 * while the author types: several times what the longest books have as their own text.
 */
export const MAX_BROUGHT_TEXT = 8 * 1024 * 1024;

/**
 * The same for the HTML export, which is made once and should be complete: what a browser can write with the memory that one
 * page gets. With twice as much, the page can be longer than the longest string of a browser, and there would be no file.
 */
export const MAX_BROUGHT_TEXT_IN_EXPORT = 128 * 1024 * 1024;

/**
 * Tells whether a page could not be made because it is longer than the browser can hold.
 *
 * @param error - What was thrown. Firefox has an error of its own for this, and Asciidoctor puts one around it while it loads.
 * @returns False for every other failure.
 */
export function isTooLong(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error instanceof RangeError || error.name === 'InternalError' || isTooLong(error.cause);
}

/** What the user reads above a page, or after an export, that leaves text out. */
export const TEXT_LEFT_OUT_NOTICE =
  'The attribute values and other repeated text in this document are too long to show them all. Further down, the page shows the names of attributes instead.';

/**
 * Prefix of the ids the worker invents for blocks the author gave none, as `__src_<context>_<line>`.
 */
export const SYNTHETIC_BLOCK_ID_PREFIX = '__src_';

/**
 * Prefix of the ids the worker invents for un-anchored diagram blocks, as `__adc_diagram_<index>`.
 */
export const SYNTHETIC_DIAGRAM_ID_PREFIX = '__adc_diagram_';

/**
 * Every id prefix the worker mints from a block's POSITION rather than its content.
 *
 * Declared together, and declared here rather than beside either minting site, because the main
 * thread has to recognise all of them: an id derived from a line number or an ordinal changes
 * whenever anything above it changes, so the preview morph must never treat one as an identity — a
 * key that changes is read as a different element, and the block is rebuilt from scratch, taking its
 * drawn diagram or typeset expression with it. One list means a prefix added on this side cannot be
 * missed on that one.
 */
export const POSITIONAL_ID_PREFIXES: readonly string[] = [
  SYNTHETIC_BLOCK_ID_PREFIX,
  SYNTHETIC_DIAGRAM_ID_PREFIX,
];

/** What holds at the top of a file that is included in the main file, when it is rendered on its own. */
export interface RenderPlace {
  /** The attributes there, with the level offset, as Asciidoctor takes them: `name!` is unset, and a file can change each. */
  readonly attributes: Readonly<Record<string, string>>;
  /** What the text finds that is another than that, by name, as Asciidoctor replaces its references when it writes the page. */
  readonly inText?: Readonly<Record<string, AttributeChange>>;
  /** What the text of list items, terms and plain cells finds that is another, whose references Asciidoctor replaces before. */
  readonly inTextReadEarly?: Readonly<Record<string, AttributeChange>>;
}

/** Another value of an attribute, for text alone. Null is one that is not set. */
export interface AttributeChange {
  /** What it is for all else. It counts in the text as well where the file has set the attribute itself. */
  readonly before: string | null;
  /** What it is there. */
  readonly after: string | null;
}

/** One render asked of the worker. */
export interface RenderRequest {
  /** Monotonic id echoed back on the result, so a superseded render can be discarded on arrival. */
  requestId: number;
  /**
   * Routing token set by the shared-worker holder and echoed back verbatim on the result, identifying
   * WHICH consumer's render this is.
   *
   * {@link RenderRequest.requestId} cannot do that job: it is each consumer's own numbering and
   * restarts at 1 for each of them, so two consumers routinely have a render numbered 1 outstanding at
   * once. Posted order used to break the tie, and no longer can — this handler is asynchronous, so a
   * short document posted second can be answered before a long one posted first.
   *
   * Absent on a request posted straight to a worker rather than through the holder, which is what the
   * worker's own tests do; the worker echoes whatever it is given, including nothing.
   */
  renderId?: number;
  /**
   * Which consumer this render belongs to, set by the shared-worker holder and never echoed back.
   *
   * Not routing — {@link RenderRequest.renderId} does that, and identifies a RENDER. This identifies
   * the STREAM a render belongs to, which is a different question and the only one the worker asks of
   * it: whether a newer render of ITS OWN has arrived, so a render already replaced does not spend a
   * network round trip fetching a syntax grammar for a reply nobody will read.
   *
   * The worker had to answer that from "any newer render", because nothing on the wire said whose a
   * render was: `requestId` is each consumer's own numbering and restarts at 1 for each of them, and
   * `renderId` names one render rather than its owner. With two previews mounted, either one's render
   * silenced the other's grammar fetches — and the consumer accepted the reply, because its own
   * `requestId` still matched, so the listing simply came back uncoloured until something else made it
   * render again. Invisible when it happens, which is why it is not left to be noticed.
   *
   * Absent on a request posted straight to a worker rather than through the holder, which is what the
   * worker's own tests and the fidelity harness do; every such render is then one stream, exactly as
   * every render was one stream before this existed.
   */
  consumerId?: number;
  /** The AsciiDoc source to render, used as-is unless {@link RenderRequest.mainPath} assembles a tree. */
  content: string;
  /** Base path Asciidoctor prepends to relative image targets (the project's image endpoint). */
  imagesDir?: string;
  /**
   * When set together with {@link RenderRequest.files}, the worker assembles the include tree rooted
   * at this project-relative main-file path (sandbox-confined via `resolveSandboxedPath`) and
   * renders the assembled document instead of `content`. Absent ⇒ render `content` as-is.
   */
  mainPath?: string;
  /** Project-relative path → content map supplying the include assembly. */
  files?: Record<string, string>;
  /** Where the open file stands in the main file. Absent for the main file, and for one it does not have. */
  place?: RenderPlace;
  /** The previewed open file's path, from which its includes are found. */
  openFileId?: string;
  /** When false (default), the assembler hides included bodies and emits placeholders. */
  showIncludes?: boolean;
  /**
   * Project-level render-config attributes (already soft-defaulted with a trailing `@`). Seeded FIRST
   * so the document's {@link RenderRequest.place} and its own header both override them, and so the host render
   * controls (`imagesdir`) still win.
   */
  projectAttributes?: Record<string, string>;
  /**
   * Whether to emit the editor's scroll-sync hints: `data-source-line` beside every block's id, and a
   * synthetic `__src_<context>_<line>` id on the blocks that have none so there is an id to sit beside.
   *
   * On (the default) for the preview, which navigates by them. Off for an export, whose output is read
   * by people and other tools rather than by this app: the hints are dead weight there, and the
   * synthetic ids put app-internal names into the published id namespace beside the author's own
   * anchors. Turning them off is a choice not to generate them, not a pass that strips them afterwards
   * — nothing has to distinguish a synthetic id from a real one after the fact, and the export skips
   * both whole-document rewrites instead of paying for a third.
   */
  sourceLineHints?: boolean;
  /** How many characters of repeated text the page has room for. Absent is {@link MAX_BROUGHT_TEXT}. */
  maxBroughtText?: number;
}

/**
 * The resolved document-header values a standalone render needs; every part is optional. All but the language are the HTML
 * that Asciidoctor writes for them, not sanitized.
 */
export interface RenderDocumentDetails {
  /** The document title, without markup. */
  title?: string;
  /** The author, or all of them in a row. */
  author?: string;
  /** The revision number (`revnumber`). */
  revnumber?: string;
  /** The revision date (`revdate`). */
  revdate?: string;
  /** The resolved document language (`lang`). */
  lang?: string;
}

/**
 * What one render cost, broken down by stage, in milliseconds. Every value is ≥ 0.
 *
 * The three stages do not have to add up to {@link RenderTimings.totalMs}: the include assembly and
 * the pre-conversion block walk sit between them and belong to neither. The remainder is therefore a
 * real figure about the render, not a rounding error — reading `totalMs` as the sum of the parts
 * would understate what a render costs.
 */
export interface RenderTimings {
  /** Time inside `load()` — parsing the assembled source into a document. */
  readonly parseMs: number;
  /** Time inside `convert()` — producing HTML from the parsed document. */
  readonly convertMs: number;
  /**
   * Time in the worker's own whole-document passes after conversion: the header reads, the diagram
   * placeholder swap, the image-source rewrite, syntax highlighting and the source-line injection.
   */
  readonly postProcessMs: number;
  /** Time for the whole handler, from the message arriving to the reply being posted. */
  readonly totalMs: number;
}

/** What the worker replies with for one {@link RenderRequest}. */
export interface RenderResult {
  /** The {@link RenderRequest.requestId} this result answers; anything but the latest is stale. */
  requestId: number;
  /** The {@link RenderRequest.renderId} this result answers, echoed unchanged; absent if none was set. */
  renderId?: number;
  /** Whether the render completed. `false` carries {@link RenderResult.error} and no `html`. */
  ok: boolean;
  /** The converted (unsanitised) HTML on success; `null` on failure. */
  html: string | null;
  /** The failure message when `ok` is `false`; `null` otherwise. */
  error: string | null;
  /** True when the render failed because the page is longer than the browser can hold. */
  isTooLong?: boolean;
  /**
   * True when the rendered document contains STEM (math) output that is in effect, meaning the
   * resolved `:stem:` attribute is set AND Asciidoctor emitted stem markup carrying its delimiters.
   * The worker never renders math itself (client-side); this flag lets the
   * preview lazy-load MathJax only when there is math to typeset. Absent/`false` means no MathJax
   * load, so stem delimiters written where `:stem:` is not in effect stay as literal text.
   */
  mathPresent?: boolean;
  /**
   * True when the rendered document carries at least one native-diagram placeholder
   * (`<div class="adc-diagram">`). The worker never renders diagrams itself; this flag gates the main
   * thread's lazy import of the on-screen diagram engines. Absent/`false` ⇒ no engine import.
   */
  diagramsPresent?: boolean;
  /** True when values of attributes and other repeated text would make the page too long, so that the page leaves some out. */
  textLeftOut?: boolean;
  /**
   * The document header as Asciidoctor resolved it, for consumers that render OUTSIDE the app's own
   * chrome. Embedded output carries the title (via `showtitle`) but never the author/revision line,
   * because on screen the app already says whose document this is — a file saved to disk does not.
   * Reported here rather than re-derived on the main thread: authors, revision lines and `lang` follow
   * AsciiDoc's own header grammar, and the document that just parsed them is the authority on them.
   */
  details?: RenderDocumentDetails;
  /**
   * What this render cost, by stage. Present on every successful render, in every build — the
   * adaptive refresh delay consumes it in production, and only its *display* is development-only.
   *
   * Absent when `ok` is `false`: a render that threw part-way has no stage breakdown to report, and
   * zeros would read as "this document renders instantly" to anything deriving a delay from it.
   */
  timings?: RenderTimings;
}
