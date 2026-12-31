import '@testing-library/jest-dom/vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ActivityPanel } from '../components/board/activity-panel';
import { Providers } from '../components/ui/providers';
import type { BoardEvent } from '../src/realtime/protocol';

const boardId = '00000000-0000-4000-8000-000000000001';
function event(revision: number): BoardEvent {
  return {
    boardId,
    revision,
    eventId: `00000000-0000-4000-8000-${String(revision).padStart(12, '0')}`,
    clientMutationId: crypto.randomUUID(),
    actorId: boardId,
    type: 'card.create',
    payload: {},
    createdAt: '2026-10-06T00:00:00Z',
  };
}
const scrollIntoView = vi.fn();
beforeEach(() => {
  // jsdom has no layout and leaves this out.
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  scrollIntoView.mockReset();
});

it('fetches only when opened and keeps deduplicated history during next-page failure and retry', async () => {
  const first = event(3),
    overlap = event(2),
    older = event(1),
    newest = event(4);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ events: [first, overlap], nextBefore: 2 }),
    )
    .mockResolvedValueOnce(
      Response.json(
        {
          error: 'Too many requests. Please wait before trying again.',
          code: 'RATE_LIMITED',
        },
        { status: 429 },
      ),
    )
    .mockResolvedValueOnce(
      Response.json({ events: [overlap, older], nextBefore: null }),
    );
  vi.stubGlobal('fetch', fetch);
  const liveEvents = [overlap, newest];
  const content = (open: boolean) => (
    <Providers>
      <ActivityPanel
        boardId={boardId}
        open={open}
        liveEvents={liveEvents}
        isOwner={false}
        canOperate={true}
      />
    </Providers>
  );
  const { rerender } = render(content(false));
  await act(async () => {});
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
  expect(scrollIntoView).not.toHaveBeenCalled();
  rerender(content(true));
  const panel = await screen.findByRole('region', { name: 'Recent activity' });
  // It opens below the columns, where nothing would seem to have happened.
  expect(within(panel).getByRole('heading')).toHaveFocus();
  expect(scrollIntoView.mock.contexts).toEqual([panel]);
  await waitFor(() =>
    expect(within(panel).getAllByRole('listitem')).toHaveLength(3),
  );
  expect(
    within(panel)
      .getAllByRole('listitem')
      .map((item) => item.textContent?.match(/#\d+/)?.[0]),
  ).toEqual(['#4', '#3', '#2']);
  fireEvent.click(screen.getByRole('button', { name: 'Load older activity' }));
  await screen.findByRole('alert');
  expect(within(panel).getAllByRole('listitem')).toHaveLength(3);
  expect(fetch).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Retry activity' }));
  await waitFor(() =>
    expect(within(panel).getAllByRole('listitem')).toHaveLength(4),
  );
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `/api/boards/${boardId}/activity?limit=30`,
    `/api/boards/${boardId}/activity?limit=30&before=2`,
    `/api/boards/${boardId}/activity?limit=30&before=2`,
  ]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Load older activity' }),
  ).not.toBeInTheDocument();
  rerender(content(false));
  rerender(content(true));
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(4));
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('refetches history when live events have moved past it and dates each row', async () => {
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => event(to - index));
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ events: range(1, 3), nextBefore: null }),
    )
    .mockResolvedValueOnce(
      Response.json({ events: range(1, 39), nextBefore: null }),
    );
  vi.stubGlobal('fetch', fetch);
  const content = (liveEvents: BoardEvent[]) => (
    <Providers>
      <ActivityPanel
        boardId={boardId}
        open
        liveEvents={liveEvents}
        isOwner={false}
        canOperate={true}
      />
    </Providers>
  );
  const { rerender } = render(content([]));
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3));
  expect(screen.getAllByRole('listitem')[0]).toHaveTextContent(
    new Date('2026-10-06T00:00:00Z').toLocaleString('en'),
  );
  // The next event in sequence leaves no gap.
  rerender(content([event(4)]));
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(4));
  expect(fetch).toHaveBeenCalledTimes(1);
  rerender(content(range(10, 39)));
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(39));
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('does not keep refetching a history that still misses the live events', async () => {
  const fetch = vi
    .fn()
    .mockImplementation(async () =>
      Response.json({ events: [event(1)], nextBefore: null }),
    );
  vi.stubGlobal('fetch', fetch);
  const liveEvents = [event(9)];
  render(
    <Providers>
      <ActivityPanel
        boardId={boardId}
        open
        liveEvents={liveEvents}
        isOwner={false}
        canOperate={true}
      />
    </Providers>,
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(fetch).toHaveBeenCalledTimes(2);
});
