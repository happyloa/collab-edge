import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useBoard } from '../src/realtime/socket-client';
import type { Snapshot } from '../src/realtime/protocol';

afterEach(() => {
  cleanup();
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
