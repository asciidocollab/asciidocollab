import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { UserSearchCombobox } from '@/components/user-search-combobox';
import { ApiError } from '@/lib/api/transport';
import type { UserSearchResult } from '@/lib/api';

const mockSearch = jest.fn();

jest.mock('@/lib/api', () => ({
  ApiError: jest.requireActual('@/lib/api/transport').ApiError,
  usersApi: { search: (...arguments_: unknown[]) => mockSearch(...arguments_) },
}));

const alice: UserSearchResult = { userId: 'u1', displayName: 'Alice', maskedEmail: 'a•••@example.com' };
const bob: UserSearchResult = { userId: 'u2', displayName: 'Bob', maskedEmail: 'b•••@example.com' };

const type = (value: string) => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value } });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSearch.mockResolvedValue({ data: { users: [alice, bob] } });
});

describe('UserSearchCombobox', () => {
  test('renders the placeholder', () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} placeholder="Find someone" />);
    expect(screen.getByPlaceholderText('Find someone')).toBeInTheDocument();
  });

  test('does not search for queries shorter than two characters', async () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);
    type('a');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(mockSearch).not.toHaveBeenCalled();
  });

  test('debounces and renders matching results', async () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);

    type('al');

    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(mockSearch).toHaveBeenCalledWith('al', 'p1');
  });

  test('looks for what was typed without the blanks around it', async () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);

    type(' a ');
    type('  alice@example.com ');

    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(mockSearch.mock.calls).toEqual([['alice@example.com', 'p1']]);
  });

  test('tells people apart by their shortened addresses', async () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);

    type('al');

    expect(await screen.findByText('a•••@example.com')).toBeInTheDocument();
    expect(screen.getByText('b•••@example.com')).toBeInTheDocument();
  });

  test('says that an address is found only when typed in full', async () => {
    mockSearch.mockResolvedValue({ data: { users: [] } });
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);
    expect(screen.getByPlaceholderText('Search by name or full email address…')).toBeInTheDocument();

    type('alice@exam');

    expect(await screen.findByText(/only when typed in full/)).toBeInTheDocument();
  });

  test('selecting a user invokes onChange and closes the dropdown', async () => {
    const onChange = jest.fn();
    render(<UserSearchCombobox projectId="p1" value={null} onChange={onChange} />);

    type('al');
    const option = await screen.findByText('Alice');
    fireEvent.mouseDown(option);

    expect(onChange).toHaveBeenCalledWith(alice);
    await waitFor(() => expect(screen.queryByText('Bob')).not.toBeInTheDocument());
  });

  test('shows the selected value formatted in the input', () => {
    render(<UserSearchCombobox projectId="p1" value={alice} onChange={jest.fn()} />);
    expect(screen.getByRole('textbox')).toHaveValue('Alice (a•••@example.com)');
  });

  test('is empty again once the selected user is added and the selection cleared', async () => {
    const { rerender } = render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);
    type('al');
    fireEvent.mouseDown(await screen.findByText('Alice'));
    rerender(<UserSearchCombobox projectId="p1" value={alice} onChange={jest.fn()} />);
    rerender(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  test('typing while a value is selected clears the selection', () => {
    const onChange = jest.fn();
    render(<UserSearchCombobox projectId="p1" value={alice} onChange={onChange} />);

    type('Alice (a•••@example.com)x');
    expect(onChange).toHaveBeenCalledWith(null);
  });

  test('renders a no-results message when the search is empty', async () => {
    mockSearch.mockResolvedValue({ data: { users: [] } });
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);

    type('zz');
    expect(await screen.findByText(/no users found/i)).toBeInTheDocument();
  });

  test.each([
    ['the server answers with an error', new ApiError(500, 'INTERNAL_ERROR', 'boom'), 'The search failed. Try again.'],
    ['the server cannot be reached', new TypeError('Failed to fetch'), 'The search failed. Try again.'],
    ['there were too many searches', new ApiError(429, 'RATE_LIMIT_EXCEEDED', 'slow down'), 'Too many searches. Wait a moment, then try again.'],
  ])('says that the search failed when %s, until something else is typed', async (_when, error, text) => {
    mockSearch.mockResolvedValueOnce({ data: { users: [alice] } }).mockRejectedValueOnce(error);
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);
    type('al');
    expect(await screen.findByText('Alice')).toBeInTheDocument();

    type('zz');

    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    expect(screen.queryByText('Searching…')).not.toBeInTheDocument();
    expect(screen.queryByText(/no users found/i)).not.toBeInTheDocument();

    type('bob');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(await screen.findByText('Bob')).toBeInTheDocument();
  });

  test('ignores what becomes of a search once something else is typed', async () => {
    const slow = Promise.withResolvers<never>();
    mockSearch.mockReturnValueOnce(slow.promise).mockResolvedValueOnce({ data: { users: [bob] } });
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);
    type('al');
    await waitFor(() => expect(mockSearch).toHaveBeenCalledTimes(1));
    type('bob');
    expect(await screen.findByText('Bob')).toBeInTheDocument();

    await act(async () => slow.reject(new Error('too late')));

    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('re-focusing the input reopens the dropdown when results exist', async () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);
    const input = screen.getByRole('textbox');

    type('al');
    await screen.findByText('Alice');

    fireEvent.blur(input);
    await waitFor(() => expect(screen.queryByText('Alice')).not.toBeInTheDocument());

    fireEvent.focus(input);
    expect(await screen.findByText('Alice')).toBeInTheDocument();
  });

  test('blurring with no results keeps the dropdown closed', async () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);
    const input = screen.getByRole('textbox');

    fireEvent.focus(input);
    fireEvent.blur(input);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
  });

  test('is disabled when the disabled prop is set', () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} disabled={true} />);
    expect(screen.getByRole('textbox')).toBeDisabled();
  });

  test('clearing the query below two characters closes the dropdown', async () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);

    type('al');
    await screen.findByText('Alice');

    type('');
    await waitFor(() => expect(screen.queryByText('Alice')).not.toBeInTheDocument());
  });

  test('looks for nothing more once a person is chosen', async () => {
    render(<UserSearchCombobox projectId="p1" value={null} onChange={jest.fn()} />);
    type('al');
    const found = await screen.findByText('Alice');
    jest.useFakeTimers();
    type('ali');
    fireEvent.mouseDown(found);
    await act(() => jest.advanceTimersByTimeAsync(1000));
    jest.useRealTimers();

    expect(mockSearch.mock.calls).toEqual([['al', 'p1']]);
    expect(screen.queryByText('Bob')).toBeNull();
  });
});
