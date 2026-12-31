import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useBoard } from '../src/realtime/socket-client';
import type { Snapshot } from '../src/realtime/protocol';
import {
  DraftError,
  listStoredDrafts,
  removeDraft,
  saveDraft,
  type StoredDraft,
} from '../src/drafts/store';

vi.mock('../src/drafts/store', async (original) => ({
  ...(await original<typeof import('../src/drafts/store')>()),
  listStoredDrafts: vi.fn(),
  removeDraft: vi.fn(),
  saveDraft: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const snapshot: Snapshot = {
  board: {
    id: 'board',
    workspaceId: 'workspace',
    name: 'Project',
    revision: 1,
    nameRevision: 1,
    archived: false,
  },
  columns: [],
  cards: [],
  comments: [],
  attachments: [],
};

it('gives a restored network a fresh set of reconnect attempts', () => {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    static readonly OPEN = 1;
    static readonly CLOSED = 3;
    readyState = 0;
    onclose: ((event: { code: number }) => void) | null = null;
    constructor() {
      sockets.push(this);
    }
    close() {}
  }
  vi.stubGlobal('WebSocket', FakeSocket);
  const { result } = renderHook(() => useBoard(snapshot, 'alice'));
  const fail = () =>
    act(() => {
      sockets.at(-1)!.onclose!({ code: 1006 });
      vi.advanceTimersByTime(31_000);
    });
  for (let attempt = 0; attempt < 9; attempt++) fail();
  expect(sockets).toHaveLength(9);
  expect(result.current.status).toBe('Offline');
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  expect(sockets).toHaveLength(10);
  fail();
  expect(sockets).toHaveLength(11);
  expect(result.current.status).toBe('Connecting');
});

it('stores unsaved changes again once the same account has signed back in', async () => {
  vi.stubGlobal(
    'WebSocket',
    class {
      close() {}
    },
  );
  const stored = (id: string, state: 'pending' | 'failed'): StoredDraft => ({
    kind: 'mutation',
    version: 1,
    id,
    ownerId: 'alice',
    boardId: 'board',
    mutation: {
      clientMutationId: id,
      baseRevision: 1,
      command: { type: 'board.rename', payload: { id: 'board', title: id } },
    },
    state,
    error: state === 'failed' ? 'Refused' : undefined,
    updatedAt: 1,
  });
  const entries = [stored('refused', 'failed'), stored('unsure', 'pending')];
  vi.mocked(listStoredDrafts).mockResolvedValueOnce(entries);
  vi.mocked(saveDraft).mockResolvedValue();
  const { result, rerender } = renderHook(
    (lease) => useBoard(snapshot, 'alice', undefined, lease),
    { initialProps: { ownerId: 'alice', epoch: 'first' } },
  );
  await act(async () => {});
  expect(result.current.pending).toHaveLength(2);
  expect(saveDraft).not.toHaveBeenCalled();

  // Signing out in another tab ended the lease and cleared the device.
  vi.mocked(removeDraft).mockRejectedValue(new DraftError('account-changed'));
  await act(() => result.current.dismiss('refused'));
  expect(result.current.draftError).toContain('The account changed.');
  vi.mocked(listStoredDrafts).mockResolvedValue([]);
  const renew = async (epoch: string) => {
    vi.mocked(saveDraft).mockClear();
    rerender({ ownerId: 'alice', epoch });
    await act(async () => {});
    return vi.mocked(saveDraft).mock.calls;
  };
  expect(await renew('second')).toEqual(
    entries.map((entry) => [
      { ownerId: 'alice', epoch: 'second' },
      { ...entry, updatedAt: expect.any(Number) },
    ]),
  );
  expect(result.current.pending).toHaveLength(2);
  expect(result.current.draftError).toBe('');

  // What another tab has stored already is left alone, and a failure is said.
  vi.mocked(listStoredDrafts).mockResolvedValue([entries[0]!]);
  vi.mocked(saveDraft).mockRejectedValue(new DraftError('full'));
  expect(await renew('third')).toHaveLength(1);
  expect(result.current.draftError).toContain('Draft storage is full.');
  // Discarding a change makes room.
  vi.mocked(removeDraft).mockResolvedValue();
  await act(() => result.current.dismiss('refused'));
  expect(result.current.draftError).toBe('');
});
