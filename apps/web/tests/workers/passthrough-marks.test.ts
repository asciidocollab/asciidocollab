import { withoutPassthroughMarks } from '@/workers/passthrough-marks';

describe('withoutPassthroughMarks', () => {
  it('puts another invisible character in the place of each, so that the text keeps its length', () => {
    expect(withoutPassthroughMarks('a\u{96}b\u{97}\n\u{96}')).toBe('a\u{95}b\u{95}\n\u{95}');
  });

  it('leaves any other text as it is', () => {
    const text = 'pass:[a] \u{95} \u{98} – —';
    expect(withoutPassthroughMarks(text)).toBe(text);
  });
});
