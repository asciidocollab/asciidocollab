/**
 * Finds for which names of an attribute the installed Asciidoctor makes another page of a document that never uses the
 * attribute. As a process of its own, as `asciidoctor-answers.mjs`: it reads the names as JSON from its input and writes
 * those as JSON to its output.
 */

import { text as readAll } from 'node:stream/consumers';

const { convert, LoggerManager, MemoryLogger } = await import('asciidoctor');

LoggerManager.logger = new MemoryLogger();

/** A document with something of everything that an attribute can change. */
const documentWith = (name, value) => `= Guide: More
Ana Bell <ana@example.org>; Bo Lee
v1.2, 2026-01-01: First
:doctype: book
:${name}: ${value}

Text https://example.org & more -- (C) kbd:[F1] https://example.org[Home^] <<one>> ${'image:'}a.png[] footnote:[n] \`c\`
next ana@example.org

= Part

[preface]
== Before

text

[#one]
== One

.Shown
image::a.png[]

.Rows
|===
|a |b
|===

.Sample
====
text
====

.Code
[source,ruby]
----
\tputs 1 # <1>
----
<1> Call

NOTE: Mind

=== Two

stem:[x] pass:a[y]

==== Three

* [x] done
* more

a:: b

"Quoted" 'text'

[appendix]
== More

include::gone.adoc[]

{nope} text
`;

const pageWith = async (name, value) => (await convert(documentWith(name, value), { safe: 'safe', standalone: true, attributes: { reproducible: '' } })).replaceAll(name, 'web');

const names = JSON.parse(await readAll(process.stdin));
const found = [];
for (const name of names) {
  for (const value of ['', '1']) {
    let isSame = false;
    try {
      isSame = (await pageWith(name, value)) === (await pageWith('web', value)).replaceAll(name, 'web');
    } catch {
      // A value it cannot read is one it looks at.
    }
    if (!isSame && !found.includes(name)) found.push(name);
  }
}
process.stdout.write(JSON.stringify(found));
