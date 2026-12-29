import {
  couldMatch,
  describeIssue,
  isAtHome,
  isIgnored,
  type IgnoredIssue,
} from '@/lib/codemirror/harper/ignored-issue';

const RULES: ReadonlySet<string> = new Set(['SpellCheck', 'Spaces', 'LongSentences']);

/** Describes the first place `words` occur in `passage`. */
function describeWords(passage: string, words: string, rule = 'SpellCheck'): IgnoredIssue {
  const start = passage.indexOf(words);
  return describeIssue(passage, { rule, span: { start, end: start + words.length } });
}

describe('describeIssue', () => {
  it('keeps the flagged words and three words on each side', () => {
    expect(describeWords('We all know that this grammer is not very good.', 'grammer')).toEqual({
      rule: 'SpellCheck',
      text: 'grammer',
      before: 'know that this',
      after: 'is not very',
    });
  });

  it('keeps what there is at the edges of the passage', () => {
    expect(describeWords('Grammer rules', 'Grammer')).toMatchObject({ before: '', after: 'rules' });
    expect(describeWords('Good grammer', 'grammer')).toMatchObject({ before: 'Good', after: '' });
  });

  it('keeps a sign that touches the flagged words', () => {
    expect(describeWords('Our (grammer) here', 'grammer')).toMatchObject({ before: 'Our (', after: ') here' });
  });

  it('counts a run of white space as one space', () => {
    expect(describeWords('So  this\n grammer\tis  bad', 'grammer')).toEqual(
      describeWords('So this grammer is bad', 'grammer'),
    );
  });

  it('describes flagged white space as empty text', () => {
    expect(describeWords('one  two', '  ', 'Spaces')).toEqual({ rule: 'Spaces', text: '', before: 'one', after: 'two' });
  });

  it('keeps the end of long context nearest the issue, without splitting an emoji', () => {
    const long = `${'😀'.repeat(80)}`;
    const issue = describeWords(`a${long} grammer ${long}a`, 'grammer');
    expect(issue.before).toBe('😀'.repeat(50));
    expect(issue.after).toBe('😀'.repeat(50));
    const odd = describeWords(`${long}a grammer a${long}`, 'grammer');
    expect(odd.before).toBe(`${'😀'.repeat(49)}a`);
    expect(odd.after).toBe(`a${'😀'.repeat(49)}`);
  });

  it('shortens a very long passage but still tells an edit in its middle', () => {
    const sentence = 'word '.repeat(600).trim();
    const edited = `${sentence.slice(0, 1500)}W${sentence.slice(1501)}`;
    const one = describeIssue(sentence, { rule: 'LongSentences', span: { start: 0, end: sentence.length } });
    const other = describeIssue(edited, { rule: 'LongSentences', span: { start: 0, end: edited.length } });
    expect(one.text.length).toBeLessThanOrEqual(2000);
    expect(one.text).not.toBe(other.text);
  });

  it('keeps text of exactly the limit whole', () => {
    const word = 'x'.repeat(2000);
    expect(describeWords(word, word).text).toBe(word);
  });

  it('replaces characters that cannot be saved', () => {
    expect(describeWords('a\u0000b grammer \uD800', 'grammer')).toMatchObject({ before: 'a\uFFFDb', after: '\uFFFD' });
  });
});

describe('isIgnored', () => {
  const issue = describeWords('Fix this grammer now', 'grammer');

  it('matches the same rule, words and context', () => {
    expect(isIgnored(issue, [{ ...issue }], RULES)).toBe(true);
  });

  it.each(['text', 'before', 'after'] as const)('does not match when the %s differs', (field) => {
    expect(isIgnored(issue, [{ ...issue, [field]: 'other' }], RULES)).toBe(false);
  });

  it('does not match another rule the checker still has', () => {
    expect(isIgnored(issue, [{ ...issue, rule: 'Spaces' }], RULES)).toBe(false);
  });

  it('matches any rule once the ignored one is gone from the checker', () => {
    expect(isIgnored(issue, [{ ...issue, rule: 'RetiredRule' }], RULES)).toBe(true);
  });

  it('matches nothing without records', () => {
    expect(isIgnored(issue, [], RULES)).toBe(false);
  });
});

describe('couldMatch', () => {
  const passage = 'So  this grammer\nis bad';

  it('accepts a record made in the passage', () => {
    expect(couldMatch(passage, [describeWords(passage, 'grammer')])).toHaveLength(1);
  });

  it('accepts a shortened record made in the passage', () => {
    const sentence = 'word '.repeat(600).trim();
    expect(couldMatch(sentence, [describeWords(sentence, sentence)])).toHaveLength(1);
  });

  it('accepts a shortened record with an emoji on the cut', () => {
    const sentence = `${'a'.repeat(899)}😀${' word'.repeat(300)}`;
    expect(couldMatch(sentence, [describeWords(sentence, sentence)])).toHaveLength(1);
  });

  it.each(['text', 'before', 'after'] as const)('leaves out a record whose %s is not in the passage', (field) => {
    expect(couldMatch(passage, [{ ...describeWords(passage, 'grammer'), [field]: 'absent' }])).toEqual([]);
  });
});

describe('isAtHome', () => {
  it.each([
    ['a whole passage', 'Check the grammer', 'Check the grammer', true],
    ['a whole passage that others go on from', 'Check the grammer', 'Check the grammer in chapter two', false],
    ['the start of a passage', 'The grammer (here) is not good', 'The  grammer (here) is not bad', true],
    ['the start of a passage', 'The grammer (here) is not good', 'So: The grammer (here) is not good', false],
    ['the end of a passage', 'We all know this grammer.', 'We all knew this grammer.', false],
    ['the end of a passage', 'So we all know this grammer.', 'Now we all know this grammer.', true],
    ['the middle of a passage', 'So we all know this grammer is not good', 'Say: we all know this grammer is not good!', true],
  ])('finds %s', (_what, ignoredIn, passage, expected) => {
    expect(isAtHome(passage, describeWords(ignoredIn, 'grammer'))).toBe(expected);
  });
});

describe('an ignored issue whose passage changed', () => {
  const record = describeWords('The grammer is bad', 'grammer');

  it.each([
    ['Read this. The grammer is bad', true],
    ['The grammer is bad. Read on.', true],
    ['Read this. The grammer is bad. Read on.', true],
    ['Bathe grammer is bad', false],
    ['The grammer is badly put', false],
    ['The grammer was bad', false],
  ])('matches in "%s": %s', (passage, expected) => {
    const issue = describeWords(passage, 'grammer');
    expect(isIgnored(issue, [record], RULES)).toBe(expected);
    expect(isIgnored(issue, [{ ...record, exactOnly: true }], RULES)).toBe(false);
  });

  it('may gain words after it when it began its passage, but not before it', () => {
    const first = describeWords('Grammer rules', 'Grammer');
    expect(isIgnored(describeWords('Grammer rules here', 'Grammer'), [first], RULES)).toBe(true);
    expect(isIgnored(describeWords('Some Grammer rules', 'Grammer'), [first], RULES)).toBe(false);
  });
});
