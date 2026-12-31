import '@testing-library/jest-dom/vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardDialog } from '../components/board/card-dialog';
import {
  DraftError,
  draftErrorMessage,
  removeDraft,
  saveDraft,
  type CardDraft,
} from '../src/drafts/store';
import type { Command, Snapshot } from '../src/realtime/protocol';
import type { Pending } from '../src/realtime/socket-client';

vi.mock('../src/drafts/store', async (original) => ({
  ...(await original<typeof import('../src/drafts/store')>()),
  saveDraft: vi.fn(),
  removeDraft: vi.fn(),
}));
beforeEach(() => {
  vi.mocked(saveDraft).mockReset().mockResolvedValue();
  vi.mocked(removeDraft).mockReset().mockResolvedValue();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
});

type Card = Snapshot['cards'][number];
const card: Card = {
  id: 'card',
  boardId: 'board',
  columnId: 'backlog',
  title: 'Launch',
  description: 'Plan',
  assigneeId: null,
  dueDate: null,
  archived: false,
  position: 0,
  updatedRevision: 1,
  titleRevision: 1,
  descriptionRevision: 1,
  assigneeRevision: 1,
  dueDateRevision: 1,
};
/** The board at a revision, with this card as given. */
function board(revision: number, change: Partial<Card> = {}): Snapshot {
  return {
    board: {
      id: 'board',
      workspaceId: 'workspace',
      name: 'Project',
      revision,
      nameRevision: 1,
      archived: false,
    },
    columns: [
      {
        id: 'backlog',
        boardId: 'board',
        title: 'Backlog',
        position: 0,
        updatedRevision: 1,
        titleRevision: 1,
      },
    ],
    cards: [{ ...card, ...change }],
    comments: [],
    attachments: [],
  };
}
function waiting(
  command: Command,
  state: Pending['state'] = 'pending',
  baseRevision = 1,
) {
  return [
    {
      state,
      mutation: { clientMutationId: 'receipt', baseRevision, command },
    },
  ];
}
const retitle = (title: string): Command => ({
  type: 'card.update',
  payload: { id: card.id, title },
});
type Props = Partial<ComponentProps<typeof CardDialog>>;
function open(
  restoredDraft?: CardDraft,
  { initial = card, state = board(1), pending, ...initialProps }: Props = {},
) {
  const mutate = vi.fn().mockResolvedValue(true);
  const moveCard = vi.fn().mockResolvedValue(true);
  const close = vi.fn();
  const dialog = (
    state: Snapshot,
    pending: Pending[] = [],
    props: Props = {},
  ) => (
    <CardDialog
      initial={initial}
      state={state}
      readOnly={false}
      mutate={mutate}
      close={close}
      people={[]}
      reconnect={vi.fn()}
      connectionStatus="Connected"
      connectionError=""
      draftError=""
      ownerId="alice"
      draftLease={{ ownerId: 'alice', epoch: 'epoch' }}
      restoredDraft={restoredDraft}
      attachmentsEnabled={false}
      pending={pending}
      moveCard={moveCard}
      moveMessage=""
      {...props}
    />
  );
  const { rerender } = render(dialog(state, pending, initialProps));
  return {
    mutate,
    moveCard,
    close,
    update: (state: Snapshot, pending?: Pending[], props?: Props) =>
      rerender(dialog(state, pending, props)),
  };
}
const field = (name: string) =>
  screen.getByLabelText<HTMLInputElement>(name, { exact: true });
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
// The desktop button and the one in the phone's action bar.
const save = () => screen.getAllByRole('button', { name: 'Save changes' })[0]!;
const button = (name: string) => screen.getByRole('button', { name });

it('starts an edit from the current revision unless someone changed that field meanwhile', async () => {
  const { mutate, update } = open();
  mutate.mockResolvedValue(false);
  // The own earlier save of another field, or an unrelated change.
  update(board(5, { description: 'Newer plan' }));
  type('Title', ' Launch day ');
  fireEvent.click(save());
  await waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith(retitle('Launch day'), 5),
  );
  // Archiving covers every field, and this description was never shown.
  await waitFor(() => expect(button('Archive card')).toBeEnabled());
  fireEvent.click(button('Archive card'));
  fireEvent.click(button('Confirm archive card'));
  await waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith(
      { type: 'card.archive', payload: { id: card.id } },
      1,
    ),
  );
  update(board(6, { title: 'A teammate’s title' }));
  fireEvent.click(save());
  await waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith(retitle('Launch day'), 1),
  );
});

it.each([undefined, 3])(
  'does not count a value hidden by an own unconfirmed one as seen (draft: %s)',
  async (draftBase) => {
    // Revision 3 already includes the teammate's description.
    const mine = { description: 'Mine' };
    const own: Command = {
      type: 'card.update',
      payload: { id: card.id, ...mine },
    };
    const initial = { ...card, ...mine };
    const { mutate, update } = open(
      draftBase === undefined
        ? undefined
        : {
            kind: 'card',
            version: 1,
            id: 'draft',
            ownerId: 'alice',
            boardId: 'board',
            cardId: card.id,
            baseRevision: draftBase,
            original: card,
            fields: card,
            comment: 'Unsent',
            updatedAt: 1,
          },
      { initial, state: board(3, mine), pending: waiting(own) },
    );
    mutate.mockResolvedValue(false);
    const saved = async (description: string) => {
      type('Description', description);
      fireEvent.click(save());
      await waitFor(() =>
        expect(mutate.mock.lastCall![0]).toEqual({
          type: 'card.update',
          payload: { id: card.id, description },
        }),
      );
      await waitFor(() => expect(save()).toBeEnabled());
      return mutate.mock.lastCall![1] as number;
    };
    update(board(3, { description: 'Theirs' }), waiting(own, 'conflicted'));
    expect(await saved('Mine again')).toBe(1);
    // The user's own change is no conflict once it is confirmed.
    update(board(4, mine));
    expect(await saved('Mine, improved')).toBe(4);
  },
);

it('a reviewed draft conflicts only on the fields it changed', async () => {
  const { mutate, update } = open({
    kind: 'card',
    version: 1,
    id: 'draft',
    ownerId: 'alice',
    boardId: 'board',
    cardId: card.id,
    baseRevision: 0,
    original: { ...card, title: 'Before the save' },
    fields: { ...card, title: 'Before the save' },
    comment: 'Unsent',
    updatedAt: 1,
  });
  mutate.mockResolvedValue(false);
  update(board(3));
  type('Title', 'Launch again');
  fireEvent.click(save());
  await waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith(retitle('Launch again'), 3),
  );
});

it('holds saving and archiving until this card’s own earlier change is confirmed', async () => {
  const { mutate, update } = open();
  update(
    board(1),
    waiting({
      type: 'card.create',
      payload: { id: card.id, columnId: 'backlog', title: 'Launch' },
    }),
  );
  type('Description', 'First words');
  expect(save()).toBeDisabled();
  expect(button('Archive card')).toBeDisabled();
  expect(
    screen.getAllByText('Waiting for server confirmation.').length,
  ).toBeGreaterThan(0);
  update(board(2));
  expect(
    screen.queryByText('Waiting for server confirmation.'),
  ).not.toBeInTheDocument();
  fireEvent.click(save());
  await waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      {
        type: 'card.update',
        payload: { id: card.id, description: 'First words' },
      },
      2,
    ),
  );
});

it('continues from a retried value once the server accepts it', async () => {
  const { mutate, update } = open();
  mutate.mockResolvedValue(false);
  update(board(1, { title: 'Mine' }), waiting(retitle('Mine')));
  expect(field('Title')).toHaveValue('Launch');
  update(board(2, { title: 'Mine' }));
  expect(field('Title')).toHaveValue('Mine');
  expect(field('Title')).toHaveAccessibleDescription('Server-confirmed value.');
  type('Title', 'Mine, improved');
  fireEvent.click(save());
  await waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith(retitle('Mine, improved'), 2),
  );
  await waitFor(() => expect(save()).toBeEnabled());

  // Text typed over a retried value stays, and still counts as based on it.
  update(board(2, { title: 'Second' }), waiting(retitle('Second')));
  update(board(3, { title: 'Second' }));
  expect(field('Title')).toHaveValue('Mine, improved');
  fireEvent.click(save());
  await waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith(retitle('Mine, improved'), 3),
  );
});

it('does not adopt a retry that was refused or already replaced by a teammate', async () => {
  const { mutate, update } = open();
  update(board(1, { title: 'Mine' }), waiting(retitle('Mine')));
  update(board(2, { title: 'Theirs' }), waiting(retitle('Mine'), 'conflicted'));
  update(board(2, { title: 'Theirs' }));
  expect(field('Title')).toHaveValue('Launch');
  update(board(2, { title: 'Mine' }), waiting(retitle('Mine')));
  update(board(4, { title: 'Theirs again' }));
  expect(field('Title')).toHaveValue('Launch');
  type('Title', 'Mine after all');
  fireEvent.click(save());
  await waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith(retitle('Mine after all'), 1),
  );
});

it('stores the draft again on keep, because another tab may have discarded it', async () => {
  const { close } = open();
  type('Title', 'Do not lose this');
  await screen.findByText('Draft saved on this device.');
  vi.mocked(saveDraft).mockClear();
  fireEvent.click(button('Close card'));
  fireEvent.click(button('Keep draft and close'));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(vi.mocked(saveDraft).mock.calls[0]?.[1]).toMatchObject({
    fields: { title: 'Do not lose this' },
  });
});

it('lets go of the text after an account change on discard, but not on keep', async () => {
  const gone = new DraftError('account-changed');
  vi.mocked(saveDraft).mockRejectedValue(gone);
  vi.mocked(removeDraft).mockRejectedValue(gone);
  const { close } = open();
  type('Title', 'Typed after signing out');
  fireEvent.click(button('Close card'));
  fireEvent.click(button('Keep draft and close'));
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Draft status' }),
    ).toHaveTextContent('Sign in to the original account again'),
  );
  await waitFor(() => expect(button('Discard and close')).toBeEnabled());
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(button('Discard and close'));
  await waitFor(() => expect(close).toHaveBeenCalled());
});

it('returns focus to the dialog after posting a comment and moving the card', async () => {
  const { mutate, moveCard } = open();
  for (const [name, action, back] of [
    ['Post comment', mutate, () => field('Add a comment')],
    ['Move card', moveCard, () => button('Move card')],
  ] as const) {
    let settle = (_accepted: boolean) => {};
    action.mockReturnValue(
      new Promise<boolean>((resolve) => {
        settle = resolve;
      }),
    );
    if (name === 'Post comment') type('Add a comment', 'Ready');
    else fireEvent.click(button('Choose position in column'));
    button(name).focus();
    fireEvent.click(button(name));
    expect(button(name)).toBeDisabled();
    // Unlike browsers, jsdom leaves focus on a control that gets disabled.
    act(() => (document.activeElement as HTMLElement).blur());
    expect(document.body).toHaveFocus();
    await act(async () => settle(true));
    expect(back()).toHaveFocus();
  }
});

it('turns read-only with a reason when a teammate archives the card, keeping unsent text', () => {
  const { update } = open();
  const notice = () => screen.queryByText(/^This card was archived\./);
  type('Add a comment', 'Half a thought');
  field('Add a comment').focus();
  // The user's own archive closes the dialog and needs no explanation.
  update(
    board(1, { archived: true }),
    waiting({ type: 'card.archive', payload: { id: card.id } }),
  );
  expect(notice()).not.toBeInTheDocument();
  expect(field('Title')).not.toHaveAttribute('readonly');
  update(board(2, { archived: true }));
  expect(notice()).toBeVisible();
  expect(field('Title')).toHaveAttribute('readonly');
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  expect(field('Unsent comment')).toHaveValue('Half a thought');
  expect(button('Close card')).toHaveFocus();
});

it('brings the reason to the top each time a change cannot be sent, and at no other time', async () => {
  const draftError =
    'Draft storage is full. Remove older drafts here or on your other boards, or keep this tab open.';
  // The page has already shown this error before the card was opened.
  const { mutate } = open(undefined, { draftError });
  expect(screen.getByText(draftError)).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  const content = field('Title').closest('.card-detail-content')!;
  const press = async (...names: string[]) => {
    content.scrollTop = 500;
    for (const name of names)
      await act(async () => fireEvent.click(button(name)));
  };
  type('Add a comment', 'Ready');
  mutate.mockResolvedValue(false);
  for (let attempt = 0; attempt < 2; attempt++) {
    await press('Post comment');
    expect(content.scrollTop).toBe(0);
    expect(screen.getByRole('alert')).toHaveTextContent(draftError);
  }
  await press('Archive card', 'Confirm archive card');
  expect(content.scrollTop).toBe(0);
  mutate.mockResolvedValue(true);
  await press('Post comment');
  expect(field('Add a comment')).toHaveValue('');
  expect(content.scrollTop).toBe(500);
});

it('shows a draft error once when the draft status already says it', async () => {
  const error = new DraftError('full');
  vi.mocked(saveDraft).mockRejectedValue(error);
  const { update } = open();
  type('Title', 'Too much');
  update(board(1), [], { draftError: draftErrorMessage(error) });
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Draft status' }),
    ).toHaveTextContent(draftErrorMessage(error)),
  );
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('says why nothing can be changed any more only when that happens in the open card', () => {
  const reasons = () =>
    screen.queryAllByText(/board is archived|role does not allow editing/);
  const archivedBoard = board(2);
  archivedBoard.board.archived = true;
  const { update } = open();
  const content = field('Title').closest('.card-detail-content')!;
  content.scrollTop = 500;
  update(archivedBoard, [], { readOnly: true });
  expect(reasons()).toHaveLength(1);
  expect(reasons()[0]).toHaveTextContent('This board is archived.');
  expect(content.scrollTop).toBe(0);
  update(board(3), [], { readOnly: true });
  expect(reasons()[0]).toHaveTextContent('your role does not allow editing');
  update(board(3));
  expect(reasons()).toHaveLength(0);
  cleanup();
  open(undefined, { readOnly: true });
  expect(reasons()).toHaveLength(0);
});

it('stops asking about unsent text once it has been sent', async () => {
  const { update } = open();
  type('Add a comment', 'Ready');
  fireEvent.click(button('Close card'));
  const question = () => screen.queryByText(/^Keep your edits on this device/);
  expect(question()).toBeVisible();
  await act(async () => fireEvent.click(button('Post comment')));
  expect(question()).not.toBeInTheDocument();
  type('Add a comment', 'Another');
  expect(question()).not.toBeInTheDocument();
  type('Add a comment', '');

  // It had focus itself when a retried change arrives with the same text.
  update(board(1, { title: 'Mine' }), waiting(retitle('Mine')));
  type('Title', 'Mine');
  fireEvent.click(button('Close card'));
  expect(question()!.parentElement).toHaveFocus();
  update(board(2, { title: 'Mine' }));
  expect(question()).not.toBeInTheDocument();
  expect(button('Close card')).toHaveFocus();
});

it('keeps the reconnect button focusable while the board connects', () => {
  const reconnect = vi.fn();
  const { update } = open(undefined, { reconnect });
  fireEvent.click(button('Reconnect board'));
  expect(reconnect).toHaveBeenCalledTimes(1);
  update(board(1), [], { reconnect, connectionStatus: 'Connecting' });
  // Browsers drop focus from a control that gets disabled.
  expect(button('Reconnect board')).toBeEnabled();
  expect(button('Reconnect board')).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(button('Reconnect board'));
  expect(reconnect).toHaveBeenCalledTimes(1);
});

it('points to an unsent comment instead of saving nothing in silence', async () => {
  const { mutate, close } = open();
  type('Add a comment', 'Still here');
  fireEvent.click(save());
  expect(field('Add a comment')).toHaveFocus();
  expect(screen.getByRole('alert')).toHaveTextContent('Not sent yet.');
  expect(close).not.toHaveBeenCalled();
  expect(mutate).not.toHaveBeenCalled();
  type('Add a comment', '');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await act(async () => fireEvent.click(save()));
  expect(close).toHaveBeenCalled();
  expect(mutate).not.toHaveBeenCalled();
});

it('refuses a due date the server and the draft store cannot hold', () => {
  open();
  type('Due date', '2027-01-15');
  type('Due date', '20270-01-15');
  expect(field('Due date')).toHaveValue('2027-01-15');
  type('Due date', '');
  expect(field('Due date')).toHaveValue('');
});

it('does not archive on a double-click', async () => {
  const { mutate } = open();
  fireEvent.click(button('Archive card'), { detail: 1 });
  fireEvent.click(button('Confirm archive card'), { detail: 2 });
  expect(mutate).not.toHaveBeenCalled();
  fireEvent.click(button('Confirm archive card'), { detail: 1 });
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
});

it('scrolls to a text field that gets focus, but not to the file input after an upload', async () => {
  const scrollIntoView = vi.fn();
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => (run(), 0));
  open(undefined, { attachmentsEnabled: true });
  const upload = screen.getByLabelText(/Upload a file/);
  for (const control of [upload, field('Title')])
    Object.defineProperty(control, 'scrollIntoView', { value: scrollIntoView });
  upload.focus();
  expect(scrollIntoView).not.toHaveBeenCalled();
  field('Title').focus();
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
});
