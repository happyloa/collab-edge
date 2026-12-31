'use client';
import { useI18n, LanguageSelect } from '../ui/i18n';
import Link from 'next/link';
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DndContext, type DragEndEvent } from '@dnd-kit/core';
import { ArrowLeft, Activity, Plus, Settings2 } from 'lucide-react';
import { api } from '../ui/providers';
import { ApiErrorNotice } from '../ui/api-error-notice';
import { ApiError } from '../../src/lib/api-client';
import { ThemeToggle } from '../ui/theme';
import { BrandMark } from '../ui/brand-mark';
import { ConnectionStatus } from '../ui/connection-status';
import { NotFoundMessage } from '../ui/not-found-message';
import { PageShell } from '../ui/page-shell';
import { CardDialog } from './card-dialog';
import { ActivityPanel } from './activity-panel';
import { AttemptedChange } from './attempted-change';
import { BoardColumn, CardDragOverlay, submitTitle } from './board-column';
import { BoardFilters } from './board-filters';
import { BoardSettings } from './board-settings';
import { ExportButton } from './export-button';
import { NoticeBar } from './notice-bar';
import { useBoardExport } from './use-board-export';
import type { BoardData, Card } from './types';
import { useBoardDrafts } from './use-board-drafts';
import { useCardDragging } from './use-card-dragging';
import { dropAnchor, useCardMovement } from './use-card-movement';
import type { CardDraft } from '../../src/drafts/store';
import { useBoard, type Pending } from '../../src/realtime/socket-client';
import { matchesCard, localToday } from '../../src/realtime/card-filters';
import { byPosition } from '../../src/realtime/board-reducer';
import type { Snapshot } from '../../src/realtime/protocol';
function focusCardDialogClose(button: HTMLButtonElement) {
  button
    .closest('dialog')
    ?.querySelector<HTMLButtonElement>('[data-card-dialog-close]')
    ?.focus();
}
/** Names the browser tab; an empty title leaves it alone. */
function useTabTitle(name: string) {
  useEffect(() => {
    if (!name) return;
    const title = `${name} · CollabEdge`;
    const previous = document.title;
    document.title = title;
    return () => {
      // A page navigated to may already have set its own title.
      if (document.title === title) document.title = previous;
    };
  }, [name]);
}
function unsavedTitle(item: Pending) {
  return item.state === 'conflicted'
    ? 'Edit conflict'
    : item.state === 'recovered'
      ? 'Recovered edit — review before sending'
      : 'Could not save';
}
export function BoardLoader({
  id,
  attachmentsEnabled,
}: {
  id: string;
  attachmentsEnabled: boolean;
}) {
  const { t } = useI18n();

  const query = useQuery({
    queryKey: ['board', id],
    queryFn: ({ signal }) =>
      api<BoardData>(`/api/boards/${encodeURIComponent(id)}`, { signal }),
  });
  const failed = Boolean(query.error && !query.data);
  const status = query.error instanceof ApiError ? query.error.status : 0;
  const heading = t(
    status === 404 ? 'Page not found' : 'This board could not be opened',
  );
  useTabTitle(failed ? heading : '');
  if (failed && status === 404) return <NotFoundMessage />;
  if (failed)
    return (
      <PageShell>
        <h1 className="mb-6 text-4xl font-semibold">{heading}</h1>
        <ApiErrorNotice
          error={query.error}
          // Asking again does not grant access.
          onRetry={status === 403 ? undefined : () => void query.refetch()}
        />
        <Link href="/workspaces" className="button secondary mt-6">
          {t('Back to workspaces')}
        </Link>
      </PageShell>
    );
  if (!query.data)
    return (
      <main id="main-content" tabIndex={-1} className="px-4 py-10 sm:px-6">
        <div role="status" className="max-w-xs text-sm text-muted">
          <div className="loading-bar mb-3" aria-hidden="true" />
          {t('Loading board…')}
        </div>
      </main>
    );
  return (
    <>
      <ApiErrorNotice
        error={query.error}
        className="m-6"
        onRetry={() => void query.refetch()}
      />
      <Board
        key={`${id}:${query.data.user.id}`}
        initial={query.data}
        refreshPeople={query.refetch}
        attachmentsEnabled={attachmentsEnabled}
      />
    </>
  );
}
function Board({
  initial,
  refreshPeople,
  attachmentsEnabled,
}: {
  initial: BoardData;
  refreshPeople: () => Promise<unknown>;
  attachmentsEnabled: boolean;
}) {
  const { t, errorText, locale } = useI18n();
  const [selected, setSelected] = useState<Card | null>(null);
  const [restoredDraft, setRestoredDraft] = useState<CardDraft | null>(null);
  const openCard = useCallback((card: Card) => {
    setRestoredDraft(null);
    setSelected({ ...card });
  }, []);
  const drafts = useBoardDrafts(initial.user.id, initial.snapshot.board.id);
  const [showActivity, setShowActivity] = useState(false);
  const live = useBoard(
    initial.snapshot,
    initial.user.id,
    selected?.id,
    drafts.lease,
  );
  const { state } = live;
  // The room has just verified the account, which may have signed in again.
  const { renew: renewDraftLease } = drafts;
  useEffect(() => {
    if (live.status === 'Connected') void renewDraftLease();
  }, [live.status, renewDraftLease]);
  const movement = useCardMovement(live, initial.user.id, state);
  const [search, setSearch] = useState('');
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState('');
  const [showArchive, setShowArchive] = useState(false);
  const filtered = Boolean(search.trim() || assignee || due);
  const activeFilterCount =
    Number(Boolean(search.trim())) +
    Number(Boolean(assignee)) +
    Number(Boolean(due));
  const today = localToday();
  const matches = (card: Card) =>
    matchesCard(card, search, assignee, due, today);
  const [settings, setSettings] = useState<Snapshot['board'] | null>(null);
  const readOnly =
    (live.role ?? initial.role) === 'VIEWER' || state.board.archived;
  const workspaceHref = `/workspaces?workspace=${state.board.workspaceId}`;
  useTabTitle(state.board.name);
  // People arrive only with the board request, so ask again once for each
  // person who appears later. Unknown people in the first snapshot have left.
  const askedPeople = useRef<Set<string> | null>(null);
  useEffect(() => {
    const known = new Set(initial.people.map((person) => person.id));
    const unknown = [
      ...state.comments
        .filter((comment) => !comment.importedAuthorName)
        .map((comment) => comment.actorId),
      ...state.cards.flatMap((card) => card.assigneeId ?? []),
    ].filter((id) => !known.has(id));
    // Presence proves membership, even for someone who left and came back.
    for (const { userId } of live.presence)
      if (!known.has(userId)) unknown.push(`online:${userId}`);
    const asked = askedPeople.current;
    askedPeople.current = new Set([...(asked ?? []), ...unknown]);
    if (asked && unknown.some((id) => !asked.has(id))) void refreshPeople();
  }, [
    state.comments,
    state.cards,
    live.presence,
    initial.people,
    refreshPeople,
  ]);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const settingsOpen = Boolean(settings && !readOnly);
  const settingsWereOpen = useRef(false);
  useEffect(() => {
    if (
      settingsWereOpen.current &&
      !settingsOpen &&
      document.activeElement === document.body
    )
      // Archiving the board also removes the settings button.
      (
        settingsButton.current ??
        document.querySelector<HTMLElement>('[data-board-heading]')
      )?.focus();
    settingsWereOpen.current = settingsOpen;
  }, [settingsOpen]);
  // A card mounts again in its new column, which drops focus from its handle.
  const keyboardMove = useRef<{ cardId: string; columnId: string } | null>(
    null,
  );
  useEffect(() => {
    const moved = keyboardMove.current;
    if (
      !moved ||
      !state.cards.some(
        (card) => card.id === moved.cardId && card.columnId === moved.columnId,
      )
    )
      return;
    keyboardMove.current = null;
    if (document.activeElement === document.body)
      document
        .querySelector<HTMLElement>(`[data-card-handle="${moved.cardId}"]`)
        ?.focus();
  }, [state.cards]);
  const columns = useMemo(
    () => [...state.columns].sort(byPosition),
    [state.columns],
  );
  const commentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const comment of state.comments)
      counts.set(comment.cardId, (counts.get(comment.cardId) ?? 0) + 1);
    return counts;
  }, [state.comments]);
  const dragging = useCardDragging(state.cards, columns);
  const savingCount = live.pending.filter(
    (item) => item.state === 'pending',
  ).length;
  const unsaved = live.pending.filter((item) => item.state !== 'pending');
  // A rejected change has its own notice; reconnecting would not help it.
  const connectionError = unsaved.some(
    (item) => item.state === 'failed' && item.error === live.error,
  )
    ? ''
    : live.error;
  // What the first notice above the columns says.
  const noticeMessage = connectionError
    ? errorText(connectionError)
    : t(live.draftError || (unsaved[0] ? unsavedTitle(unsaved[0]) : ''));
  const canExport = live.status === 'Connected' && live.pending.length === 0;
  const { exporting, exportError, exportBoard } = useBoardExport(
    state,
    initial.people,
    canExport,
  );
  // The page behind the open card is inert, so changes of that card that were
  // not saved have to be listed, and settled, in its dialog.
  const cardAttention = live.pending.filter((p) => {
    if (!selected || p.state === 'pending') return false;
    const { command } = p.mutation;
    if (command.type === 'comment.create')
      return command.payload.cardId === selected.id;
    if (command.type === 'comment.update' || command.type === 'comment.remove')
      return state.comments.some(
        (comment) =>
          comment.id === command.payload.id && comment.cardId === selected.id,
      );
    return command.payload.id === selected.id;
  });
  async function dragEnd({ active, over, activatorEvent }: DragEndEvent) {
    if (filtered || readOnly) return;
    if (!over || active.id === over.id) return;
    const anchor = dropAnchor(state, active.id, over.id);
    if (!anchor) return;
    const cardId = String(active.id);
    const moving = state.cards.find((card) => card.id === cardId);
    const refocus =
      activatorEvent instanceof KeyboardEvent &&
      moving?.columnId !== anchor.columnId
        ? { cardId, columnId: anchor.columnId }
        : null;
    keyboardMove.current = refocus;
    const accepted = await movement.move({
      type: 'card.move',
      payload: { id: cardId, ...anchor },
    });
    if (!accepted && keyboardMove.current === refocus)
      keyboardMove.current = null;
  }
  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-surface px-6 py-4">
        <Link href={workspaceHref} className="brand">
          <BrandMark />
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex -space-x-1">
            {live.presence.map((p) => {
              const viewedCard = state.cards.find(
                (card) => card.id === p.selectedCardId && !card.archived,
              );
              const detail =
                p.status === 'idle'
                  ? t('Idle')
                  : viewedCard
                    ? t('Viewing {title}', { title: viewedCard.title })
                    : t('Active');
              const label = `${p.displayName} · ${detail}`;
              return (
                <span
                  key={p.userId}
                  role="img"
                  aria-label={label}
                  title={label}
                  className={`avatar ${p.status === 'idle' ? 'border border-border bg-surface-subtle text-muted' : ''}`}
                >
                  {p.displayName.slice(0, 2).toUpperCase()}
                </span>
              );
            })}
          </div>
          <ConnectionStatus status={live.status} />
          <LanguageSelect />
          <ThemeToggle />
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="px-4 pb-6 sm:px-6">
        <div className="motion-reveal relative flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pt-6 pb-4">
          <div className="min-w-0">
            <div className="relative mb-2 w-fit text-xs text-muted">
              <Link
                href={workspaceHref}
                className="text-control flex items-center gap-1 hover:text-foreground"
              >
                <ArrowLeft size={13} />
                {t('Workspace')}
              </Link>
              {/* Out of the layout: a board that shifts when a change is
                confirmed drops a card being dragged in the wrong place. */}
              <p
                role="status"
                className="absolute top-0 left-full ml-3 whitespace-nowrap"
              >
                {savingCount > 0 &&
                  t('{count} change(s) awaiting confirmation.', {
                    count: savingCount,
                  })}
              </p>
            </div>
            <h1
              data-board-heading
              tabIndex={-1}
              className="text-3xl font-semibold wrap-anywhere sm:text-4xl"
            >
              {state.board.name}
            </h1>
            <p className="mt-2 font-mono text-xs text-muted">
              {t('{role} · Revision {revision}', {
                role: t(live.role ?? initial.role),
                revision: state.board.revision,
              })}
            </p>
          </div>
          <div className="-mx-3 flex flex-wrap items-center gap-1 whitespace-nowrap sm:mx-0">
            {!readOnly && (
              <button
                ref={settingsButton}
                className="button ghost"
                aria-expanded={settingsOpen}
                onClick={() =>
                  setSettings(settings ? null : { ...state.board })
                }
              >
                <Settings2 size={16} aria-hidden="true" />
                <span className="max-sm:sr-only">{t('Board settings')}</span>
              </button>
            )}
            <button
              className="button ghost"
              aria-expanded={showActivity}
              onClick={() => setShowActivity(!showActivity)}
            >
              <Activity size={16} aria-hidden="true" />
              <span className="max-sm:sr-only">{t('Activity')}</span>
            </button>
            <ExportButton
              ready={canExport}
              exporting={exporting}
              onExport={exportBoard}
            />
          </div>
        </div>
        <ApiErrorNotice error={exportError} className="mb-4" />
        {(live.role ?? initial.role) === 'VIEWER' && (
          <p className="notice mb-4">
            {t(
              'You can view this board, but your role does not allow editing.',
            )}
          </p>
        )}
        {state.board.archived && (
          <p className="notice mb-4">
            {t(
              'This board is archived. Its history and files remain available read-only.',
            )}
          </p>
        )}
        {state.board.archived && (live.role ?? initial.role) !== 'VIEWER' && (
          <button
            className="button mb-4"
            disabled={live.status !== 'Connected'}
            // The user's own archive, still unconfirmed, would refuse it.
            aria-disabled={savingCount > 0}
            title={
              savingCount > 0
                ? t('Waiting for server confirmation.')
                : undefined
            }
            onClick={() => {
              if (savingCount > 0) return;
              void live.mutate({
                type: 'board.restore',
                payload: { id: state.board.id },
              });
            }}
          >
            {t('Restore board')}
          </button>
        )}
        <BoardFilters
          search={search}
          assignee={assignee}
          due={due}
          onSearch={setSearch}
          onAssignee={setAssignee}
          onDue={setDue}
          people={initial.people}
          filtered={filtered}
          activeFilterCount={activeFilterCount}
          archiveOpen={showArchive}
          onToggleArchive={() => setShowArchive(!showArchive)}
        />
        {showArchive && (
          <section
            className="surface motion-reveal mb-4 p-4"
            aria-label={t('Archived cards')}
          >
            <h2 className="font-semibold">{t('Archived cards')}</h2>
            {state.cards.filter((c) => c.archived).length === 0 && (
              <p>{t('No archived cards')}</p>
            )}
            {state.cards
              .filter((c) => c.archived)
              .map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <span className="min-w-0 wrap-anywhere">{c.title}</span>
                  {!readOnly && (
                    <button
                      className="button secondary"
                      aria-label={t('Restore {title}', { title: c.title })}
                      onClick={() =>
                        live.mutate({
                          type: 'card.restore',
                          payload: { id: c.id },
                        })
                      }
                    >
                      {t('Restore card')}
                    </button>
                  )}
                </div>
              ))}
          </section>
        )}
        {settings && !readOnly && (
          <BoardSettings
            initial={settings}
            current={state.board}
            pending={live.pending}
            mutate={live.mutate}
            close={() => setSettings(null)}
          />
        )}
        {connectionError && (
          <div data-board-notice tabIndex={-1} className="mb-4">
            <ApiErrorNotice
              error={
                live.status === 'Access expired'
                  ? new ApiError(connectionError, 401, 'UNAUTHENTICATED')
                  : connectionError
              }
              retryLabel="Reconnect board"
              onRetry={live.reconnect}
            />
          </div>
        )}
        {(drafts.error || live.draftError) && (
          <p
            role="alert"
            data-board-notice={live.draftError ? '' : undefined}
            tabIndex={-1}
            className="notice mb-4"
          >
            {t(drafts.error || live.draftError)}
          </p>
        )}
        {drafts.drafts.length > 0 && (
          <section
            aria-label={t('Drafts on this device')}
            className="surface attention mb-4 space-y-3 p-4"
          >
            <h2 className="font-semibold">{t('Drafts on this device')}</h2>
            <p className="text-sm text-muted">
              {t(
                'Saved for seven days in this browser. Review a draft before sending it.',
              )}
            </p>
            {drafts.drafts.map((draft) => {
              const card = state.cards.find((item) => item.id === draft.cardId);
              return (
                <article
                  key={draft.id}
                  className="flex flex-wrap items-center gap-3"
                >
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="wrap-anywhere">
                      {draft.fields.title || t('Untitled draft')}
                    </p>
                    <p className="line-clamp-1 text-xs text-muted">
                      {(
                        draft.comment ||
                        draft.commentEdit?.body ||
                        draft.fields.description
                      ).slice(0, 120)}
                    </p>
                  </div>
                  <time className="text-xs text-muted">
                    {new Date(draft.updatedAt).toLocaleString(locale)}
                  </time>
                  <button
                    className="button secondary"
                    disabled={!card}
                    aria-label={t('Review draft for {title}', {
                      title: draft.fields.title || t('Untitled draft'),
                    })}
                    onClick={() => {
                      if (card) {
                        setRestoredDraft(draft);
                        setSelected({ ...card });
                      }
                    }}
                  >
                    {t('Review draft')}
                  </button>
                  <button
                    className="text-control"
                    onClick={() =>
                      void drafts.discard(draft.id).then(live.clearDraftError)
                    }
                  >
                    {t('Discard draft')}
                  </button>
                </article>
              );
            })}
          </section>
        )}
        {unsaved.map((p) => (
          <div
            key={p.mutation.clientMutationId}
            role="alert"
            data-board-notice
            tabIndex={-1}
            className="notice attention mb-4"
          >
            <strong>{t(unsavedTitle(p))}</strong>
            <p className="my-2">{errorText(p.error)}</p>
            <AttemptedChange
              command={p.mutation.command}
              state={state}
              people={initial.people}
            />
            <div className="mt-3 flex flex-wrap gap-4">
              {p.state === 'conflicted' &&
                p.mutation.command.type === 'card.update' &&
                (() => {
                  const card = state.cards.find(
                    (item) => item.id === p.mutation.command.payload.id,
                  );
                  return card ? (
                    <button
                      className="button secondary"
                      onClick={() => {
                        setRestoredDraft(null);
                        setSelected({ ...card });
                      }}
                    >
                      {t('Review draft')}
                    </button>
                  ) : null;
                })()}
              <button
                className="button secondary"
                onClick={() => live.retry(p)}
              >
                {t('Retry my draft')}
              </button>
              <button
                className="text-control"
                onClick={() => live.dismiss(p.mutation.clientMutationId)}
              >
                {t('Discard draft')}
              </button>
            </div>
          </div>
        ))}
        <DndContext
          {...dragging}
          onDragEnd={dragEnd}
          accessibility={{
            screenReaderInstructions: {
              draggable:
                locale === 'en'
                  ? 'Press Space to pick up a card, arrow keys to move, Space to drop, or Escape to cancel.'
                  : t('Drag instructions'),
            },
            announcements: {
              onDragStart: ({ active }) =>
                t('Picked up {title}.', {
                  title:
                    state.cards.find((card) => card.id === active.id)?.title ??
                    t('Card'),
                }),
              onDragOver: ({ active, over }) =>
                movement.destination(over?.id, active.id),
              onDragEnd: ({ active, over }) =>
                over
                  ? movement.destination(over.id, active.id)
                  : t('Move cancelled. No destination selected.'),
              onDragCancel: () => t('Drag cancelled.'),
            },
          }}
        >
          <div
            className="flex min-h-96 gap-4 overflow-x-auto pb-10"
            role="region"
            aria-label={t('Board columns')}
          >
            {columns.map((column, index) => (
              <BoardColumn
                key={column.id}
                column={column}
                index={index}
                columns={columns}
                revision={state.board.revision}
                cards={state.cards
                  .filter(
                    (c) =>
                      c.columnId === column.id && !c.archived && matches(c),
                  )
                  .sort(byPosition)}
                hiddenCards={state.cards.filter(
                  (c) => c.columnId === column.id && !c.archived && !matches(c),
                )}
                readOnly={readOnly}
                filtered={filtered}
                people={initial.people}
                commentCounts={commentCounts}
                pending={live.pending}
                mutate={live.mutate}
                openCard={openCard}
              />
            ))}
            {!readOnly && (
              <form
                className="w-64 shrink-0 p-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitTitle(e.currentTarget, (title) =>
                    live.mutate({
                      type: 'column.create',
                      payload: { id: crypto.randomUUID(), title },
                    }),
                  );
                }}
              >
                <div className="flex items-center gap-1">
                  <input
                    name="title"
                    className="border-dashed bg-transparent"
                    aria-label={t('New column name')}
                    placeholder={t('New column…')}
                    required
                    pattern=".*\S.*"
                    maxLength={160}
                  />
                  <button
                    type="submit"
                    className="icon-button shrink-0"
                    aria-label={t('+ Add column')}
                    title={t('+ Add column')}
                  >
                    <Plus size={16} aria-hidden="true" />
                  </button>
                </div>
              </form>
            )}
          </div>
          <CardDragOverlay
            cards={state.cards}
            people={initial.people}
            commentCounts={commentCounts}
          />
        </DndContext>
        {noticeMessage && !selected && (
          <NoticeBar
            message={noticeMessage}
            noticeIds={[
              connectionError && 'connection',
              live.draftError && 'draft',
              ...unsaved.map((item) => item.mutation.clientMutationId),
            ].join()}
          />
        )}
        <p role="status" aria-label={t('Card movement')} className="sr-only">
          {selected ? '' : movement.message}
        </p>
        <ActivityPanel
          boardId={state.board.id}
          open={showActivity}
          liveEvents={live.activity}
          isOwner={(live.role ?? initial.role) === 'OWNER'}
          canOperate={live.status === 'Connected' && live.pending.length === 0}
        />
      </main>
      {selected && (
        <CardDialog
          key={`${selected.id}:${restoredDraft?.id ?? 'new'}`}
          initial={selected}
          state={state}
          readOnly={readOnly}
          attachmentsEnabled={attachmentsEnabled}
          pending={live.pending}
          moveCard={movement.move}
          moveMessage={movement.cardId === selected.id ? movement.message : ''}
          people={initial.people}
          mutate={live.mutate}
          reconnect={live.reconnect}
          connectionStatus={live.status}
          connectionError={
            // Its own notice in the dialog already says this.
            cardAttention.some(
              (p) => p.state === 'failed' && p.error === live.error,
            )
              ? ''
              : live.error
          }
          ownerId={initial.user.id}
          canModerate={(live.role ?? initial.role) === 'OWNER'}
          draftLease={drafts.lease}
          restoredDraft={restoredDraft}
          attention={cardAttention.map((p) => (
            <div
              key={p.mutation.clientMutationId}
              role="alert"
              className="notice attention mb-4"
            >
              <strong>
                {t(
                  p.state === 'conflicted'
                    ? 'Edit conflict'
                    : p.state === 'recovered'
                      ? 'Recovered edit — review before sending'
                      : 'Could not save',
                )}
              </strong>
              <p className="my-2">{errorText(p.error)}</p>
              <AttemptedChange
                command={p.mutation.command}
                state={state}
                people={initial.people}
              />
              <div className="mt-3 flex flex-wrap gap-4">
                <button
                  className="button secondary"
                  onClick={(event) => {
                    focusCardDialogClose(event.currentTarget);
                    void live.retry(p);
                  }}
                >
                  {t('Retry my draft')}
                </button>
                <button
                  className="text-control"
                  onClick={(event) => {
                    focusCardDialogClose(event.currentTarget);
                    void live.dismiss(p.mutation.clientMutationId);
                  }}
                >
                  {t('Discard draft')}
                </button>
              </div>
            </div>
          ))}
          close={() => {
            setSelected(null);
            setRestoredDraft(null);
          }}
        />
      )}
    </div>
  );
}
