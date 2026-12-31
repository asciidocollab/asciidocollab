/**
 * Writes a heading below `<h6>` as an element that HTML has. Asciidoctor writes `<h7>` and deeper, which the sanitizer
 * takes out with the id, so that no link would find the title.
 *
 * @param html - What Asciidoctor writes for a title, or for a section, which opens with its title.
 * @returns It, with the same id and classes on the title.
 */
export function withDeepHeading(html: string): string {
  const [open = '', level = ''] = /<h(\d+)/.exec(html) ?? [];
  if (Number(level) <= 6) return html;
  return html.replace(open, `<div role="heading" aria-level="${level}"`).replace(`</h${level}>`, '</div>');
}
