'use strict'

// Colours the shell blocks (`[source,bash]`) while the site is built, so a page loads no script for it.
// Marks each command, its options, and the name of a setting before its `=`.
// A general highlighter such as highlight.js leaves most of these commands plain.
const BLOCK = /(<code class="language-bash[^"]*"[^>]*>)([\s\S]*?)(<\/code>)/g

// The parts of a block, as the converter wrote it: `&`, `<` and `>` are entities, and a callout is in `<b>`.
const PART = new RegExp(
  [
    '(?<callout><b[^>]*>.*?</b>)',
    '(?<comment>(?<!\\S)#.*)',
    '(?<separator>\\n|&amp;&amp;|(?<!&gt;)&amp;(?!\\S)|[;|])',
    '(?<continuation>\\\\\\n)',
    '(?<word>(?:"[^"]*"|\'[^\']*\'|\\\\.|(?!&amp;&amp;)&\\w+;|[^\\s<;|&\\\\])+)'
  ].join('|'),
  'g'
)
const SETTING = /^(?<name>[A-Za-z_]\w*)(?<value>=[\s\S]*)$/
const OPTION = /^(?<name>--?[A-Za-z0-9][A-Za-z0-9-]*)(?<value>[\s\S]*)$/

const mark = (kind, text) => `<span class="sh-${kind}">${text}</span>`

function markStart (kind, { name, value }) {
  return mark(kind, name) + value
}

function colorBlock (source) {
  let commandNext = true
  return source.replace(PART, (part, ...rest) => {
    const { separator, word } = rest.at(-1)
    if (separator) commandNext = true
    if (!word) return part
    const option = OPTION.exec(word)
    if (option) return markStart('option', option.groups)
    if (!commandNext) return word
    const setting = SETTING.exec(word)
    if (setting) return markStart('setting', setting.groups)
    commandNext = false
    return mark('command', word)
  })
}

module.exports.register = (registry) => {
  registry.postprocessor(function () {
    this.process((_document, output) =>
      output.replace(BLOCK, (_match, open, source, close) => open + colorBlock(source) + close)
    )
  })
}
