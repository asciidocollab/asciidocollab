/**
 * @file Holds that a document looks the same with the theme file that the app creates as without a theme.
 *
 * Run with the built wasm engine, through jest.engine.config.cjs.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const FIXTURE = path.join(__dirname, '..', '..', '..', '..', 'apps', 'web', 'e2e', 'pdf-parity', 'fixtures', 'theme-new-file', 'source');
const TIMEOUT = 5 * 60 * 1000;

it('changes nothing in a document', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'new-theme-'));
  try {
    const [input, output] = [path.join(folder, 'in.json'), path.join(folder, 'out.json')];
    const theme = readFileSync(path.join(FIXTURE, 'new-theme.yml'), 'utf8');
    const cases = [
      { id: 'new', theme },
      { id: 'without a theme', theme: null },
      { id: 'changed', theme: `${theme}base:\n  font-size: 11\n` },
    ].map((entry) => ({ ...entry, document: 'main.adoc' }));
    writeFileSync(input, JSON.stringify({ files: { 'main.adoc': readFileSync(path.join(FIXTURE, 'main.adoc'), 'utf8') }, cases }));
    const { status, stderr } = spawnSync(process.execPath, [path.join(__dirname, 'render-themes.mjs'), input, output], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT });
    if (status !== 0) throw new Error(`Nothing was rendered: ${stderr.slice(-2000)}`);
    const rendered: Readonly<Record<string, { readonly digest?: string }>> = JSON.parse(readFileSync(output, 'utf8'));
    expect(rendered.new.digest).toBeDefined();
    expect(rendered.new.digest).toBe(rendered['without a theme'].digest);
    expect(rendered.changed.digest).not.toBe(rendered.new.digest);
  } finally {
    rmSync(folder, { recursive: true });
  }
}, TIMEOUT);
