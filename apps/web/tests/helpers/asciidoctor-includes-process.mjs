/**
 * Converts documents with the installed Asciidoctor, which reads their includes from the disk by itself. It runs in a
 * process of its own, as the Jest of this package cannot load Asciidoctor, an ES module. Reads a JSON list of
 * `{ text, files, attributes, standalone }` from standard input and writes the list of the HTML of each.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { load, LoggerManager, NullLogger } from 'asciidoctor';

LoggerManager.logger = new NullLogger();
const scratch = mkdtempSync(path.join(tmpdir(), 'asciidoctor-includes-process-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

const answers = [];
for (const [index, { text, files, attributes, standalone = false }] of JSON.parse(readFileSync(0, 'utf8')).entries()) {
  const folder = path.join(scratch, String(index));
  mkdirSync(folder);
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(folder, name), content);
  const document = await load(text, { safe: 'safe', standalone, base_dir: folder, attributes: { ...attributes, showtitle: '' } });
  answers.push(await document.convert());
}
process.stdout.write(JSON.stringify(answers));
