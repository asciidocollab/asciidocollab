import {
  COLLAB_ACCESS_CHANGED, COLLAB_FILE_DELETED, COLLAB_OTHER_USER, COLLAB_PROJECT_DELETED, COLLAB_SIGNED_OUT,
} from '@asciidocollab/shared';
import { endOf, findProjectEnd, isAccessChange, isOtherSignIn, isProjectEnd, isSessionEnd } from '@/lib/collab/session-end';

const mockFetch = jest.fn();
globalThis.fetch = mockFetch;

const API_SAYS_GONE = { error: { code: 'NOT_FOUND', message: 'Project not found' } };

describe('the end of a session', () => {
  test.each([
    ['a deleted file', { event: { reason: COLLAB_FILE_DELETED } }, 'file-deleted'],
    ['a deleted project', { event: { reason: COLLAB_PROJECT_DELETED } }, 'project-deleted'],
    ['changed access, which is asked again', { event: { reason: COLLAB_ACCESS_CHANGED } }, null],
    ['another reason', { event: { reason: 'Policy Violation' } }, null],
    ['no reason', { event: {} }, null],
    ['an empty event', { event: null }, null],
    ['an event that is none', { event: 'closed' }, null],
    ['no event', {}, null],
    ['nothing', null, null],
    ['no payload', undefined, null],
  ])('with %s', (_what, payload, expected) => {
    expect(endOf(payload)).toBe(expected);
  });
});

describe('a session whose access changed', () => {
  test('is told apart from every other close', () => {
    expect(isAccessChange({ event: { reason: COLLAB_ACCESS_CHANGED } })).toBe(true);
    expect(isAccessChange({ event: { reason: COLLAB_PROJECT_DELETED } })).toBe(false);
    expect(isAccessChange({ event: {} })).toBe(false);
  });
});

test.each([
  ['file-deleted', true, false],
  ['project-deleted', true, true],
  ['no-access', true, true],
  ['signed-out', false, false],
  [null, false, false],
])('%s: an end of the session %s, of the project %s', (refusal, session, project) => {
  expect(isSessionEnd(refusal)).toBe(session);
  expect(isProjectEnd(refusal)).toBe(project);
});

test.each([
  [{ reason: COLLAB_SIGNED_OUT }, true],
  [{ reason: COLLAB_OTHER_USER }, true],
  [{ reason: 'Policy Violation' }, false],
  [{}, false],
  [null, false],
  [undefined, false],
])('a refusal of %j is about who is signed in: %s', (payload, expected) => {
  expect(isOtherSignIn(payload)).toBe(expected);
});

const NO_MEMBER = () => Response.json({ error: { code: 'FORBIDDEN', message: 'No' } }, { status: 403 });

/** The API refuses the project, and says who is signed in. */
function refuseWhile(signedIn: () => Response): void {
  mockFetch.mockImplementation(async (url: string) => (url.endsWith('/auth/me') ? signedIn() : NO_MEMBER()));
}

describe('asking whether a project is over for somebody', () => {
  beforeEach(() => { mockFetch.mockReset(); });

  test('believes the API when it does not know the project', async () => {
    mockFetch.mockImplementation(async () => Response.json(API_SAYS_GONE, { status: 404 }));
    expect(await findProjectEnd('p', 'anna')).toBe('project-deleted');
  });

  test('believes the API when its person is no member', async () => {
    refuseWhile(() => Response.json({ userId: 'anna' }));
    expect(await findProjectEnd('p', 'anna')).toBe('no-access');
  });

  test.each([
    ['is signed in as somebody else', () => Response.json({ userId: 'ben' })],
    ['is signed out by now', () => Response.json({ error: { code: 'UNAUTHORIZED', message: 'No' } }, { status: 401 })],
  ])('says nothing about its person when the browser %s', async (_how, signedIn) => {
    refuseWhile(signedIn);
    expect(await findProjectEnd('p', 'anna')).toBeNull();
    expect(await findProjectEnd('p', undefined)).toBeNull();
  });

  test.each([
    ['comes back right after somebody else was refused', 'ben', 'anna'],
    ['leaves while it asks', 'anna', 'ben'],
  ])('says nothing about its person when they %s', async (_how, before, after) => {
    let signedIn = before;
    mockFetch.mockImplementation(async (url: string) => {
      if (url.endsWith('/auth/me')) return Response.json({ userId: signedIn });
      signedIn = after;
      return NO_MEMBER();
    });
    expect(await findProjectEnd('p', 'anna')).toBeNull();
  });

  test.each([
    ['a proxy answers 404 with a page', () => new Response('<h1>404 page not found</h1>', { status: 404 })],
    ['a proxy answers 404 with nothing', () => new Response(null, { status: 404 })],
    ['a server without the route answers 404', () => Response.json({ statusCode: 404, error: 'Not Found', message: 'Route not found' }, { status: 404 })],
    ['a proxy answers 403 with a page', () => new Response('<h1>403 forbidden</h1>', { status: 403 })],
    ['the email address is not verified', () => Response.json({ error: { code: 'EMAIL_NOT_VERIFIED', message: 'No' } }, { status: 403 })],
    ['the user is signed out', () => Response.json({ error: { code: 'UNAUTHORIZED', message: 'No' } }, { status: 401 })],
    ['the project is there', () => Response.json({ data: {} })],
  ])('does not claim it when %s', async (_name, answer) => {
    mockFetch.mockImplementation(async () => answer());
    expect(await findProjectEnd('p', 'anna')).toBeNull();
  });

  test('does not claim it when nothing answers', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await findProjectEnd('p', 'anna')).toBeNull();
  });
});
