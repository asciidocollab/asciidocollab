/**
 * @file The asset-mount pre-processing stage. The project's theme YAML, images, and TTF/OTF fonts are
 * already written to the in-memory `/project` VFS by {@link populateProject} (they mount byte-for-byte),
 * and the convert points `pdf-themesdir`/`pdf-fontsdir`/`imagesdir` at their original directories. So
 * this stage's ONLY job is the one thing populate cannot do: make a CUSTOM WOFF2 font embeddable.
 *
 * Asciidoctor-PDF/prawn embeds TTF and OTF only — WOFF2 is unsupported (it is not even mentioned in the
 * font-support manual). WOFF2 is a compressed wrapper around exactly such an sfnt, so a custom WOFF2
 * font is DECOMPRESSED (via the injected {@link FontConverter}) back to the original TTF/OTF bytes the
 * font author prepared — losslessly, preserving its glyphs and `kern` table.
 *
 * Crucially, the decoded bytes are NOT written back to the `.woff2` name: prawn dispatches font loading
 * by FILE EXTENSION, so a `.woff2`-named file — even one holding valid TTF bytes — hits prawn's AFM
 * branch and fails to embed (the convert can even abort with "…`.woff2`… is not a known font"). The
 * decoded sfnt is therefore materialized under a `.ttf` BASE NAME in the same directory, and the stale
 * `.woff2` asset is dropped. No theme is changed for it: a theme file can be part of the document as well,
 * where its text has to stay as written. The convert finds the `.ttf` for a `.woff2` name by itself.
 *
 * The snapshot's `fontPaths` deliberately stays untouched (the pipeline never mutates its immutable
 * input snapshot): the convert derives `pdf-fontsdir` from each font's DIRECTORY, which is unchanged
 * when the decode swaps only the extension in place, so the `.ttf` resolves from the same search dir.
 *
 * The converter is supplied at the worker composition root (kept out of this package so the stage stays
 * unit-testable with a fake). An unavailable font, or one that cannot be decoded, becomes a non-fatal
 * `font-unavailable` warning with a predictable fallback to the default font — the stage never aborts.
 */

import type { PipelineStage, StageContext, StageResult } from '../orchestrator';
import type { DiagnosticCode, PipelineStageKind, ProjectSnapshot, RenderDiagnostic } from '../../protocol';
import { PROJECT_ROOT } from '../../vfs/populate';

/**
 * Losslessly decompresses a WOFF2 font back to the embeddable TTF/OTF sfnt it wraps. The concrete
 * converter is supplied at the worker composition root; the stage depends only on this narrow port so
 * it stays testable with a fake.
 */
export interface FontConverter {
  /**
   * Decompress WOFF2 bytes to the original TTF/OTF sfnt prawn/ttfunk can embed.
   *
   * @param bytes - The source WOFF2 font bytes to decode.
   * @returns The embeddable TTF/OTF (sfnt) bytes the WOFF2 wraps.
   */
  woff2ToTtf(bytes: Uint8Array): Promise<Uint8Array>;
}

/** Dependencies injected into the asset-mount stage at construction time. */
export interface MountAssetsDeps {
  /** The WOFF2→TTF/OTF decoder used for custom WOFF2 project fonts. */
  readonly fontConverter: FontConverter;
}

/** This stage's fixed position in the pipeline order. */
const STAGE_KIND: PipelineStageKind = 'mount-assets';

const PATH_SEPARATOR = '/';
const EXTENSION_SEPARATOR = '.';

const TTF_EXTENSION = 'ttf';
const OTF_EXTENSION = 'otf';
const WOFF2_EXTENSION = 'woff2';

/** Font formats prawn/ttfunk embeds directly; populate already mounted these byte-for-byte. */
const EMBEDDABLE_FONT_EXTENSIONS: ReadonlySet<string> = new Set([TTF_EXTENSION, OTF_EXTENSION]);

const FONT_UNAVAILABLE: DiagnosticCode = 'font-unavailable';

/** The lowercased file extension of a path's last segment, or `''` when it has none. */
function extensionOf(path: string): string {
  const lastSegment = path.slice(path.lastIndexOf(PATH_SEPARATOR) + 1);
  const dot = lastSegment.lastIndexOf(EXTENSION_SEPARATOR);
  return dot === -1 ? '' : lastSegment.slice(dot + 1).toLowerCase();
}

/** Swap a path's file extension for `.ttf`, preserving its directory and base name. */
function withTtfExtension(path: string): string {
  const dot = path.lastIndexOf(EXTENSION_SEPARATOR);
  const stem = dot === -1 ? path : path.slice(0, dot);
  return `${stem}${EXTENSION_SEPARATOR}${TTF_EXTENSION}`;
}

/** The absolute `/project` path a project-relative asset was mounted at by {@link populateProject}. */
function projectMountPath(assetPath: string): string {
  return `${PROJECT_ROOT}${PATH_SEPARATOR}${assetPath}`;
}

/** Build a non-fatal font warning that falls back to the default font. */
function fontWarn(resource: string, message: string): RenderDiagnostic {
  return { severity: 'warning', code: FONT_UNAVAILABLE, resource, message };
}

/**
 * Make one custom font embeddable. TTF/OTF are already embeddable (populate mounted them) so this is a
 * no-op; a WOFF2 font is decoded to its TTF/OTF sfnt, written under a `.ttf` base name, and its `.woff2`
 * asset dropped. Returns a diagnostic when the font is unavailable, cannot be decoded, or is an unsupported
 * format, and null otherwise — never throws.
 */
async function mountFont(
  context: StageContext,
  deps: MountAssetsDeps,
  snapshot: ProjectSnapshot,
  fontPath: string,
): Promise<RenderDiagnostic | null> {
  const extension = extensionOf(fontPath);
  if (EMBEDDABLE_FONT_EXTENSIONS.has(extension)) {
    return null;
  }
  if (extension !== WOFF2_EXTENSION) {
    return fontWarn(fontPath, `Custom font "${fontPath}" has an unsupported format and was skipped; the default font is used instead.`);
  }
  const bytes = snapshot.binaryAssets[fontPath];
  if (bytes === undefined) {
    return fontWarn(fontPath, `Custom font "${fontPath}" was unavailable and skipped; the default font is used instead.`);
  }
  try {
    const ttf = await deps.fontConverter.woff2ToTtf(bytes);
    // Materialize the decoded sfnt under a `.ttf` name prawn will actually load, then drop the `.woff2`
    // asset — a `.woff2`-named file (even holding TTF bytes) fails prawn's extension dispatch.
    context.vfs.writeFile(projectMountPath(withTtfExtension(fontPath)), ttf);
    context.vfs.remove(projectMountPath(fontPath));
    return null;
  } catch {
    return fontWarn(fontPath, `Custom WOFF2 font "${fontPath}" could not be decoded to an embeddable format and was skipped; the default font is used instead.`);
  }
}

/**
 * Build the asset-mount stage. Theme, images, and TTF/OTF fonts are already mounted by populate; this
 * stage decodes each custom WOFF2 font to its embeddable `.ttf` sfnt, drops the `.woff2`, and warns —
 * without aborting — on any font that is unavailable or cannot be decoded. The immutable input snapshot is
 * never mutated; every rewrite lands in the VFS.
 */
export function createMountAssetsStage(deps: MountAssetsDeps): PipelineStage {
  return {
    kind: STAGE_KIND,
    run: async (context: StageContext): Promise<StageResult> => {
      const { snapshot } = context.request;
      const diagnostics: RenderDiagnostic[] = [];
      for (const fontPath of snapshot.fontPaths) {
        const diagnostic = await mountFont(context, deps, snapshot, fontPath);
        if (diagnostic !== null) {
          diagnostics.push(diagnostic);
        }
      }
      return { diagnostics };
    },
  };
}
