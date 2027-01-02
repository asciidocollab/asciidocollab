import { recheckOpenAccess } from '../../src/use-cases/recheck-open-access';
import { ProjectId } from '../../src/value-objects/ids/project-id';
import { UserId } from '../../src/value-objects/ids/user-id';
import { InMemoryCollaborativeAccessChecker } from '../ports/storage/in-memory-collaborative-access-checker';

const userId = UserId.create('550e8400-e29b-41d4-a716-446655440001');
const projectId = ProjectId.create('660e8400-e29b-41d4-a716-446655440001');

describe('recheckOpenAccess', () => {
  it('has the access checked in one project, or everywhere', async () => {
    const access = new InMemoryCollaborativeAccessChecker();
    const warn = jest.fn();
    await recheckOpenAccess(access, { userId, projectId }, { warn });
    await recheckOpenAccess(access, { userId }, { warn });
    expect(access.checked).toEqual([{ userId: userId.value, projectId: projectId.value }, { userId: userId.value }]);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['says that it failed', async () => ({ success: false as const, error: new Error('no answer') }), 'no answer'],
    ['throws', async () => { throw new Error('no connection'); }, 'no connection'],
    ['throws something else', async () => { throw 'nothing known'; }, 'unknown'],
  ])('logs it when the collaboration server %s', async (_how, answer, error) => {
    const warn = jest.fn();
    await recheckOpenAccess(new InMemoryCollaborativeAccessChecker(answer), { userId, projectId }, { warn });
    await recheckOpenAccess(new InMemoryCollaborativeAccessChecker(answer), { userId }, { warn });
    await recheckOpenAccess(new InMemoryCollaborativeAccessChecker(answer), { userId });
    expect(warn.mock.calls.map(([, details]) => details)).toEqual([
      { userId: userId.value, projectId: projectId.value, error },
      { userId: userId.value, error },
    ]);
  });
});
