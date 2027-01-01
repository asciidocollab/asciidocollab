import { VALUE_CONTINUATION_RE } from './line-patterns';
import { setextTitleLevel } from '../titles';
import { gatingScope } from '../render-intrinsics';
import { MAX_LENGTH_OF_VALUES, substitutePathAttributes } from '../attribute-substitution';
import { readsAsUri } from '../uri-target';
import { applyLevelOffsetEntry } from './level-offset';
import { TopLevelBlocks } from './top-level-blocks';
import { MAX_INCLUDE_DEPTH, MAX_INCLUDE_EXPANSIONS, MAX_INCLUDED_CHARACTERS, holdsDirectives } from '../reader/include-selection';
import { CountedValues } from './counted-values';
import { applyLineAttributes, wrappedValue } from './line-attributes';
import { readAttributeList, textOf } from '../reader/attribute-list';
import { asksForPart, includedLines } from '../reader/included-lines';
import { MAX_SEARCHED_CHARACTERS } from '../reader/spent';
import { FileLines, withoutTrailingBlanks, type SourceLine } from '../reader/source-line';

export { MAX_INCLUDED_CHARACTERS } from '../reader/include-selection';

import {
  ConditionalRegionStack,
  includeAsRead,
  lineAsRead,
  INCLUDE_LINE_RE,
} from '../conditional-regions';

/**
 * Environment-agnostic AsciiDoc include-assembly primitive.
 *
 * Pre-expands `include::target[]` directives into a single document before it reaches a renderer, so a
 * consumer can render the configured main document with its includes inlined. This is the SINGLE source
 * of truth for include semantics (tags/lines/leveloffset filters, conditional include-gating, cycle and
 * fan-out guards) shared by every rendering path, so those paths can never drift.
 *
 * It performs NO I/O and hard-codes NO path policy: file reads and the sandbox path-resolution boundary
 * are supplied by the caller through {@link AssembleIncludesDependencies}. EVERY target is routed
 * through the injected {@link SandboxPathResolver}: parent-traversal (`..`), absolute, remote
 * (`http(s)://`), percent-encoded, and otherwise out-of-project targets are rejected and never read —
 * they are replaced with a renderer "Unresolved directive" marker instead. Cycles and excessive depth
 * are guarded. This is the only place assembly crosses file boundaries, so it must never read a path the
 * boundary did not bless.
 *
 * Conditional preprocessor directives (`ifdef`/`ifndef`/`ifeval`) are evaluated here ONLY to GATE
 * INCLUDES: an `include::` wrapped by a conditional region that is inactive for the current
 * document-order attribute state is NOT expanded (its target is never read). The directive lines
 * themselves — and any content-level (non-include) conditional content — are left verbatim in the
 * assembled source so the renderer evaluates content-level conditionals natively with the seeded
 * attributes. Only an include that a single-line conditional holds (`ifdef::flag[include::x.adoc[]]`) and
 * the render reads takes the place of its whole line, as the renderer cannot read it there. Evaluation is
 * `eval`-free (see {@link ConditionalRegionStack}). Nesting, undefined attributes, and unbalanced
 * `endif`/unclosed `if` are tolerated without aborting the assembly.
 */

/** Reads a project-relative path's content, or null if unavailable. */
export type ProjectFileReader = (path: string) => string | null;

/** Discriminated result of resolving a sandbox-confined include target. */
export type SandboxResolution =
  | {
      /** Resolution succeeded. */
      ok: true;
      /** Normalized, project-relative path. */
      path: string;
    }
  | {
      /** Resolution was rejected. */
      ok: false;
      /** Why the target was rejected (e.g. `absolute`, `remote`, `traversal`, `empty`, `invalid`). */
      reason: string;
    };

/**
 * Resolves an include target (referenced from a project-relative file) into a sandbox-confined
 * project-relative path, or rejects it. The concrete policy is supplied by the caller so app and package
 * consumers can enforce their own boundary without cross-importing.
 */
export type SandboxPathResolver = (fromPath: string, target: string) => SandboxResolution;

/** What an include of a target Asciidoctor reads as a URL resolves to: no project file. */
const URI_TARGET: SandboxResolution = { ok: false, reason: 'remote' };

/**
 * Builds the passthrough placeholder emitted in place of a hidden include body (hide mode). The concrete
 * markup is renderer-specific, so it is injected rather than hard-coded here.
 */
export type IncludePlaceholderBuilder = (target: string) => string;

/** The I/O and path-policy seams the assembly primitive depends on. */
export interface AssembleIncludesDependencies {
  /** Returns a project-relative path's content, or null if unavailable. */
  readFile: ProjectFileReader;
  /** Resolves + sandbox-confines an include target relative to its referencing file. */
  resolveSandboxedPath: SandboxPathResolver;
  /** Builds the hidden-include placeholder block (only invoked in hide mode). */
  buildPlaceholder: IncludePlaceholderBuilder;
}

/** A directive that could not be safely assembled, with the reason it was rejected. */
export interface AssembledIncludeRejection {
  /** The project-relative path of the file containing the directive. */
  from: string;
  /** The raw include target. */
  target: string;
  /** Why it was not assembled: a sandbox rejection reason, or `not-found` / `cycle` / `depth` / `limit`. */
  reason: string;
}

/** One entry in the assembled-line → source-file provenance map. */
export interface AssembledSourceMapEntry {
  /** Project-relative path of the source file. */
  path: string;
  /** 1-based line number within that source file. */
  sourceLine: number;
}

/**
 * A parallel array to the assembled content: `lineToSource[i]` gives the origin of assembled line
 * `i+1` (0-indexed here). Only produced when `options.withSourceMap` is set.
 */
export interface AssembledSourceMap {
  /** Parallel array to assembled content: entry `i` gives the origin of assembled line `i+1`. */
  lineToSource: AssembledSourceMapEntry[];
}

/** Result of assembling a document tree from a root file. */
export interface AssembleIncludesResult {
  /** The assembled document with in-sandbox includes inlined. */
  content: string;
  /** Every directive that was rejected or could not be resolved, in encounter order. */
  unresolved: AssembledIncludeRejection[];
  /**
   * Every file that was read for the document, one that brings no line among them, with the assembled line at which it
   * starts first. The line is known only with `options.withSourceMap`, and with the includes shown.
   */
  files: ReadonlyMap<string, number>;
  /** Provenance map (assembled line → source file + line). Only present when `options.withSourceMap` was set. */
  sourceMap?: AssembledSourceMap;
}

/** Bounds and attribute-seeding options for {@link assembleIncludes}. */
export interface AssembleIncludesOptions {
  /** Maximum include nesting depth. */
  maxDepth?: number;
  /** Global ceiling on the total number of include expansions across the whole assembly. */
  maxExpansions?: number;
  /** Global ceiling on the characters every include takes between them; {@link MAX_INCLUDED_CHARACTERS} by default. */
  maxIncludedCharacters?: number;
  /** Attribute state already in effect where the root's content begins (intrinsics + API attributes). */
  seedAttributes?: ReadonlyMap<string, string>;
  /** When false, suppress included bodies (hide mode) while preserving attribute state. */
  showIncludes?: boolean;
  /** When true, emit a provenance map (assembled line → source). */
  withSourceMap?: boolean;
}

// An attribute SET entry whose value may wrap: `:name: value` (a prefix/suffix unset has no value to
// continue). Group 1 = name, group 2 = the (raw) value. Used by the assembler to detect a wrapped
// value so its continuation lines can be joined for attribute tracking.
const ATTR_SET_LINE_RE = /^:([A-Za-z0-9][\w-]*):[ \t]*((?:[^ \t].*)?)$/;

// Matches any attribute-entry line: set (`:name: value`), prefix-unset (`:!name:`), or
// suffix-unset (`:name!:`). These are emitted verbatim in hide mode so the renderer sees them
// in document order and resolves attribute state correctly.
const ATTR_ENTRY_RE =
  /^:([A-Za-z0-9][\w-]*):.*$|^:!([A-Za-z0-9][\w-]*):[ \t]*$|^:([A-Za-z0-9][\w-]*)!:[ \t]*$/;

// A line Asciidoctor's preprocessor takes for a directive, which a backslash in front makes text.
const DIRECTIVE_LINE_RE = /^(?:include::[^\s[](?:[^[]*[^\s[])?|(?:ifn?def|ifeval|endif)::[^\s[]*)\[.*\]$/;

// The document title line (`= Title`, or the Markdown-style `# Title`) that opens a header.
const DOCUMENT_TITLE_RE = /^[=#][ \t]+\S/;

// A block-attribute or block-anchor line (`[[top]]`, `[.role]`), which the header parser skips above
// the title.
const BLOCK_ATTRIBUTE_LINE_RE = /^\[[^\n]*\][ \t]*$/;

// A comment line: `//` not followed by a third `/` (`///x` is text, as in Asciidoctor).
const COMMENT_LINE_RE = /^\/\/(?!\/)/;

// The fence of a comment block: four or more slashes and nothing else. The block ends at the same line.
const COMMENT_FENCE_RE = /^\/{4,}$/;

/**
 * True when an included file holds more than a document header may: text, or an include of its own, which may
 * bring some. A file of attribute entries belongs to the header it is included in.
 */
function holdsBody(lines: readonly SourceLine[]): boolean {
  let continues = false;
  return lines.some(({ text: line }) => {
    const isValue = continues;
    continues = (isValue || ATTR_ENTRY_RE.test(line)) && VALUE_CONTINUATION_RE.test(line);
    return !isValue && line.trim() !== '' && !isHeaderMetadataLine(line);
  });
}

/** True when a piece of output holds an attribute entry; a hidden include's entries come as one piece. */
function holdsAttributeEntry(piece: string): boolean {
  return piece.split('\n').some((line) => ATTR_ENTRY_RE.test(line));
}

/** True for a root line Asciidoctor consumes without ending the header: a comment or an attribute entry. */
function isHeaderMetadataLine(line: string): boolean {
  return COMMENT_LINE_RE.test(line) || ATTR_ENTRY_RE.test(line);
}

/** True for a line the preprocessor resolves before the header parser sees it: an include or a conditional. */
function isPreprocessorLine(line: string): boolean {
  return INCLUDE_LINE_RE.test(line) || /^[ \t]*(?:if(?:def|ndef|eval)|endif)::/.test(line);
}

/**
 * True for a block attribute line that names a block style (`[abstract]`, `[source,ruby]`), as opposed
 * to an anchor, an id or a role (`[[top]]`, `[#top]`, `[.lead]`). Asciidoctor reads a title under a
 * style as a level-0 section, not as the document title, and parses no header.
 */
function namesBlockStyle(line: string): boolean {
  if (!BLOCK_ATTRIBUTE_LINE_RE.test(line) || line.startsWith('[[')) return false;
  const first = line.slice(1, line.lastIndexOf(']')).split(',')[0].trim();
  return /^[A-Za-z]/.test(first) && !first.includes('=');
}

// The phase after a header line that is neither blank, a comment nor an attribute entry: the author line,
// then the revision line, then the body.
const HEADER_LINE_AFTER = { author: 'revision', revision: 'after', after: 'body' } as const;

/**
 * Follows Asciidoctor's document-header parse over the root file, one line at a time, so hide mode can
 * keep placeholder blocks out of the header.
 *
 * Above the title, blank, comment, attribute-entry and block-attribute lines and comment blocks are
 * skipped; a block style or a block title over the title makes it a section, so there is no header.
 * After the title, attribute entries, comments and comment blocks are consumed between an author line
 * and a revision line (each simply the next line that is not blank: Asciidoctor's revision pattern
 * accepts almost any text), and the header ends at a blank line or at the first other line after them.
 * A hidden include contributes only attribute entries, so an include or conditional line never moves
 * the walk.
 */
class HeaderWalk {
  private phase: 'pre' | 'author' | 'revision' | 'after' | 'body' = 'pre';
  /** True once a block style line has been read above the title. */
  private styled = false;
  /**
   * True while an untitled document still sits in a run of attribute entries, with nothing but
   * entries and comment lines since: an include there is part of the header, as one under a title is.
   * A blank line or a block attribute line ends the run.
   */
  private entryRun = false;
  /** True when the next line underlines the title just read. */
  private titleUnderline = false;
  /** The fence of the comment block the walk is inside, or `null`. */
  private commentFence: string | null = null;

  /**
   * Moves past `lines[index]`.
   *
   * @param lines - Every line of the root file.
   * @param index - The line being read; called once per line of an active region, in order.
   */
  advance(lines: readonly string[], index: number): void {
    // Asciidoctor strips trailing whitespace from every line before it reads one.
    const line = lines[index].trimEnd();
    if (this.phase === 'body') return;
    if (this.passesComment(line)) return;
    if (isPreprocessorLine(line)) return;
    if (this.titleUnderline) {
      this.titleUnderline = false;
      return;
    }
    if (this.phase === 'pre') this.readAboveTitle(line, lines.at(index + 1));
    else if (line === '') this.phase = 'body';
    else if (!isHeaderMetadataLine(line)) this.phase = HEADER_LINE_AFTER[this.phase];
  }

  /** Moves past a line in a comment block, or the fence that opens one. */
  private passesComment(line: string): boolean {
    if (this.commentFence === null) {
      if (!COMMENT_FENCE_RE.test(line)) return false;
      this.commentFence = line;
    } else if (line === this.commentFence) {
      this.commentFence = null;
    }
    return true;
  }

  /** Reads a line that may be the title, or stand above it. */
  private readAboveTitle(line: string, below: string | undefined): void {
    // A title over its underline (`Guide` over `=====`) opens a header as `= Guide` does.
    this.titleUnderline = below !== undefined && setextTitleLevel(line, below) === 0;
    this.entryRun = ATTR_ENTRY_RE.test(line) || (this.entryRun && COMMENT_LINE_RE.test(line));
    if (this.titleUnderline || DOCUMENT_TITLE_RE.test(line)) this.phase = this.styled ? 'body' : 'author';
    else if (namesBlockStyle(line)) this.styled = true;
    else if (line !== '' && !isHeaderMetadataLine(line) && !BLOCK_ATTRIBUTE_LINE_RE.test(line)) this.phase = 'body';
  }

  /**
   * Whether the walk is still above the document title, where it is not yet known whether a header
   * follows.
   *
   * @returns `true` before the title, or the first body line, has been read.
   */
  isAboveTitle(): boolean {
    return this.phase === 'pre';
  }

  /**
   * Whether the walk is inside a comment block, where an include shows nothing.
   *
   * @returns `true` between the fences of a comment block in or above the header.
   */
  isInComment(): boolean {
    return this.commentFence !== null;
  }

  /**
   * Whether the walk is inside the document header: under the title, or in the run of entries an
   * untitled document opens with.
   *
   * @returns `true` where a placeholder block would end the header.
   */
  isInHeader(): boolean {
    return this.phase === 'author' || this.phase === 'revision' || this.phase === 'after' ||
      (this.phase === 'pre' && this.entryRun);
  }
}

/** Block attributes that may make a comment of the paragraph below; a reference may stand for the style. */
const MAY_BE_COMMENT_RE = /^\[.*(?:comment|\{)/;

/**
 * A line that Asciidoctor reads and drops, as every render sets a backend. It marks the end of an included file where
 * that end changes what Asciidoctor makes of the lines around it.
 */
const FILE_END = 'ifndef::backend[//]';

/** A line without the marks at its end by which the value of an attribute goes on over the next line. */
function withoutContinuation(line: string): string {
  let end = line.trimEnd().length;
  while (line.slice(end - 2, end) === ' \\') {
    end -= 2;
    while (line[end - 1] === ' ' || line[end - 1] === '\t') end--;
  }
  return line.slice(0, end);
}

/**
 * Assemble the document rooted at `rootPath`, inlining sandbox-approved includes.
 *
 * @param rootPath - The project-relative path of the root (main) file.
 * @param dependencies - Injected I/O (`readFile`), sandbox path policy (`resolveSandboxedPath`), and
 *   hidden-include placeholder builder (`buildPlaceholder`). No path policy or I/O is hard-coded here.
 * @param options - Optional `maxDepth` (default 64) bounding include nesting, `maxExpansions`
 *   (default 10000) — a GLOBAL ceiling on the total number of include expansions guarding against
 *   exponential fan-out (a file re-included along many paths) that the per-chain cycle guard cannot
 *   catch — and `seedAttributes`:
 *   the attribute state already in effect when the root's content begins but NOT written as `:name:`
 *   lines in the source — the renderer's intrinsics (`backend-html5`, `filetype-html`, `doctype-article`,
 *   …) and any API-seeded values. They must be in scope so conditional include-gating and `{attr}`
 *   target substitution agree with the eventual render; an in-document entry still overrides a seed
 *   (document order wins). Defaults to ∅. `showIncludes` (default `undefined`, treated as `true`)
 *   controls hide mode: when `false`, included file bodies are suppressed and replaced with a
 *   passthrough placeholder block, while attribute-entry lines are still emitted so the renderer
 *   resolves attribute state correctly.
 * @returns The assembled content and the list of unresolved/rejected directives.
 */
export function assembleIncludes(
  rootPath: string,
  dependencies: AssembleIncludesDependencies,
  options: AssembleIncludesOptions = {},
): AssembleIncludesResult {
  const { resolveSandboxedPath, buildPlaceholder } = dependencies;
  const maxDepth = options.maxDepth ?? MAX_INCLUDE_DEPTH;
  const maxExpansions = options.maxExpansions ?? MAX_INCLUDE_EXPANSIONS;
  const maxIncludedCharacters = options.maxIncludedCharacters ?? MAX_INCLUDED_CHARACTERS;
  // Total include expansions performed so far, across every path of the walk — the global fan-out budget.
  let expansions = 0;
  // Characters the expanded includes took so far, across every path of the walk — the global size budget.
  let includedCharacters = 0;
  // Characters of the files of which some lines were asked for, each time all of them: they are looked through for these.
  let searchedCharacters = 0;
  const unresolved: AssembledIncludeRejection[] = [];
  // Attribute values accumulate across the assembled tree so `include::{partsdir}/x.adoc[]`
  // resolves like Asciidoctor (document order; a parent's definitions are in scope for its includes).
  // Seeded with the attributes already in effect at the root (intrinsics + API attributes) so gating
  // and path substitution match the render; in-document entries override them in document order.
  const attributes = new CountedValues(options.seedAttributes);
  // What conditions read: `attributes`, with the doctype flags following the doctype in effect.
  const conditionScope = gatingScope(attributes);
  // When false, hide included bodies and emit attribute-entry lines only.
  const hideMode = options.showIncludes === false;
  // The render has these values itself: the built-in ones, those it starts with, and those with a character that it
  // replaces in an entry. In a line of the text it would replace that once more.
  const isLeftToRender = (name: string): boolean => {
    const value = attributes.get(name);
    return value === undefined || value === options.seedAttributes?.get(name) || /[&<>]/.test(value);
  };
  // By how many characters the values have made the lines of the text longer. What comes behind the limit stays as it is
  // written, for the render to replace.
  let grownBy = 0;
  const withValues = (line: string): string => {
    if (grownBy > MAX_LENGTH_OF_VALUES) return line;
    const shown = substitutePathAttributes(line, attributes, isLeftToRender);
    grownBy += Math.max(0, shown.length - line.length);
    return shown;
  };
  // Source-map accumulator: collects one entry per assembled output line when withSourceMap is true.
  // Indexed in the same order as content.split('\n'). Null when not requested (avoids overhead).
  const withSM = options.withSourceMap === true;
  const sourceMapAccumulator: AssembledSourceMapEntry[] = [];

  // A file can be included thousands of times: it is read and taken apart once.
  const contents = new Map<string, string | null>();
  const readFile = (path: string): string | null => {
    const known = contents.get(path);
    if (known !== undefined) return known;
    const content = dependencies.readFile(path);
    contents.set(path, content);
    return content;
  };
  const fileLines = new FileLines();

  const root = readFile(rootPath);
  if (root === null) return { content: '', unresolved: [{ from: '', target: rootPath, reason: 'not-found' }], files: new Map() };
  const files = new Map([[rootPath, 1]]);
  // The PDF comes from Asciidoctor itself, which differs from Asciidoctor.js in a few rules.
  const isPdf = attributes.get('backend') === 'pdf';
  // Asciidoctor reads a delimited block or a list item to its end before it applies the entries in it, so an
  // include in there returns to the level offset from above it: the entry that does so, or undefined outside.
  let resetAbove: string | undefined;
  let whole = 0;
  // The level offset at the end of the file expanded last.
  let reached = 0;

  // `lines` are those of the root, or what Asciidoctor puts in the place of an include, each with where it
  // comes from; one without a file stands for the include itself. The result is null when no line is left,
  // which is not the same as one blank line.
  // `startOffset` is the level offset in effect above them. An entry in an included file counts for the rest
  // of that file only, unless the include has a level offset of its own, whose entries stand among the lines.
  // `emit` controls whether non-attribute lines are included in the output. When `false` (used for
  // hidden subtrees in hide mode), only attribute-entry lines are emitted so the attribute state
  // is preserved for downstream content while the body is suppressed.
  // `blocks` follows the blocks of the output, and in a hidden subtree those of the text left out.
  const expand = (
    path: string,
    stack: readonly string[],
    depth: number,
    startOffset: number,
    lines: readonly SourceLine[],
    emit: boolean,
    sources: AssembledSourceMapEntry[] | null,
    blocks: TopLevelBlocks,
  ): string | null => {
    const texts = lines.map((line) => line.text);
    const includer = stack.at(-2) ?? path;
    const noteSource = (index: number): void => {
      const { file, number } = lines[index];
      sources?.push({ path: file ?? includer, sourceLine: number });
    };
    // What stands in the output for an include comes from the line of its directive, all of it.
    const noteDirective = (piece: string, directiveLine: number): void => {
      if (sources === null) return;
      for (let rest = piece.split('\n').length; rest > 0; rest -= 1) sources.push({ path, sourceLine: directiveLine });
    };
    const out: string[] = [];
    let offset = startOffset;
    // A stack of open conditional regions within THIS file (the shared gating authority), each marked
    // active/inactive at the point it opened (evaluated against the document-order attribute state then
    // in scope). An include is gated only when EVERY enclosing region is active; a single inactive
    // ancestor suffices to skip it. An empty/unparseable opener (`ifeval::[]`) still balances its
    // `endif`. The directive lines that open/close regions are still emitted verbatim for the renderer.
    const conditionals = new ConditionalRegionStack();
    // A passthrough block inside the root's document header is not parsed as a block: the header takes
    // its opening `++++` as an author or revision line, which leaves every later `++++` paired with the
    // wrong partner and turns each later placeholder into escaped text. A hidden include in the header
    // therefore contributes only its attribute entries. Only the root can have a header.
    const header = depth === 0 ? new HeaderWalk() : null;
    // Source code in a listing is text, whatever its lines look like. Asciidoctor, which would read this
    // output as one AsciiDoc file, shows an escaped directive as it was written.
    if (depth > 0 && blocks.isInVerbatim() && !holdsDirectives(path)) {
      for (const text of texts) blocks.read(text);
      reached = startOffset;
      if (!emit) return null;
      for (const index of lines.keys()) noteSource(index);
      return texts.map((line) => DIRECTIVE_LINE_RE.test(line.trimEnd()) ? `\\${line}` : line).join('\n');
    }

    // Placeholders held back above the title until it is known whether a header follows: the title
    // drops them (they would sit in the header), the first body line lets them out just before it.
    const pending: { block: string; directiveLine: number; at: number }[] = [];
    // Lets each held placeholder out where its include stood, above the run of anchor, block attribute
    // and comment lines that ends its stretch of output: those belong to the block that comes next (the
    // next held include, or the first body block), not to this placeholder.
    const releasePending = (): void => {
      if (pending.length === 0) return;
      // Attribute entries a later held include contributed are header material: every placeholder above the
      // last one goes below it, and below the lines its value goes on over.
      const lastEntry = out.findLastIndex((piece) => holdsAttributeEntry(piece)) + 1;
      let entriesEnd = lastEntry;
      while (entriesEnd > 0 && entriesEnd < out.length && VALUE_CONTINUATION_RE.test(out[entriesEnd - 1])) entriesEnd++;
      let belowEntries = entriesEnd;
      while (belowEntries < out.length && out[belowEntries].trim() === '') belowEntries++;
      // Last first, as none may come below the one that follows it.
      const places: number[] = [];
      let below = out.length;
      for (const [index, held] of [...pending.entries()].toReversed()) {
        const end = pending[index + 1]?.at ?? out.length;
        let at = end;
        while (at > held.at && (BLOCK_ATTRIBUTE_LINE_RE.test(out[at - 1]) || COMMENT_LINE_RE.test(out[at - 1]) || out[at - 1].trim() === '')) at--;
        while (at < end && out[at].trim() === '') at++;
        if (lastEntry > held.at && at < entriesEnd) at = Math.min(belowEntries, below);
        below = at;
        places[index] = at;
      }
      const pieces = out.splice(0);
      const origins = sources?.splice(0) ?? [];
      let next = 0;
      let line = 0;
      for (let at = 0; at <= pieces.length; at++) {
        for (; places[next] === at; next++) {
          out.push(pending[next].block);
          noteDirective(pending[next].block, pending[next].directiveLine);
        }
        if (at === pieces.length) break;
        out.push(pieces[at]);
        const from = line;
        line += pieces[at].split('\n').length;
        for (const origin of origins.slice(from, line)) sources?.push(origin);
      }
      pending.length = 0;
    };

    // The hide-mode placeholder for one include, attributed to its directive line; nothing where it
    // would break the document header or stand in a comment block, and held back above the title.
    // In the entries an untitled document opens with, an include that brings text, or cannot be read, stands in the body, unless a title follows.
    const placeholder = (target: string, directiveLine: number, included?: readonly SourceLine[]): string[] => {
      if (header?.isInComment()) return [];
      if (header?.isInHeader() && !(header.isAboveTitle() && (included === undefined || holdsBody(included)))) return [];
      const block = buildPlaceholder(target);
      if (header?.isAboveTitle()) {
        pending.push({ block, directiveLine, at: out.length });
        return [];
      }
      blocks.read(block);
      noteDirective(block, directiveLine);
      return [block];
    };

    // Resolve + expand a single include target (sandbox-confined) at the current `offset`, returning
    // the pieces to emit: what the include brings, or nothing, or a single "Unresolved directive" marker
    // line when the target is rejected/cyclic/too deep/missing.
    // For a whole-line include and one a single-line conditional holds.
    // `directiveLine` is the 1-based source line of the include directive in the current file, used
    // to attribute synthesized/placeholder lines in the source map.
    const expandIncludeLine = (rawTarget: string, attributeList: string, directiveLine: number): string[] => {
      const refuse = (reason: string, shownTarget: string, isOptional = false): string[] => {
        unresolved.push({ from: path, target: rawTarget, reason });
        if (!emit) return [];
        if (hideMode) return placeholder(shownTarget, directiveLine);
        if (isOptional) return [];
        const marker = `Unresolved directive in ${path} - include::${rawTarget}[]`;
        blocks.read(marker);
        noteDirective(marker, directiveLine);
        return [marker];
      };
      const target = substitutePathAttributes(rawTarget, attributes);
      // Asciidoctor refuses to include a target it reads as a URL (`ch:one.adoc`), and so does the app.
      const resolved = readsAsUri(target) ? URI_TARGET : resolveSandboxedPath(path, target);
      if (!resolved.ok) return refuse(resolved.reason, rawTarget);
      if (stack.includes(resolved.path)) return refuse('cycle', resolved.path);
      if (depth + 1 > maxDepth) return refuse('depth', resolved.path);
      const listed = readAttributeList(substitutePathAttributes(attributeList, attributes));
      const rawContent = readFile(resolved.path);
      if (rawContent === null) return refuse('not-found', resolved.path, listed.has('optional-option'));
      // Global fan-out budget: the cycle guard above only blocks an ancestor-chain repeat, so a file
      // re-included along many sibling/diamond paths would otherwise expand exponentially. Once the
      // total budget is spent, refuse further expansions so the worker cannot be driven to OOM by
      // attacker-authored content. Only a real expansion (a found target) counts — a not-found read
      // above expands nothing, so it must not deplete the budget and gate off later valid includes.
      if (expansions >= maxExpansions) return refuse('limit', resolved.path);
      // The size budget: what the include takes counts, so a large file included many times cannot build an
      // unbounded document. A whole file that is too large is refused before it is taken apart.
      const exceedsBudget = (size: number): boolean => includedCharacters + size > maxIncludedCharacters;
      const isWhole = !['lines', 'tag', 'tags'].some((name) => listed.has(name));
      if (isWhole && exceedsBudget(rawContent.length)) return refuse('limit', resolved.path);
      if (asksForPart(listed)) {
        searchedCharacters += rawContent.length;
        if (searchedCharacters > MAX_SEARCHED_CHARACTERS) return refuse('limit', resolved.path);
      }
      // An option for front matter does nothing in Asciidoctor itself.
      if (isPdf) listed.delete('skip-front-matter-option');
      const taken = [...includedLines(rawContent, resolved.path, holdsDirectives(resolved.path), listed, fileLines)];
      const size = taken.reduce((sum, { text }) => sum + text.length, Math.max(0, taken.length - 1));
      if (exceedsBudget(size)) return refuse('limit', resolved.path);
      expansions += 1;
      includedCharacters += size;
      if (!files.has(resolved.path)) files.set(resolved.path, sourceMapAccumulator.length + 1);

      // Of a hidden file only the entries are left, below its placeholder; what the file leaves open is not open
      // in the output, so its lines are followed apart from it. A file in a hidden one has no placeholder.
      const isShown = emit && !hideMode;
      const childBlocks = emit && hideMode ? blocks.copy() : blocks;
      const result = emit && hideMode ? placeholder(resolved.path, directiveLine, taken) : [];
      if (taken.length === 0) return result;
      // Asciidoctor puts the `leveloffset=` of an include around its lines as entries, set apart by blank lines.
      // An entry inside the file is not undone, and goes on below the include as any other does.
      const levelOffset = textOf(listed, 'leveloffset');
      const reset = resetAbove ?? resetEntry();
      // A level below 0 reads as a step from the one above it, so there the entries of a hidden file stand as well.
      const hasEntries = isShown || offset < 0;
      if (levelOffset !== undefined && hasEntries) {
        const added = (text: string): SourceLine => ({ text, file: null, number: directiveLine, from: 0 });
        taken.unshift(added(`:leveloffset: ${levelOffset}`), added(''));
        taken.push(added(''), added(reset));
      }
      if (levelOffset !== undefined && !hasEntries) childBlocks.read('');
      let child = expand(resolved.path, [...stack, resolved.path], depth + 1, offset, taken, isShown, isShown ? sources : null, childBlocks);
      if (levelOffset !== undefined && !hasEntries) childBlocks.read('');
      if (child === null) return result;
      if (levelOffset !== undefined && !hasEntries) {
        // The level offset returns below the entries, whatever block the file leaves open.
        child += `\n${reset}`;
        applyLineAttributes(reset, attributes);
        reached = applyLevelOffsetEntry(reset, reached);
      }
      // In a block it is less certain what in the file is an entry; there an entry can only lower a level by a
      // number below 0, not set it to one, so such a level is not returned to.
      if (offset < 0 || !blocks.isInBlock()) offset = reached;
      if (emit && hideMode) {
        blocks.read(child);
        noteDirective(child, directiveLine);
      }
      return [...result, child];
    };

    // The entry that returns to the level offset in effect.
    const resetEntry = (): string => (offset !== 0 || attributes.has('leveloffset') ? `:leveloffset: ${offset}` : ':leveloffset!:');
    // The last line of the document that is not blank.
    const lastLine = depth === 0 ? texts.findLastIndex((text) => text.trim() !== '') : -1;
    // How many lines Asciidoctor still looks ahead below `[comment]`, for the underline of a title. It does not
    // look past the end of an included file.
    let linesAhead = 0;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const block = blocks.wholeBlock();
      if (block !== whole) resetAbove = block === 0 ? undefined : resetEntry();
      whole = block;
      const line = texts[lineIndex];
      // Asciidoctor skips a comment block whole, directives and attribute entries included.
      const commentEnd = conditionals.isActive() ? blocks.commentEnd(texts, lineIndex) : -1;
      if (commentEnd !== -1) {
        for (; lineIndex <= commentEnd; lineIndex += 1) {
          blocks.read(texts[lineIndex]);
          if (!emit) continue;
          out.push(texts[lineIndex]);
          noteSource(lineIndex);
        }
        lineIndex = commentEnd;
        continue;
      }
      // Asciidoctor never sees the lines of an inactive conditional region, so they do not move the walks.
      // A single-line conditional (`ifdef::flag[text]`) is the text it holds when active, else nothing.
      const text = conditionals.isActive() ? lineAsRead(line, conditionScope) : null;
      if (header !== null && text !== null) {
        const wasAboveTitle = header.isAboveTitle();
        if (text === line) header.advance(texts, lineIndex);
        else header.advance([text], 0);
        if (wasAboveTitle && !header.isAboveTitle()) {
          if (header.isInHeader()) pending.length = 0;
          else releasePending();
        }
      }
      // A region opener (`ifeval::[expr]`, or empty-bracket `ifdef`/`ifndef`) or closer (`endif::[]`)
      // moves the shared region stack; in emit:true mode the directive line is emitted verbatim so
      // the renderer sees the conditional. In emit:false (hidden-subtree attribute scan) the directive
      // is NOT emitted — leaking child conditionals into the parent would corrupt its conditional state.
      // The single-line content form `ifdef::flag[text]` is deliberately NOT a region (no matching
      // endif) — it returns `null` here and falls through to be emitted as text.
      if (conditionals.applyLine(line, conditionScope) !== null) {
        if (emit) {
          out.push(line);
          noteSource(lineIndex);
        }
        continue;
      }
      // An include in a region the render skips, or in a single-line conditional it skips, is no match: its
      // target is never resolved or read. Behind a blank a directive is text, and so it is in front of one that
      // Asciidoctor does not trim, which Asciidoctor.js does in a table cell.
      const trims = !isPdf && blocks.isInTable();
      const isWhole = text !== null && /^\S/.test(text) && (trims || withoutTrailingBlanks(text).endsWith(']'));
      const match = isWhole ? includeAsRead(line, text) : null;
      // An attribute entry in a listing, literal or passthrough block, or in the middle of a paragraph, is text.
      const isShown = blocks.isInVerbatim();
      const isText = isShown || blocks.nextPlace(text ?? '') === 'text';
      const movesLevel = !isText && !blocks.isInTable();
      if (match === null && text !== null) blocks.read(text);
      if (!match) {
        const goesOnAbove = linesAhead === 2 && (line.trim() === '' || BLOCK_ATTRIBUTE_LINE_RE.test(line) || isHeaderMetadataLine(line));
        linesAhead = goesOnAbove || MAY_BE_COMMENT_RE.test(line) ? 2 : linesAhead - 1;
        if (text === null) {
          // Asciidoctor never reads a line of a region it skips, or the content of a single-line
          // conditional it skips, so it sets no attribute, moves no offset and includes nothing here
          // either. Shown, the line stays for the renderer, which skips it too; in a hidden subtree, whose
          // conditionals are not emitted, it is dropped, or the renderer would apply it.
          if (emit) {
            out.push(line);
            noteSource(lineIndex);
          }
          continue;
        }
        // A wrapping attribute value (`:name: value \` continued on the next line) must be JOINED
        // before tracking, because applyLineAttributes works on a single physical line and would
        // otherwise track only the first fragment (with the trailing `\`). Each physical line is still
        // emitted verbatim so the renderer performs its own native join and `data-source-line` mapping
        // is preserved — only the value the assembler TRACKS is joined.
        // Attribute-set continuation lines are always emitted (even in emit:false mode) because they
        // constitute attribute-entry lines that must survive into the assembled output.
        const setEntry = isText ? null : ATTR_SET_LINE_RE.exec(text);
        if (setEntry !== null && VALUE_CONTINUATION_RE.test(setEntry[2])) {
          // The renderer reads a single-line conditional itself. A hidden subtree emits no conditional, so
          // there its text stands in its place.
          let piece = emit ? line : text;
          noteSource(lineIndex);
          const { value, last } = wrappedValue(setEntry[2], texts, lineIndex, isPreprocessorLine);
          while (lineIndex < last) {
            out.push(piece);
            lineIndex += 1;
            piece = texts[lineIndex];
            blocks.read(piece);
            noteSource(lineIndex);
          }
          // The lines of a hidden file do not follow in the output, so the value ends here.
          const isCutOff = !emit || (hideMode && INCLUDE_LINE_RE.test(texts[lineIndex + 1] ?? ''));
          out.push(isCutOff ? withoutContinuation(piece) : piece);
          applyLineAttributes(`:${setEntry[1]}: ${withoutContinuation(value)}`, attributes);
          if (movesLevel) offset = applyLevelOffsetEntry(text, offset);
          continue;
        }
        // Apply this line's attribute effects in document order so an include sees only the
        // attributes defined ABOVE it (as in Asciidoctor): set/unset and inline
        // `{set:}` all count, with soft-set precedence. A parent's definitions persist into its
        // includes, but an attribute defined (or unset) after an include is not in scope for it.
        if (emit) {
          if (!isShown) applyLineAttributes(text, attributes, isText, blocks.isBelowHeader());
          // Track the attribute-form `:leveloffset:` in effect so a later include's restoration knows
          // the enclosing offset to return to. The line itself is still emitted for the renderer.
          if (movesLevel) offset = applyLevelOffsetEntry(text, offset);
          // In hide mode, substitute known attribute references in prose lines so the assembled
          // content already reflects the values defined by hidden includes — the writer sees resolved
          // values in the preview rather than raw `{attr}` placeholders.
          // Attribute-entry lines are emitted verbatim (they define attributes, not reference them);
          // non-entry prose lines have their `{name}` refs expanded against the current attribute map.
          // A listing shows its lines as they are.
          const emittedLine =
            hideMode && !isShown && !ATTR_ENTRY_RE.test(text)
              ? withValues(line)
              : line;
          out.push(emittedLine);
          noteSource(lineIndex);
        } else {
          // emit:false — keep bookkeeping but only emit attribute-entry lines.
          if (isShown) continue;
          const isAttributeEntry = !isText && ATTR_ENTRY_RE.test(text);
          const changed = applyLineAttributes(text, attributes, isText, blocks.isBelowHeader());
          if (movesLevel) offset = applyLevelOffsetEntry(text, offset);
          if (isAttributeEntry) {
            // Attribute-entry lines are always emitted so the renderer sees them in document order.
            out.push(text);
          } else {
            // Prose line: an entry for each attribute its text sets or unsets, so that the change reaches the render.
            out.push(...changed);
          }
        }
        continue;
      }
      out.push(...expandIncludeLine(match[1].trim(), match[2], lines[lineIndex].number));
      // Asciidoctor keeps the blank lines at the end of the document where an include brings them.
      const last = out.at(-1);
      const endsBlank = lineIndex === lastLine && (last === '' || last?.endsWith('\n') === true);
      if (emit && !hideMode && (linesAhead > 0 || endsBlank)) {
        out.push(FILE_END);
        noteSource(lineIndex);
      }
    }
    // No title came, so no header: the held placeholders follow everything else.
    releasePending();
    reached = offset;
    return out.length === 0 ? null : out.join('\n');
  };

  const sources = withSM ? sourceMapAccumulator : null;
  const rootLines = root.replace(/^\uFEFF/, '').split('\n').map((text, index) => ({ text, file: rootPath, number: index + 1, from: 0 }));
  // The level offset the render starts with: that of the project, or of where a file shown on its own is included.
  const startOffset = Number.parseInt(attributes.get('leveloffset') ?? '0', 10) || 0;
  const assembled = expand(rootPath, [rootPath], 0, startOffset, rootLines, true, sources, new TopLevelBlocks(isPdf)) ?? '';
  // Asciidoctor strips the byte order mark a document may start with. One that comes first only because the
  // includes above it bring no line is text, and stays.
  const content = assembled.startsWith('\uFEFF') ? `\uFEFF${assembled}` : assembled;
  return withSM ? { content, unresolved, files, sourceMap: { lineToSource: sourceMapAccumulator } } : { content, unresolved, files };
}
