'use client';
import { useEffect, useMemo, useRef } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '../ui/providers';
import { ApiErrorNotice } from '../ui/api-error-notice';
import { useI18n } from '../ui/i18n';
import { useRestoredFocus } from '../ui/use-restored-focus';
import type { BoardEvent } from '../../src/realtime/protocol';
import { HistoryMaintenance } from './history-maintenance';
import { DEMO } from '../../src/db/demo';

type ActivityPage = {
  events: BoardEvent[];
  nextBefore: number | null;
  prunedThroughRevision: number;
};

export function ActivityPanel({
  boardId,
  open,
  liveEvents,
  isOwner,
  canOperate,
}: {
  boardId: string;
  open: boolean;
  liveEvents: BoardEvent[];
  isOwner: boolean;
  canOperate: boolean;
}) {
  const { t, locale } = useI18n();
  const history = useInfiniteQuery({
    queryKey: ['activity', boardId],
    enabled: open,
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam, signal }) =>
      api<ActivityPage>(
        `/api/boards/${encodeURIComponent(boardId)}/activity?limit=30${pageParam === undefined ? '' : `&before=${pageParam}`}`,
        { signal },
      ),
    getNextPageParam: (lastPage) => lastPage.nextBefore ?? undefined,
  });
  useRestoredFocus(history.isFetchingNextPage);
  const { data, error, isFetching, refetch } = history;
  // The socket keeps only the newest events, so a busy board can move past the
  // loaded history while the panel stays open. Ask once per missing range.
  const refilledFor = useRef<number | null>(null);
  useEffect(() => {
    if (!open || !data || error || isFetching || !liveEvents.length) return;
    const oldestLive = Math.min(...liveEvents.map((event) => event.revision));
    const newestLoaded = Math.max(
      0,
      ...(data.pages[0]?.events.map((event) => event.revision) ?? []),
    );
    if (oldestLive <= newestLoaded + 1 || refilledFor.current === oldestLive)
      return;
    refilledFor.current = oldestLive;
    void refetch({ cancelRefetch: false });
  }, [open, data, error, isFetching, refetch, liveEvents]);
  // The panel opens below the columns, which can be more than a screen away.
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    heading.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [open]);
  const activity = useMemo(
    () =>
      [
        ...new Map(
          [
            ...(history.data?.pages.flatMap((page) => page.events) ?? []),
            ...liveEvents,
          ].map((event) => [event.eventId, event]),
        ).values(),
      ].sort((a, b) => b.revision - a.revision),
    [history.data, liveEvents],
  );
  if (!open) return null;
  return (
    <section
      ref={panel}
      aria-labelledby="board-activity-title"
      // Leaves room to scroll to the panel before its entries have loaded.
      className={`surface motion-reveal scroll-mt-4 p-6 ${history.isPending ? 'min-h-96' : ''}`}
    >
      <h2
        ref={heading}
        id="board-activity-title"
        tabIndex={-1}
        className="w-fit font-semibold"
      >
        {t('Recent activity')}
      </h2>
      {!!history.data?.pages[0]?.prunedThroughRevision && (
        <p className="mt-3 text-sm text-muted">
          {t(
            'Some older activity details have been cleared. Current board data is preserved.',
          )}
        </p>
      )}
      {history.isPending && (
        <p role="status" className="mt-3 text-sm text-muted">
          {t('Loading activity…')}
        </p>
      )}
      <ApiErrorNotice
        error={history.error}
        className="mt-3"
        retryLabel="Retry activity"
        onRetry={() => {
          if (history.isFetchNextPageError) void history.fetchNextPage();
          else void history.refetch();
        }}
      />
      {!history.isPending && !history.error && activity.length === 0 && (
        <p className="mt-3 text-sm text-muted">
          {t('Board updates will appear here.')}
        </p>
      )}
      <ol className="mt-3 space-y-3">
        {activity.map((event) => (
          <li
            key={event.eventId}
            className="motion-reveal flex gap-4 border-l-2 border-border py-1 pl-4 text-sm"
          >
            <span className="font-medium text-primary tabular-nums">
              #{event.revision}
            </span>
            <span>
              {locale === 'en' ? event.type.replace('.', ' · ') : t(event.type)}
            </span>
            <time
              dateTime={event.createdAt}
              className="ml-auto text-xs text-muted"
            >
              {new Date(event.createdAt).toLocaleString(locale)}
            </time>
          </li>
        ))}
      </ol>
      {history.hasNextPage && !history.error && (
        <button
          className="button secondary mt-4"
          disabled={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
        >
          {history.isFetchingNextPage
            ? t('Loading older activity…')
            : t('Load older activity')}
        </button>
      )}
      {isOwner && boardId !== DEMO.board && (
        <HistoryMaintenance boardId={boardId} canOperate={canOperate} />
      )}
    </section>
  );
}
