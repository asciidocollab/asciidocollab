/**
 * Browser/worker shim that turns a mermaid diagram source into a prawn-svg-friendly SVG asset.
 *
 * The diagram source is treated as INERT DATA: mermaid runs in its most restrictive mode
 * (`securityLevel: 'strict'`), which a diagram's own text cannot change. Labels are always SVG `<text>`.
 * Colours are written out (`output.cssVariables: false`), because the downstream Ruby PDF renderer
 * (prawn-svg) reads no CSS variables and no computed colours.
 *
 * The actual mermaid call sits behind the {@link MermaidRenderer} seam so the contract and the
 * security configuration are unit-testable without a real DOM; the default renderer is only
 * exercisable in a real browser/worker (verified by e2e).
 */

import type { InitializeConfig } from 'mermaid';

import type {
  DiagnosticCode,
  RenderShim,
  ShimAssetFormat,
  ShimInput,
  ShimKind,
  ShimOutput,
} from '@asciidocollab/asciidoc-pdf';

import { loadMermaid } from './mermaid-engine';
import { plainLabels, solidifyMermaidColors } from './mermaid-svg';

const DIAGRAM_KIND: ShimKind = 'diagram';
const SVG_FORMAT: ShimAssetFormat = 'svg';
const MALFORMED_CODE: DiagnosticCode = 'malformed-diagram';

const ENGINE_NAME = 'mermaid';
const ENGINE_VERSION = '13.0.0';

/** The id of the drawn SVG, and the prefix of the ids in it; fixed so output stays stable. */
const RENDER_TARGET_ID = 'adc-mermaid-render';

const SECURITY_LEVEL: NonNullable<InitializeConfig['securityLevel']> = 'strict';

/**
 * The seam over the real (DOM-bound) mermaid engine: apply {@link InitializeConfig} and render one
 * source string to an SVG string. Unit tests inject a fake; the default drives real mermaid.
 */
export type MermaidRenderer = (config: InitializeConfig, source: string) => Promise<string>;

/** The strict configuration, with plain colours, applied to every render. */
function buildMermaidConfig(): InitializeConfig {
  return {
    startOnLoad: false,
    securityLevel: SECURITY_LEVEL,
    output: { cssVariables: false },
    // These two read Markdown in every label until version 13; the types that still do need no setting.
    class: { markdownAlwaysOn: true },
    swimlane: { markdownAlwaysOn: true },
  };
}

/**
 * The configuration for the on-screen preview render (main thread): the same as for the PDF, so a diagram
 * looks alike in both. Kept as a named seam for the preview call site and its tests.
 *
 * @returns The configuration to initialize mermaid with.
 */
export function buildPreviewMermaidConfig(): InitializeConfig {
  return buildMermaidConfig();
}

/** Drives the real mermaid engine; only runnable in a browser/worker (DOM-dependent). */
const defaultMermaidRenderer: MermaidRenderer = async (config, source) => {
  const mermaid = await loadMermaid(source);
  mermaid.initialize(config);
  const { svg } = await mermaid.render(RENDER_TARGET_ID, source);
  return svg;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function succeed(svg: string): ShimOutput {
  return {
    ok: true,
    asset: { format: SVG_FORMAT, bytes: new TextEncoder().encode(svg), rasterFallback: false },
  };
}

function fail(error: unknown): ShimOutput {
  return { ok: false, diagnostic: { code: MALFORMED_CODE, message: messageOf(error) } };
}

/** Build a mermaid {@link RenderShim}, optionally over an injected renderer seam (for tests). */
export function createMermaidShim(renderer: MermaidRenderer = defaultMermaidRenderer): RenderShim {
  return {
    kind: DIAGRAM_KIND,
    name: ENGINE_NAME,
    version: ENGINE_VERSION,
    async render(input: ShimInput): Promise<ShimOutput> {
      try {
        const svg = await renderer(buildMermaidConfig(), input.source);
        // A few diagram types still write rgba(…), which prawn-svg paints black.
        return succeed(solidifyMermaidColors(plainLabels(svg)));
      } catch (error) {
        return fail(error);
      }
    },
  };
}
