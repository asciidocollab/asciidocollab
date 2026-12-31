import { withDeepHeading } from '@/workers/deep-heading';

test.each([
  ['<h6 id="a">A</h6>', '<h6 id="a">A</h6>'],
  ['<h7 id="a" class="discrete">A</h7>', '<div role="heading" aria-level="7" id="a" class="discrete">A</div>'],
  ['<div class="sect9">\n<h10 id="a">A</h10>\n<h3>B</h3>\n</div>', '<div class="sect9">\n<div role="heading" aria-level="10" id="a">A</div>\n<h3>B</h3>\n</div>'],
  ['<p>Text</p>', '<p>Text</p>'],
])('a heading below the sixth level is one that a page can have: %j', (html, expected) => {
  expect(withDeepHeading(html)).toBe(expected);
});
