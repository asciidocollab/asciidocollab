import { GenericContainer } from 'testcontainers';
import { startTestContainer } from '@asciidocollab/testing';

/** What ends a start that is tried again: nothing below it is part of these tests. */
const SECOND_TRY = new Error('tried again');

describe('the start of a test database', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each([
    ['the download of the image broke off', '(HTTP code 404) no such container - No such image: postgres:19-alpine', SECOND_TRY.message],
    ['the registry reset the connection', 'read ECONNRESET', SECOND_TRY.message],
    ['the registry does not have the image', '(HTTP code 404) unexpected - manifest for postgres:none not found', 'manifest for postgres:none not found'],
  ])('fails with the right error when %s', async (_, first, expected) => {
    jest.spyOn(GenericContainer.prototype, 'start').mockRejectedValueOnce(new Error(first)).mockRejectedValue(SECOND_TRY);

    const failure = expect(startTestContainer()).rejects.toThrow(expected);
    await jest.runAllTimersAsync();

    await failure;
  });
});
