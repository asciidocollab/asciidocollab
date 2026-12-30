import { User } from '../../../src/entities/user';
import { matchCommitAuthors } from '../../../src/use-cases/git/match-commit-authors';
import { Timestamps } from '../../../src/value-objects/common/timestamps';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { Email } from '../../../src/value-objects/identity/email';
import { InMemoryUserRepository } from '../../ports/user/in-memory-user.repository';

const ANA = UserId.create('550e8400-e29b-41d4-a716-446655440001');
const RUI = UserId.create('550e8400-e29b-41d4-a716-446655440002');

describe('Matching commits to accounts by the address of their author', () => {
  let users: InMemoryUserRepository;

  beforeEach(async () => {
    users = new InMemoryUserRepository();
    await users.save(new User(ANA, Email.create('ana@example.com'), 'Ana', 'hash', [], null, null, false, new Timestamps(), true));
    await users.save(new User(RUI, Email.create('rui@example.com'), 'Rui', 'hash', [], null, null, false, new Timestamps(), false));
  });

  test('finds the account whose address is verified, and no other', async () => {
    const matched = await matchCommitAuthors(users, [
      { authorEmail: 'ana@example.com' }, { authorEmail: 'rui@example.com' }, { authorEmail: 'outside@example.com' },
    ]);

    expect([...matched]).toEqual([['ana@example.com', ANA]]);
  });

  test('looks every address up once', async () => {
    const findByEmail = jest.spyOn(users, 'findByEmail');

    await matchCommitAuthors(users, [{ authorEmail: 'rui@example.com' }, { authorEmail: 'rui@example.com' }]);

    expect(findByEmail).toHaveBeenCalledTimes(1);
  });

  test('goes on after an address that is none, and logs that without the address', async () => {
    const logger = { warn: jest.fn() };

    const matched = await matchCommitAuthors(users, [{ authorEmail: 'not an address' }, { authorEmail: 'ana@example.com' }], logger);

    expect([...matched.keys()]).toEqual(['ana@example.com']);
    expect(logger.warn.mock.calls).toEqual([[expect.any(String), { error: 'ValidationError' }]]);
  });

  test('goes on after an address that could not be looked up, and logs why', async () => {
    const logger = { warn: jest.fn() };
    const error = new Error('database down');
    jest.spyOn(users, 'findByEmail').mockRejectedValueOnce(error);

    const matched = await matchCommitAuthors(users, [{ authorEmail: 'rui@example.com' }, { authorEmail: 'ana@example.com' }], logger);

    expect([...matched.keys()]).toEqual(['ana@example.com']);
    expect(logger.warn.mock.calls).toEqual([[expect.any(String), { error }]]);
  });
});
