import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BoardLoader } from '../components/board/board';
import type { BoardData } from '../components/board/types';
import {
  DraftError,
  activateDraftOwner,
  listDrafts,
  listStoredDrafts,
  removeDraft,
  saveDraft,
  type CardDraft,
} from '../src/drafts/store';
import type { Mutation, Patch, ServerMessage } from '../src/realtime/protocol';

vi.mock('../src/drafts/store', async (original) => ({
  ...(await original<typeof import('../src/drafts/store')>()),
  activateDraftOwner: vi.fn(),
  listDrafts: vi.fn(),
  listStoredDrafts: vi.fn(),
  removeDraft: vi.fn(),
  saveDraft: vi.fn(),
}));

const boardId = crypto.randomUUID();
const alice = crypto.randomUUID();
const bob = crypto.randomUUID();
const data: BoardData = {
  snapshot: {
    board: {
      id: boardId,
      workspaceId: crypto.randomUUID(),
      name: 'Project',
      revision: 1,
      nameRevision: 1,
      archived: false,
    },
    columns: [],
    cards: [],
    comments: [],
    attachments: [],
  },
  role: 'OWNER',
  user: { id: alice, name: 'Alice' },
  people: [{ id: alice, name: 'Alice' }],
};
const sockets: FakeSocket[] = [];
class FakeSocket {
  static readonly OPEN = 1;
  readyState = 1;
  mutations: Mutation[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() {
    sockets.push(this);
  }
  send(text: string) {
    const { mutation } = JSON.parse(text) as { mutation?: Mutation };
    if (mutation) this.mutations.push(mutation);
  }
  close() {}
}
beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.mocked(activateDraftOwner).mockResolvedValue({
    ownerId: alice,
    epoch: 'epoch',
  });
  vi.mocked(listDrafts).mockReset().mockResolvedValue([]);
  vi.mocked(listStoredDrafts).mockResolvedValue([]);
  vi.mocked(saveDraft).mockReset().mockResolvedValue();
  vi.mocked(removeDraft).mockResolvedValue();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Opens the board as its owner on a connection the test answers itself. */
async function open() {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  client.setQueryData(['board', boardId], data);
  render(
    <QueryClientProvider client={client}>
      <BoardLoader id={boardId} attachmentsEnabled={false} />
    </QueryClientProvider>,
  );
  const socket = sockets.at(-1)!;
  const receive = (message: ServerMessage) =>
    act(async () => socket.onmessage!({ data: JSON.stringify(message) }));
  await receive({ type: 'ready', revision: 1, role: 'OWNER', userId: alice });
  return {
    sent: socket.mutations,
    commit: (
      revision: number,
      payload: Patch,
      actorId = alice,
      clientMutationId: string = crypto.randomUUID(),
    ) =>
      receive({
        type: 'event',
        event: {
          boardId,
          revision,
          eventId: crypto.randomUUID(),
          clientMutationId,
          actorId,
          type: 'board.rename',
          payload,
          createdAt: new Date().toISOString(),
        },
      }),
  };
}
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) =>
  act(async () => fireEvent.click(button(name), { detail: 1 }));

it('closes the board settings on a second press and starts again from the current name', async () => {
  const { sent, commit } = await open();
  expect(button('Board settings')).toHaveAttribute('aria-expanded', 'false');
  await press('Board settings');
  expect(button('Board settings')).toHaveAttribute('aria-expanded', 'true');
  const renamed = { name: 'Theirs', nameRevision: 2, archived: false };
  await commit(2, { board: renamed }, bob);
  // Keeping the old name in the field, but not where it came from, would let
  // the next save replace the teammate's name without a conflict.
  await press('Board settings');
  expect(screen.queryByLabelText('Board name')).not.toBeInTheDocument();
  await press('Board settings');
  expect(screen.getByLabelText('Board name')).toHaveValue('Theirs');
  await press('Save board name');
  expect(sent).toMatchObject([
    { baseRevision: 2, command: { payload: { title: 'Theirs' } } },
  ]);
});

it('waits for the archive to be confirmed before the board can be restored', async () => {
  const { sent, commit } = await open();
  await press('Board settings');
  await press('Archive board');
  await press('Confirm archive board');
  await press('Restore board');
  expect(button('Restore board')).toHaveAttribute(
    'title',
    'Waiting for server confirmation.',
  );
  expect(sent).toHaveLength(1);
  await commit(
    2,
    { board: { name: 'Project', nameRevision: 1, archived: true } },
    alice,
    sent[0]!.clientMutationId,
  );
  await press('Restore board');
  expect(sent[1]).toMatchObject({
    baseRevision: 2,
    command: { type: 'board.restore' },
  });
});

it('keeps what is typed while a column is added, and a refused name', async () => {
  const draft: CardDraft = {
    kind: 'card',
    version: 1,
    id: 'draft',
    ownerId: alice,
    boardId,
    cardId: 'card',
    baseRevision: 1,
    original: { title: '', description: '', assigneeId: null, dueDate: null },
    fields: { title: '', description: '', assigneeId: null, dueDate: null },
    comment: 'Unsent',
    updatedAt: 1,
  };
  vi.mocked(listDrafts).mockResolvedValue([draft]);
  const { sent } = await open();
  const field = screen.getByLabelText<HTMLInputElement>('New column name');
  const add = async (title: string, next: string, stored: Promise<void>) => {
    vi.mocked(saveDraft).mockReturnValueOnce(stored);
    fireEvent.change(field, { target: { value: title } });
    fireEvent.submit(field.form!);
    expect(field).toHaveValue('');
    fireEvent.change(field, { target: { value: next } });
    await act(async () => {});
  };
  await add(' Third ', 'Fourth', Promise.resolve());
  expect(field).toHaveValue('Fourth');
  // Trimmed as on the server: the preview has to equal its answer.
  expect(sent).toMatchObject([{ command: { payload: { title: 'Third' } } }]);
  await add('Fourth', 'Fifth', Promise.reject(new DraftError('full')));
  expect(field).toHaveValue('Fourth Fifth');
  const notice = () => screen.queryByText(/^Draft storage is full\./);
  expect(notice()).toBeVisible();
  await press('Discard draft');
  expect(notice()).not.toBeInTheDocument();
});
