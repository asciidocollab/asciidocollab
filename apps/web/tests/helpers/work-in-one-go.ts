/**
 * Lets the clock stand still during the tests of a file, so that work that is cut into pieces by time is done in one go.
 * On a busy machine the first piece could end before a new editor state has read its text, which is read on only in a view.
 */
export function workInOneGo(): void {
  let clock: jest.SpyInstance;

  beforeEach(() => {
    clock = jest.spyOn(performance, 'now').mockReturnValue(0);
  });

  afterEach(() => {
    clock.mockRestore();
  });
}
