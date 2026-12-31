import { ProjectId } from '../../value-objects/ids/project-id';
import { FileNodeId } from '../../value-objects/ids/file-node-id';
import { FileNodeRepository } from '../../ports/file-tree/file-node.repository';
import { ProjectRepository } from '../../ports/project/project.repository';
import { ProjectRenderConfigRepository } from '../../ports/project/project-render-config.repository';
import { ProjectFileStore } from '../../ports/storage/project-file-store';
import { CollaborativeContentEditor } from '../../ports/storage/collaborative-content-editor';
import { Logger } from '../../ports/observability/logger';
import type { TextRange } from '../../types/asciidoc';
import {
  placesOfTargets,
  readsAsUri,
  referenceFormOf,
  referenceTargetFor,
  substitutePathAttributes,
  type FoundUse,
} from '@asciidocollab/asciidoc-core';
import { imageTargetFor, resolveImageTarget } from '../../services/asciidoc-path';
import type { RenderAttributesOf } from '../content/project-render-options';
import type { LiveContentDeps } from '../content/live-content';
import { scanProject, type ProjectIds } from '../content/project-ids';
import { decodedTarget, resolveSandboxedPath, type SandboxedPathResult } from '../../value-objects/files/sandboxed-path';
import { relativeProjectPath } from '../../value-objects/files/relative-project-path';
import { rangeOfName } from '../content/name-range';
import { rewriteFile } from '../content/rewrite-file';
import type { TextEdit } from '../../text/carry-over';

/** What an include of a target Asciidoctor reads as a URL resolves to: no project file. */
const URI_TARGET: SandboxedPathResult = { ok: false, reason: 'remote' };

/** Strip leading slashes so a `/docs/a.adoc` FilePath becomes the sandbox-relative `docs/a.adoc`. */
export function stripLeadingSlash(path: string): string {
  return path.replace(/^\/+/, '');
}

/** Dependencies the cross-file reference rewrite needs, all injected at the composition root. */
export interface ReferenceRewriteDeps {
  /** Lists the project's file nodes to scan for references. */
  fileNodeRepo: FileNodeRepository;
  /** Reads/writes the persisted file content being rewritten. */
  fileStore: ProjectFileStore;
  /**
   * Optional: resolves a file node's collaborative {@link Document}. When provided together with
   * {@link collaborativeContentEditor}, a referencing file that has a Document is rewritten through
   * the Yjs source of truth instead of the file store (avoiding the live-clobber bug).
   */
  documentRepo?: LiveContentDeps['documentRepo'];
  /** Optional: applies the rewrite to a document's live Yjs content (source of truth). */
  collaborativeContentEditor?: CollaborativeContentEditor;
  /**
   * Optional: reads the live Yjs content of an open referencing file. When supplied (with
   * {@link documentRepo}), the SCAN reads that live content — exactly what the editor shows —
   * instead of the possibly-stale file store, so a reference the user just typed but has not saved
   * is still found and rewritten. Mirrors the symbol-rename scan (see {@link resolveFileContents}).
   */
  collaborativeContentReader?: LiveContentDeps['collaborativeContentReader'];
  /** Optional logger for live-read fallbacks. */
  logger?: Logger;
  /**
   * Optional: supplies the project's main file, whose `:imagesdir:` (and any set above an include)
   * reaches the files it includes, so an image reference in an included file resolves as rendered.
   */
  projectRepo?: Pick<ProjectRepository, 'findById'>;
  /** Optional: supplies the project's render options, the defaults a document can override. */
  renderConfigRepo?: Pick<ProjectRenderConfigRepository, 'findByProjectId'>;
  /**
   * Optional: the attributes a saved render configuration sets, as the renderer receives them (lowercase
   * name → value, without the soft-default `@`). Without it only the `imagesdir` option counts.
   */
  renderAttributes?: RenderAttributesOf;
}

export type { RenderAttributesOf } from '../content/project-render-options';

/** A reference that names a file. */
interface PathReference extends Pick<FoundUse, 'folders' | 'isUnsure'> {
  readonly kind: 'xref' | 'include' | 'image';
  /** As it is written, without the attributes of the macro. */
  readonly target: string;
  /** The whole macro or link. */
  readonly range: TextRange;
}

/** The references in one file that name another one, by their order in the text. */
async function pathReferencesIn(ids: ProjectIds, fileId: string, content: string): Promise<PathReference[]> {
  // Only a file with a link has to be read for its ids as well.
  const names = /<<|xref:/.test(content) ? await ids.idsIn(fileId) : null;
  const uses = await ids.usesIn(fileId);
  return [
    ...(names?.references ?? []).map(({ target, range }): PathReference => ({ kind: 'xref', target, range })),
    ...uses.flatMap(({ kind, name, whole, folders, isUnsure }): PathReference[] => (kind === 'image' || kind === 'include' ? [{ kind, target: name, range: whole, folders, isUnsure }] : [])),
  ].toSorted((one, other) => one.range.from - other.range.from);
}

/** No attributes of the document's own, so only Asciidoctor's built-in character attributes apply. */
const NO_DOCUMENT_ATTRIBUTES: ReadonlyMap<string, string> = new Map();

/** An attribute reference, which makes a target a template the rewrite cannot keep. */
const ATTRIBUTE_REFERENCE = /\{[A-Za-z0-9][\w-]*\}/;

/** The path in a reference's target, without the `#fragment` of a cross reference; `''` when it names no file. */
function pathPartOf(reference: PathReference): string {
  if (reference.kind === 'include' || reference.kind === 'image') return reference.target;
  // xref: `path.adoc#frag`, `#frag` (same file), or a bare `id` (same file).
  const hashIndex = reference.target.indexOf('#');
  const path = hashIndex === -1 ? reference.target : reference.target.slice(0, hashIndex);
  // Only a target that looks like a path (has an extension or a directory separator) is a
  // cross-file reference; a bare `<<intro>>` is a same-file anchor and must be left alone.
  return path.includes('/') || path.includes('.') ? path : '';
}

/**
 * Whether some `imagesdir` could point an image target at a file the rename changes. Used when an include above
 * the macro was too much to read: what that include sets is unknown, so any folder may sit
 * in front of the target, and `..` segments may climb out of it.
 */
function anyFolderReaches(target: string, pathChanges: ReadonlyMap<string, string>): boolean {
  if (readsAsUri(target)) return false;
  // Whatever comes before the last `..` climbs into the unknown folder; only what follows it is known.
  const segments = target.split('/');
  const tail = segments.slice(segments.lastIndexOf('..') + 1).filter((segment) => segment !== '' && segment !== '.').join('/');
  if (tail === '') return false;
  return [...pathChanges.keys()].some((path) => path === tail || path.endsWith(`/${tail}`));
}

/**
 * Whether a rewritten image target still names, in every render, the file that render read before the
 * rename (at its new path when the rename moved it). Renders that resolve the macro against different
 * `imagesdir` values, the PDF or one with other conditions, can disagree, and a target that follows the rename in one
 * must not break the other.
 * A render whose old target names no file in the project showed no picture, so it has nothing to lose.
 */
function everyRenderFollows(
  before: string,
  after: string,
  scopes: readonly ReadonlyMap<string, string>[],
  pathChanges: ReadonlyMap<string, string>,
  filePaths: ReadonlySet<string>,
): boolean {
  return scopes.every((scope) => {
    const was = resolveImageTarget(before, scope);
    if (!was.ok || (!filePaths.has(was.path) && !pathChanges.has(was.path))) return true;
    const now = resolveImageTarget(after, scope);
    return now.ok && now.path === (pathChanges.get(was.path) ?? was.path);
  });
}

/** Finds out whether a target can name one of some files, whatever folder it is looked for in: it ends with the same name. */
function namesOneOf(paths: Iterable<string>): (target: string) => boolean {
  const names = new Set([...paths].map((path) => path.slice(path.lastIndexOf('/') + 1)));
  const isNamed = (path: string): boolean => names.has(path.trim().replaceAll('\\', '/').split('/').findLast((part) => part !== '' && part !== '.') ?? '');
  return (target) => {
    const spelled = decodedTarget(substitutePathAttributes(target, NO_DOCUMENT_ATTRIBUTES));
    return isNamed(spelled) || isNamed(spelled.split('#', 1)[0]);
  };
}

/** A reference that was left as it was, now pointing nowhere. */
export interface ReferenceWarning {
  /** Project-relative path of the file that holds the reference. */
  readonly path: string;
  /** Why it was left, one sentence that names the file. */
  readonly message: string;
}

/**
 * Rewrite `include::`/`image::`/`xref:` targets across the project after one or
 * more files change path, so the references keep resolving. Only
 * targets that resolve (sandbox-confined) to a changed path are touched. An include or xref target is
 * relative to the referencing file; an image target is relative to the project root plus the
 * `:imagesdir:` in effect at the macro, on the page and in the PDF and with any setting of the conditions
 * that shows it. In a file that itself changed its path, an include or xref still means what it meant where the
 * file was. A reference that cannot be safely rewritten is reported as a warning rather than silently
 * broken.
 *
 * @param deps - Injected repositories and file store.
 * @param projectId - The project whose files are scanned.
 * @param pathChanges - Map of old → new project-relative (no leading slash) paths.
 * @returns The number of files rewritten and any unresolved-reference warnings.
 */
export async function rewriteReferencesForPathChanges(
  deps: ReferenceRewriteDeps,
  projectId: ProjectId,
  pathChanges: Map<string, string>,
): Promise<{ rewrittenFiles: number; warnings: ReferenceWarning[] }> {
  if (pathChanges.size === 0) return { rewrittenFiles: 0, warnings: [] };

  const nodes = await deps.fileNodeRepo.findByProjectId(projectId);
  let rewrittenFiles = 0;
  const warnings: ReferenceWarning[] = [];
  const previousPaths = new Map([...pathChanges].map(([before, after]) => [after, before]));
  const filePaths = new Set(nodes.filter((node) => node.type.value === 'file').map((node) => stripLeadingSlash(node.path.value)));

  // Read each file's CURRENT content for the scan: live Yjs content for a file open in a collab
  // room (so an unsaved reference is still found), else the file store. Built once, reused per file.
  // The includes in it lead to where the files were.
  const mayChange = namesOneOf(pathChanges.keys());
  const { scanned, projectIds } = await scanProject(deps, projectId, nodes, {
    uses: { isAsked: ({ kind, name }) => (kind === 'image' || kind === 'include') && mayChange(name), placesIn: placesOfTargets(mayChange, ['image::', 'image:', 'include::']), areImagesAsked: true },
    ids: [{ isAsked: () => false, isAskedLink: mayChange, placesIn: placesOfTargets(mayChange, ['xref:', '<<']), titlesIn: () => [] }],
  }, previousPaths);
  const { renderOptions } = projectIds;

  for (const { node, ...file } of scanned) {
    const fromPath = stripLeadingSlash(node.path.value);
    const previousPath = previousPaths.get(fromPath) ?? fromPath;

    // The references to change in a text of this file, and those that can not be.
    const scan = async (content: string): Promise<{ edits: readonly TextEdit[]; left: ReferenceWarning[] }> => {
      const left: ReferenceWarning[] = [];
      const ids = projectIds.with(node.id.value, content);
      const edits: TextEdit[] = [];
      for (const reference of await pathReferencesIn(ids, node.id.value, content)) {
        const pathPart = pathPartOf(reference);
        if (pathPart === '') continue;
        // A target with `{attr}` references is templated; we can't rewrite it to a literal
        // relative path without losing the variable, so leave it untouched on move/rename. The
        // built-in character attributes (`{startsb}`) are no variable: they only spell a character.
        const spelled = substitutePathAttributes(pathPart, NO_DOCUMENT_ATTRIBUTES);
        if (ATTRIBUTE_REFERENCE.test(spelled)) continue;

        // An image resolves from the project root plus the `:imagesdir:` in effect at the macro; an
        // include or xref from the referencing file's folder.
        // The folder of the page, unless only that of the PDF points the image at a changed file.
        const folders = [...new Set([...(reference.folders?.html ?? []), ...(reference.folders?.pdf ?? [])])];
        const scopes = folders.length === 0 ? [renderOptions] : folders.map((folder) => new Map([['imagesdir', folder]]));
        // Below an include that was too much to read, the folder the image resolves against is unknown:
        // warn about any image some folder could point at a changed file, and touch none.
        if (reference.isUnsure) {
          if (anyFolderReaches(spelled, pathChanges)) {
            left.push({ path: fromPath, message: `${fromPath} still refers to "${pathPart}": it includes too much to work out which images folder applies there.` });
          }
          continue;
        }
        const scope = scopes.find((candidate) => {
          const target = resolveImageTarget(spelled, candidate);
          return target.ok && pathChanges.has(target.path);
        }) ?? scopes[0];
        const resolveTarget = (target: string, from = fromPath) => {
          if (reference.kind === 'image') return resolveImageTarget(target, scope);
          // An include Asciidoctor reads as a URL (`ch:one.adoc`) names no file; a cross reference is a path.
          if (reference.kind === 'include' && readsAsUri(target)) return URI_TARGET;
          return resolveSandboxedPath(from, target);
        };
        const now = resolveTarget(spelled);
        // In a file that moved, the target was written for the folder it was in; one that named nothing
        // there is read where the file is now.
        const meant = resolveTarget(spelled, previousPath);
        const resolved = meant.ok && (pathChanges.has(meant.path) || filePaths.has(meant.path)) ? meant : now;
        if (!resolved.ok) continue; // out-of-sandbox / unresolvable: not ours to touch
        const newRelative = pathChanges.get(resolved.path);
        if (newRelative === undefined) continue; // does not point at a changed file
        if (now.ok && now.path === newRelative) continue; // moved along with the file that names it

        const slice = content.slice(reference.range.from, reference.range.to);
        const unescaped = reference.kind === 'image'
          ? imageTargetFor(newRelative, scope)
          : relativeProjectPath(fromPath, newRelative);
        if (unescaped === null) {
          left.push({ path: fromPath, message: `${fromPath} still refers to "${pathPart}": its images folder is outside the project.` });
          continue;
        }
        // Escape what this kind of reference cannot hold (`[` ends every macro target, `#` starts an
        // xref's anchor), so every reader takes the new target back as the new file.
        const written = referenceTargetFor(unescaped, referenceFormOf(reference.kind, slice.trimStart()));
        if (!written.ok) {
          left.push({ path: fromPath, message: `${fromPath} still refers to "${pathPart}": ${written.reason}.` });
          continue;
        }
        const newTarget = written.target;
        // Refuse to write a target that would not resolve back to the new location.
        const verification = resolveTarget(newTarget);
        if (!verification.ok || verification.path !== newRelative) {
          left.push({ path: fromPath, message: `${fromPath} still refers to "${pathPart}": no reference written there resolves to the new location.` });
          continue;
        }
        if (reference.kind === 'image' && !everyRenderFollows(spelled, newTarget, scopes, pathChanges, filePaths)) {
          left.push({ path: fromPath, message: `${fromPath} still refers to "${pathPart}": it is read from different folders in the PDF or under another condition, and no one target follows the rename in all of them.` });
          continue;
        }

        const place = rangeOfName(content, reference.range, pathPart);
        if (place !== null && newTarget !== pathPart) edits.push({ ...place, insert: newTarget });
      }
      return { edits: await ids.withUnderlines(node.id.value, edits), left };
    };

    if (projectIds.unread.has(node.id.value) && [...pathChanges.keys()].some((path) => file.content.includes(path.slice(path.lastIndexOf('/') + 1)))) {
      warnings.push({ path: fromPath, message: `${fromPath} may still refer to the old path: it is too large to look through.` });
    }
    let latest = await scan(file.content);
    if (latest.edits.length === 0) {
      warnings.push(...latest.left);
      continue;
    }
    // A file that is a collaborative document is changed through its live text and saved by the
    // collaboration server; any other is written directly.
    const outcome = await rewriteFile(deps, projectId, {
      node,
      scanned: file,
      edits: latest.edits,
      scan: async (content) => {
        latest = await scan(content);
        return latest.edits;
      },
    });
    warnings.push(...latest.left);
    if (outcome.kind === 'left') {
      warnings.push({ path: fromPath, message: `Could not rewrite the references in ${fromPath}: ${outcome.reason}.` });
      continue;
    }
    // A reference that someone removed meanwhile gets no warning, as a warning is taken for one still at the old path.
    if (outcome.typedIn > 0) warnings.push({ path: fromPath, message: `${fromPath} may still refer to the old path: someone was typing in a reference to it.` });
    rewrittenFiles += 1;
  }

  return { rewrittenFiles, warnings };
}

/**
 * Clear the project's configured main file when `predicate` matches the current
 * main file (a deleted / renamed-to-non-adoc main file must not be left
 * dangling). Resolution then falls back to current-file-only.
 *
 * @param projectRepo - Repository to load/persist the project.
 * @param projectId - The project to inspect.
 * @param predicate - True when the current main file should be cleared.
 * @returns True when the configuration was cleared, false otherwise.
 */
export async function clearMainFileIfMatches(
  projectRepo: Pick<ProjectRepository, 'findById' | 'save'>,
  projectId: ProjectId,
  predicate: (mainFileNodeId: FileNodeId) => boolean,
): Promise<boolean> {
  const project = await projectRepo.findById(projectId);
  if (!project || project.mainFileNodeId === null) return false;
  if (!predicate(project.mainFileNodeId)) return false;
  project.setMainFile(null);
  await projectRepo.save(project);
  return true;
}
