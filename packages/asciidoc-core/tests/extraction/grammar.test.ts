import { isBoundaryBlockConstruct } from '../../src/extraction/grammar';

describe('a line that is a block by itself', () => {
  test.each([':attr: v', ':attr!:', '[.lead]', '[#id]', '[[id]]', '.Title', '// note', 'image::x.png[]'])('is %j', (line) => {
    expect(isBoundaryBlockConstruct(line)).toBe(true);
  });

  test.each(['Some prose', '* item', '- item', 'word word', '. ordered'])('is not %j', (line) => {
    expect(isBoundaryBlockConstruct(line)).toBe(false);
  });
});
