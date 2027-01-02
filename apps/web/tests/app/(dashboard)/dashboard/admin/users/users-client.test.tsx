import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { UsersClient } from '@/app/(dashboard)/dashboard/admin/users/users-client';
import { ApiError } from '@/lib/api';
import { watchBeside } from '../../../../../helpers/shown-together';

const mockGetAdminUsers = jest.fn();
const mockGetAdminSettings = jest.fn();
const mockInviteUser = jest.fn();
const mockSetAdminStatus = jest.fn();
const mockGetUserRemovalPreview = jest.fn();
const mockRemoveUser = jest.fn();
const mockUpdateAdminSettings = jest.fn();

jest.mock('@/lib/api', () => {
  // Mirrors the real ApiError's constructor (status, code, message, retryAfter) so the fixtures the
  // specs build are the shape production actually throws. A `(code, message)` stand-in type-checks
  // against nothing and silently shifts every argument one slot left.
  class MockApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
      readonly retryAfter?: number,
    ) {
      super(message);
      this.name = 'ApiError';
    }
  }
  return {
    ApiError: MockApiError,
    adminApi: {
    getAdminUsers: () => mockGetAdminUsers(),
    getAdminSettings: () => mockGetAdminSettings(),
    inviteUser: (email: string) => mockInviteUser(email),
    setAdminStatus: (id: string, value: boolean) => mockSetAdminStatus(id, value),
    getUserRemovalPreview: (id: string) => mockGetUserRemovalPreview(id),
    removeUser: (id: string) => mockRemoveUser(id),
    updateAdminSettings: (input: unknown) => mockUpdateAdminSettings(input),
    },
  };
});

const USER_ALICE = {
  id: 'uid-alice',
  email: 'alice@example.com',
  displayName: 'Alice',
  isAdmin: false,
  emailVerified: true,
  registrationMethod: 'SELF_REGISTERED',
  createdAt: '',
};

const USER_BOB = {
  id: 'uid-bob',
  email: 'bob@example.com',
  displayName: 'Bob',
  isAdmin: true,
  emailVerified: false,
  registrationMethod: 'INVITED',
  createdAt: '',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAdminUsers.mockResolvedValue({ users: [USER_ALICE, USER_BOB] });
  mockGetAdminSettings.mockResolvedValue({ openRegistration: false });
  mockInviteUser.mockResolvedValue(undefined);
  mockSetAdminStatus.mockResolvedValue(undefined);
  mockGetUserRemovalPreview.mockResolvedValue({ projectsToTransfer: [] });
  mockRemoveUser.mockResolvedValue([]);
  mockUpdateAdminSettings.mockResolvedValue({ openRegistration: true });
});

describe('UsersClient — list rendering', () => {
  test('renders a row for each loaded user', async () => {
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    expect(screen.getByText('alice@example.com')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
  });

  test('shows Admin/Verified/Unverified badges per user', async () => {
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Bob')).toBeInTheDocument());
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.getByText('Verified')).toBeInTheDocument();
    expect(screen.getByText('Unverified')).toBeInTheDocument();
  });

  test('renders no data rows when there are no users', async () => {
    mockGetAdminUsers.mockResolvedValue({ users: [] });
    render(<UsersClient />);
    await waitFor(() => expect(mockGetAdminUsers).toHaveBeenCalled());
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
  });

  test('survives a failed users fetch without crashing', async () => {
    mockGetAdminUsers.mockRejectedValue(new Error('nope'));
    render(<UsersClient />);
    await waitFor(() => expect(mockGetAdminUsers).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: /user management/i })).toBeInTheDocument();
  });
});

describe('UsersClient — open registration toggle', () => {
  test('reflects the loaded open-registration state as disabled', async () => {
    render(<UsersClient />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /disabled — click to enable/i })).toBeInTheDocument();
    });
  });

  test('enabling open registration updates the label', async () => {
    render(<UsersClient />);
    const toggle = await screen.findByRole('button', { name: /disabled — click to enable/i });
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /enabled — click to disable/i })).toBeInTheDocument();
    });
    expect(mockUpdateAdminSettings).toHaveBeenCalledWith({ openRegistration: true });
  });

  test('leaves the label unchanged when the update fails', async () => {
    mockUpdateAdminSettings.mockRejectedValue(new Error('fail'));
    render(<UsersClient />);
    const toggle = await screen.findByRole('button', { name: /disabled — click to enable/i });
    fireEvent.click(toggle);
    await waitFor(() => expect(mockUpdateAdminSettings).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /disabled — click to enable/i })).toBeInTheDocument();
  });
});

describe('UsersClient — invite user', () => {
  test('sends an invitation and shows a success message', async () => {
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send invitation/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/invitation sent to new@example.com/i);
    });
    expect(mockInviteUser).toHaveBeenCalledWith('new@example.com');
  });

  test('maps a DUPLICATE_EMAIL error code to a friendly message', async () => {
    mockInviteUser.mockRejectedValue(new ApiError(409, 'DUPLICATE_EMAIL', 'dup'));
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'dup@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send invitation/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/email already registered/i));
  });

  test('maps an INVITATION_ALREADY_PENDING error code to a friendly message', async () => {
    mockInviteUser.mockRejectedValue(new ApiError(409, 'INVITATION_ALREADY_PENDING', 'pending'));
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'p@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send invitation/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/pending invitation exists/i));
  });

  test('uses the ApiError message for other API error codes', async () => {
    mockInviteUser.mockRejectedValue(new ApiError(400, 'SOME_OTHER', 'specific reason'));
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'x@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send invitation/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/specific reason/i));
  });

  test('falls back to a generic message for non-ApiError failures', async () => {
    mockInviteUser.mockRejectedValue(new Error('plain'));
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'y@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send invitation/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/failed to send invitation/i));
  });
});

describe('UsersClient — admin status toggle', () => {
  test('promotes a non-admin user to admin', async () => {
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /make admin/i }));
    await waitFor(() => expect(mockSetAdminStatus).toHaveBeenCalledWith('uid-alice', true));
    await waitFor(() => expect(within(aliceRow!).getByRole('button', { name: /remove admin/i })).toBeInTheDocument());
  });

  test('alerts when toggling admin status fails', async () => {
    const alertSpy = jest.spyOn(globalThis, 'alert').mockImplementation(() => { /* noop */ });
    mockSetAdminStatus.mockRejectedValue(new ApiError(400, 'BAD', 'cannot change'));
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /make admin/i }));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('cannot change'));
    alertSpy.mockRestore();
  });

  test('uses a generic alert for non-ApiError toggle failures', async () => {
    const alertSpy = jest.spyOn(globalThis, 'alert').mockImplementation(() => { /* noop */ });
    mockSetAdminStatus.mockRejectedValue(new Error('plain'));
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /make admin/i }));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Failed to update admin status'));
    alertSpy.mockRestore();
  });
});

describe('UsersClient — remove user', () => {
  test('opens the confirmation dialog with the user name', async () => {
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /^remove$/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: /remove alice\?/i })).toBeInTheDocument());
  });

  test('lists projects to be transferred in the dialog', async () => {
    mockGetUserRemovalPreview.mockResolvedValue({
      projectsToTransfer: [{ id: 'p1', name: 'Project One' }],
    });
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /^remove$/i }));
    await waitFor(() => expect(screen.getByText('Project One')).toBeInTheDocument());
  });

  test('cancelling closes the dialog without removing', async () => {
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /^remove$/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: /remove alice\?/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: /remove alice\?/i })).not.toBeInTheDocument());
    expect(mockRemoveUser).not.toHaveBeenCalled();
  });

  test('confirming removes the user from the list', async () => {
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /^remove$/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: /remove alice\?/i })).toBeInTheDocument());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(mockRemoveUser).toHaveBeenCalledWith('uid-alice'));
    await waitFor(() => expect(screen.queryByText('Alice')).not.toBeInTheDocument());
  });

  test('alerts and keeps the user when removal fails', async () => {
    const alertSpy = jest.spyOn(globalThis, 'alert').mockImplementation(() => { /* noop */ });
    mockRemoveUser.mockRejectedValue(new ApiError(409, 'LOCKED', 'still here'));
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /^remove$/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: /remove alice\?/i })).toBeInTheDocument());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('still here'));
    expect(screen.getByText('Alice')).toBeInTheDocument();
    alertSpy.mockRestore();
  });

  test('uses a generic alert for non-ApiError removal failures', async () => {
    const alertSpy = jest.spyOn(globalThis, 'alert').mockImplementation(() => { /* noop */ });
    mockRemoveUser.mockRejectedValue(new Error('plain'));
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /^remove$/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: /remove alice\?/i })).toBeInTheDocument());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Failed to remove user'));
    alertSpy.mockRestore();
  });

  test('falls back to an empty preview when the preview lookup fails', async () => {
    mockGetUserRemovalPreview.mockRejectedValue(new Error('no preview'));
    render(<UsersClient />);
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    const aliceRow = screen.getByText('Alice').closest('tr');
    fireEvent.click(within(aliceRow!).getByRole('button', { name: /^remove$/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: /remove alice\?/i })).toBeInTheDocument());
    expect(screen.queryByText(/will be transferred/i)).not.toBeInTheDocument();
  });
});

/** What can be found in the row of a person. */
function rowOf(name: string) {
  const row = screen.getByText(name).closest('tr');
  if (row === null) throw new Error(`no row for ${name}`);
  return within(row);
}

/** A button of somebody else, found also while the closing dialog hides the list from assistive tech. */
const bobsButton = () => rowOf('Bob').getByRole('button', { name: 'Remove Admin', hidden: true });

const isHeldBack = (button: HTMLElement) => button.getAttribute('aria-disabled');

/** The button in the dialog that removes the person. */
const confirmButton = () => within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' });

describe('UsersClient — the dialog shows the person whose Remove was pressed last', () => {
  type Preview = { projectsToTransfer: Array<{ id: string; name: string }> };
  const projects = (...names: string[]): Preview => ({ projectsToTransfer: names.map((name) => ({ id: name, name })) });

  /** Presses Remove in a row. The server answers when the test says so. */
  function pressRemove(name: string) {
    const answer = Promise.withResolvers<Preview>();
    mockGetUserRemovalPreview.mockReturnValueOnce(answer.promise);
    fireEvent.click(rowOf(name).getByRole('button', { name: 'Remove', hidden: true }));
    return answer;
  }

  beforeEach(async () => {
    render(<UsersClient />);
    await screen.findByText('Alice');
  });

  test('a late answer for somebody else does not change the dialog', async () => {
    const alice = pressRemove('Alice');
    const bob = pressRemove('Bob');
    await act(async () => bob.resolve(projects('Handbook')));
    await act(async () => alice.resolve(projects('Recipes')));

    expect(screen.getByRole('heading', { name: 'Remove Bob?' })).toBeInTheDocument();
    expect(screen.getByText('Handbook')).toBeInTheDocument();
    expect(screen.queryByText('Recipes')).not.toBeInTheDocument();

    fireEvent.click(confirmButton());
    await waitFor(() => expect(screen.queryByText('Bob')).not.toBeInTheDocument());
    expect(mockRemoveUser.mock.calls).toEqual([['uid-bob']]);
  });

  test('an earlier answer does not show the person pressed before', async () => {
    const alice = pressRemove('Alice');
    pressRemove('Bob');
    await act(async () => alice.resolve(projects('Recipes')));

    expect(screen.getByRole('heading', { name: 'Remove Bob?' })).toBeInTheDocument();
    expect(screen.queryByText('Recipes')).not.toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  test.each([
    ['answer', (alice: PromiseWithResolvers<Preview>) => alice.resolve(projects('Recipes'))],
    ['failure', (alice: PromiseWithResolvers<Preview>) => alice.reject(new Error('network down'))],
  ])('a late %s does not open a dialog that was closed', async (_case, settle) => {
    const alice = pressRemove('Alice');
    const bob = pressRemove('Bob');
    await act(async () => bob.resolve(projects()));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => settle(alice));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('pressed again after closing, it waits for the new list', async () => {
    const first = pressRemove('Alice');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const second = pressRemove('Alice');
    await act(async () => first.resolve(projects('Recipes')));

    expect(screen.queryByText('Recipes')).not.toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();

    await act(async () => second.resolve(projects('Recipes', 'Handbook')));
    expect(screen.getByText('Recipes')).toBeInTheDocument();
    expect(screen.getByText('Handbook')).toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();
  });

  test('says that it looks for the projects, and removes nobody before it knows them', async () => {
    const alice = pressRemove('Alice');

    expect(screen.getByRole('heading', { name: 'Remove Alice?' })).toBeInTheDocument();
    expect(screen.getByText('Looking for projects that would be transferred to you…')).toBeInTheDocument();
    fireEvent.click(confirmButton());
    expect(mockRemoveUser).not.toHaveBeenCalled();

    await act(async () => alice.resolve(projects()));
    expect(screen.getByText('No project will be transferred to you.')).toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();
  });

  test('removes nobody when the projects could not be read', async () => {
    const alice = pressRemove('Alice');
    await act(async () => alice.reject(new Error('network down')));

    expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded, so nothing can be removed yet/i);
    fireEvent.click(confirmButton());
    expect(mockRemoveUser).not.toHaveBeenCalled();
  });
});

/** The projects in the dialog, each with its mark. */
const listed = () => within(screen.getByRole('region', { name: 'Projects' })).getAllByRole('listitem').map((item) => item.textContent);

/** Removes Alice; the server answers with the projects it transferred. */
async function removeWith(...projects: { id: string; name: string }[]) {
  mockRemoveUser.mockResolvedValue(projects);
  fireEvent.click(confirmButton());
  await waitFor(() => expect(screen.queryByText('Alice')).not.toBeInTheDocument());
}

describe('UsersClient — what a removal transfers', () => {
  const HANDBOOK = { id: 'p-handbook', name: 'Handbook' };
  const RECIPES = { id: 'p-recipes', name: 'Recipes' };
  const ATLAS = { id: 'p-atlas', name: 'Atlas' };

  /** Opens the dialog for Alice with the projects that are found. */
  async function askAbout(...projects: { id: string; name: string }[]) {
    mockGetUserRemovalPreview.mockResolvedValue({ projectsToTransfer: projects });
    render(<UsersClient />);
    await screen.findByText('Alice');
    fireEvent.click(rowOf('Alice').getByRole('button', { name: 'Remove' }));
    await screen.findByText(/This is how it is now/);
  }

  test('says how many projects there are, what else ends, and that the list can change', async () => {
    await askAbout(RECIPES, HANDBOOK);

    expect(screen.getByText('2 projects without another owner will be transferred to you:')).toBeInTheDocument();
    expect(listed()).toEqual(['Handbook', 'Recipes']);
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/leave every project.*assistants lose their access/);
  });

  test('lists what was transferred afterwards and marks what was not on the first list', async () => {
    await askAbout(HANDBOOK);
    expect(screen.getByText('1 project without another owner will be transferred to you:')).toBeInTheDocument();
    await removeWith(HANDBOOK, ATLAS);

    expect(screen.getByRole('heading', { name: 'Alice was removed' })).toBeInTheDocument();
    expect(screen.getByText('2 projects were transferred to you:')).toBeInTheDocument();
    expect(listed()).toEqual(['AtlasNot on the first list', 'Handbook']);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('lists a project that appeared although none was announced', async () => {
    await askAbout();
    await removeWith(ATLAS);

    expect(screen.getByText('1 project was transferred to you:')).toBeInTheDocument();
    expect(listed()).toEqual(['AtlasNot on the first list']);
  });

  test.each([
    [[HANDBOOK], '1 project from the first list was not transferred: it has another owner or was deleted.'],
    [[HANDBOOK, RECIPES], '2 projects from the first list were not transferred: they have another owner or were deleted.'],
  ])('says how many of the announced projects were not transferred', async (announced, text) => {
    await askAbout(...announced);
    await removeWith();

    expect(screen.getByText('No project was transferred to you.')).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('closes without another window when nothing was announced or transferred', async () => {
    await askAbout();
    await removeWith();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('UsersClient — an answer and the buttons', () => {
  test.each([
    ['the answer', () => mockInviteUser.mockResolvedValue(undefined)],
    ['a failure', () => mockInviteUser.mockRejectedValue(new Error('network down'))],
  ])('shows %s to an invitation together with the button for the next one', async (_case, prepare) => {
    prepare();
    render(<UsersClient />);
    await screen.findByText('Alice');
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'new@example.com' } });
    const labels = watchBeside(() => screen.queryByRole('alert'), () => screen.getByRole('button', { name: /^send/i }).textContent);

    fireEvent.click(screen.getByRole('button', { name: 'Send Invitation' }));
    await screen.findByRole('alert');
    await screen.findByRole('button', { name: 'Send Invitation' });

    expect(labels()).toEqual(['Send Invitation']);
  });

  test('shows a new administrator together with buttons that can be pressed again', async () => {
    render(<UsersClient />);
    await screen.findByText('Alice');
    const heldBack = watchBeside(() => rowOf('Alice').queryByText('Admin'), () => isHeldBack(bobsButton()));

    fireEvent.click(rowOf('Alice').getByRole('button', { name: 'Make Admin' }));
    await waitFor(() => expect(rowOf('Alice').getByText('Admin')).toBeInTheDocument());
    await waitFor(() => expect(bobsButton()).toBeEnabled());

    expect(heldBack()).toEqual([null]);
  });

  test('takes a removed person off the list together with giving the buttons back', async () => {
    render(<UsersClient />);
    await screen.findByText('Alice');
    fireEvent.click(rowOf('Alice').getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog');
    const bobWithoutAlice = () => (screen.queryByText('Alice') === null ? screen.getByText('Bob') : null);
    const heldBack = watchBeside(bobWithoutAlice, () => isHeldBack(bobsButton()));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('Alice')).not.toBeInTheDocument());
    await waitFor(() => expect(bobsButton()).toBeEnabled());

    expect(heldBack()).toEqual([null]);
  });

  test('shows open registration as enabled together with a button that can be pressed again', async () => {
    render(<UsersClient />);
    fireEvent.click(await screen.findByRole('button', { name: /disabled — click to enable/i }));
    const enabled = () => screen.queryByRole('button', { name: /enabled — click to disable/i });
    const heldBack = watchBeside(enabled, () => isHeldBack(screen.getByRole('button', { name: /enabled — click to disable/i })));

    await screen.findByRole('button', { name: /enabled — click to disable/i });
    await waitFor(() => expect(enabled()).toBeEnabled());

    expect(heldBack()).toEqual([null]);
  });
});
