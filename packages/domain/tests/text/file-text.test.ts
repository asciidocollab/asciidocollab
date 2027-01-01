import { asFileText, BYTE_ORDER_MARK, editableText } from '../../src/text/file-text';

const MARKED = `${BYTE_ORDER_MARK}= Guide\r\n\r\nText\r\n`;

describe('the text of a file as people edit it', () => {
  it('has neither the mark the file starts with nor its kind of line break', () => {
    expect(editableText(MARKED)).toBe('= Guide\n\nText\n');
  });

  it('keeps a mark that stands anywhere else', () => {
    const text = `one\n${BYTE_ORDER_MARK}two`;
    expect(editableText(text)).toBe(text);
  });
});

describe('an edited text on its way into the file', () => {
  it.each([
    ['gets the mark and the line breaks of the file', 'New\n', MARKED, `${BYTE_ORDER_MARK}New\r\n`],
    ['gets no second mark', `${BYTE_ORDER_MARK}New\n`, MARKED, `${BYTE_ORDER_MARK}New\r\n`],
    ['brings no mark into a file without one', `${BYTE_ORDER_MARK}New\n`, 'Old\n', 'New\n'],
    ['is as the remembered file was when there is none', 'New\n', null, `${BYTE_ORDER_MARK}New\r\n`],
    ['follows a file that has no mark any more', 'New\n', 'Old\n', 'New\n'],
  ])('%s', (_what, edited, original, expected) => {
    expect(asFileText(edited, original, { lineEnding: '\r\n', hasByteOrderMark: true })).toBe(expected);
  });

  it('stays as it is where nothing is known of a file', () => {
    expect(asFileText('New\n', null)).toBe('New\n');
  });
});
