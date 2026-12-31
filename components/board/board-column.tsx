'use client';
import { memo, useEffect, useRef, useState } from 'react';
import { DragOverlay, useDndContext, useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Plus,
  GripVertical,
  MessageSquare,
  MoreHorizontal,
} from 'lucide-react';
import { useI18n } from '../ui/i18n';
import type { Snapshot, Command } from '../../src/realtime/protocol';
import type { Pending } from '../../src/realtime/socket-client';
import type { BoardData, Card } from './types';

function CardDetails({
  card,
  people,
  pending,
  commentCount,
}: {
  card: Card;
  people: BoardData['people'];
  pending: boolean;
  commentCount: number;
}) {
  const { t } = useI18n();
  return (
    <>
      {card.description && (
        <p className="line-clamp-2 text-xs leading-relaxed wrap-anywhere text-muted">
          {card.description}
        </p>
      )}
      <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted">
        <span className="font-mono text-[0.6875rem]">
          CE–{card.id.slice(0, 4).toUpperCase()}
        </span>
        {pending && <span>{t('Saving…')}</span>}
        {commentCount > 0 && (
          <span
            role="img"
            aria-label={t('{count} comment(s)', { count: commentCount })}
            className="inline-flex items-center gap-1"
          >
            <MessageSquare size={13} aria-hidden="true" />
            <span aria-hidden="true">{commentCount}</span>
          </span>
        )}
      </div>
      {(card.assigneeId || card.dueDate) && (
        <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
          {card.assigneeId && (
            <span className="tag max-w-full wrap-anywhere">
              {people.find((p) => p.id === card.assigneeId)?.name ??
                t('Former member')}
            </span>
          )}
          {card.dueDate && (
            <time className="tag font-mono" dateTime={card.dueDate}>
              {card.dueDate}
            </time>
          )}
        </div>
      )}
    </>
  );
}

/**
 * The copy that follows the pointer. A sortable card only follows it inside its
 * own list, so over another column the card would seem to have been dropped.
 */
export function CardDragOverlay({
  cards,
  people,
  commentCounts,
}: {
  cards: Card[];
  people: BoardData['people'];
  commentCounts: Map<string, number>;
}) {
  const { active } = useDndContext();
  const card = cards.find((item) => item.id === active?.id);
  return (
    // The move shows once it is queued; animating back first would contradict it.
    <DragOverlay dropAnimation={null} className="cursor-grabbing">
      {card && (
        <div
          inert
          data-drag-overlay
          className="surface px-3 pt-1 pb-3 shadow-float"
        >
          <div className="flex items-start gap-1">
            <p className="min-h-11 min-w-0 flex-1 content-center py-2 text-sm leading-snug font-medium wrap-anywhere">
              {card.title}
            </p>
            <span className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center text-foreground">
              <GripVertical size={16} aria-hidden="true" />
            </span>
          </div>
          <CardDetails
            card={card}
            people={people}
            pending={false}
            commentCount={commentCounts.get(card.id) ?? 0}
          />
        </div>
      )}
    </DragOverlay>
  );
}

const SortableCard = memo(function SortableCard({
  card,
  readOnly,
  open,
  pending,
  people,
  commentCount,
}: {
  card: Card;
  readOnly: boolean;
  open: (card: Card) => void;
  pending: boolean;
  people: BoardData['people'];
  commentCount: number;
}) {
  const { t } = useI18n();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: card.id,
    disabled: readOnly,
    attributes: { roleDescription: t('sortable') },
  });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
      }}
      className="surface sortable-surface mb-2 px-3 pt-1 pb-3"
    >
      <div className="flex items-start gap-1">
        <button
          data-card-open={card.id}
          className="min-h-11 min-w-0 flex-1 py-2 text-left text-sm leading-snug font-medium wrap-anywhere"
          onClick={() => open(card)}
        >
          {card.title}
        </button>
        {!readOnly && (
          // Global button styles are unlayered, so these overrides need `!`.
          // Without touch-none the browser scrolls and cancels a touch drag.
          <button
            data-card-handle={card.id}
            className="-mr-2 inline-flex size-11 shrink-0 cursor-grab! touch-none! items-center justify-center rounded-md text-control-border hover:bg-surface-subtle hover:text-foreground"
            aria-label={t('Move {title}', { title: card.title })}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <CardDetails
        card={card}
        people={people}
        pending={pending}
        commentCount={commentCount}
      />
    </div>
  );
});
function Column({
  column,
  children,
}: {
  column: Snapshot['columns'][number];
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  return (
    <section
      ref={setNodeRef}
      aria-label={column.title}
      className={`w-72 shrink-0 rounded-lg px-2 pb-2 ${isOver ? 'bg-surface-subtle' : ''}`}
    >
      {children}
    </section>
  );
}

/**
 * The options menu of a column. A bare `details` stays open until its summary
 * is pressed again, so close it on Escape, on a press anywhere else and when
 * focus moves on, which would leave the focused card hidden under the menu.
 */
function ColumnOptions({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const press = (event: PointerEvent) => {
      if (
        details.current?.open &&
        !details.current.contains(event.target as Node)
      )
        details.current.open = false;
    };
    // On the document: Safari does not focus a control that is clicked, so the
    // key would not reach the menu itself.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !details.current?.open) return;
      details.current.open = false;
      details.current.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', press);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  return (
    <details
      ref={details}
      // Browsers keep at most one details of the same name open.
      name="column-options"
      className="text-xs text-muted"
      onBlur={({ currentTarget: menu, relatedTarget: next }) => {
        // Pressing a button in Safari, or the padding anywhere, focuses an
        // element around the menu instead; the press must still count.
        if (next && !menu.contains(next) && !next.contains(menu))
          menu.open = false;
      }}
    >
      <summary
        className="icon-button size-9 cursor-pointer list-none"
        aria-label={t('Column options')}
        title={t('Column options')}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </summary>
      <div className="surface absolute top-full right-0 z-10 mt-1 w-64 p-3 shadow-float">
        {children}
      </div>
    </details>
  );
}

/** One column: its options, sortable cards and the form that adds a card. */
export function BoardColumn({
  column,
  index,
  columns,
  revision,
  cards,
  hiddenCards,
  readOnly,
  filtered,
  people,
  commentCounts,
  pending,
  mutate,
  openCard,
}: {
  column: Snapshot['columns'][number];
  index: number;
  columns: Snapshot['columns'];
  revision: number;
  cards: Card[];
  /** Cards of this column that the active filters leave out. */
  hiddenCards: Card[];
  readOnly: boolean;
  filtered: boolean;
  people: BoardData['people'];
  commentCounts: Map<string, number>;
  pending: Pending[];
  mutate: (command: Command, base?: number) => Promise<boolean>;
  openCard: (card: Card) => void;
}) {
  const { t } = useI18n();
  // The name and board revision when typing began, so that a rename by someone
  // else since then is a conflict instead of being overwritten.
  const renameFrom = useRef<{ title: string; revision: number } | null>(null);
  // Until an own rename is confirmed, no revision includes it.
  const renaming = pending.some(
    ({ state, mutation: { command } }) =>
      state === 'pending' &&
      command.type === 'column.rename' &&
      command.payload.id === column.id,
  );
  const [addedId, setAddedId] = useState('');
  const added = hiddenCards.find((card) => card.id === addedId);
  return (
    <Column column={column}>
      <div className="relative mb-3 flex min-h-11 items-center gap-2 border-t-2 border-foreground pt-1 pl-1">
        <h2
          className="min-w-0 flex-1 truncate text-sm font-semibold"
          title={column.title}
        >
          {column.title}
        </h2>
        <span className="font-mono text-xs text-muted">{cards.length}</span>
        {!readOnly && (
          <ColumnOptions>
            <form
              className="mb-3 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (renaming) return;
                const form = e.currentTarget;
                const from = renameFrom.current;
                if (
                  await mutate(
                    {
                      type: 'column.rename',
                      payload: {
                        id: column.id,
                        title: String(new FormData(form).get('title')),
                      },
                    },
                    from && from.title !== column.title
                      ? from.revision
                      : revision,
                  )
                ) {
                  // An edited field no longer follows the column's name.
                  renameFrom.current = null;
                  form.reset();
                }
              }}
            >
              <input
                aria-label={t('Rename {title}', {
                  title: column.title,
                })}
                name="title"
                defaultValue={column.title}
                onInput={() => {
                  renameFrom.current ??= { title: column.title, revision };
                }}
                required
                pattern=".*\S.*"
                maxLength={160}
              />
              <button
                type="submit"
                aria-disabled={renaming}
                title={
                  renaming ? t('Waiting for server confirmation.') : undefined
                }
              >
                {t('Save')}
              </button>
            </form>
            <div className="flex flex-wrap gap-3">
              <button
                className="text-control"
                disabled={index === 0}
                onClick={() =>
                  mutate({
                    type: 'column.move',
                    payload: {
                      id: column.id,
                      beforeId: columns[index - 1]?.id ?? null,
                    },
                  })
                }
              >
                {t('Move left')}
              </button>
              <button
                className="text-control"
                disabled={index === columns.length - 1}
                onClick={() =>
                  mutate({
                    type: 'column.move',
                    payload: {
                      id: column.id,
                      beforeId: columns[index + 2]?.id ?? null,
                    },
                  })
                }
              >
                {t('Move right')}
              </button>
              <button
                className="text-control text-destructive"
                onClick={() =>
                  mutate({
                    type: 'column.remove',
                    payload: { id: column.id },
                  })
                }
              >
                {t('Remove empty column')}
              </button>
            </div>
          </ColumnOptions>
        )}
      </div>
      <SortableContext
        items={cards.map((c) => c.id)}
        strategy={verticalListSortingStrategy}
      >
        {cards.map((card) => (
          <SortableCard
            key={card.id}
            card={card}
            commentCount={commentCounts.get(card.id) ?? 0}
            readOnly={readOnly || filtered}
            people={people}
            open={openCard}
            pending={pending.some(
              (p) =>
                p.state === 'pending' &&
                p.mutation.command.payload.id === card.id,
            )}
          />
        ))}
      </SortableContext>
      {cards.length === 0 && (
        <div className="mb-2 px-1 py-4 text-xs text-muted">
          {t(filtered ? 'No matching cards' : 'No cards')}
        </div>
      )}
      {!readOnly && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const id = crypto.randomUUID();
            if (
              await mutate({
                type: 'card.create',
                payload: {
                  id,
                  columnId: column.id,
                  title: String(new FormData(form).get('title')),
                },
              })
            ) {
              form.reset();
              setAddedId(id);
            }
          }}
        >
          <div className="flex items-center gap-1">
            <input
              name="title"
              className="border-dashed bg-transparent"
              aria-label={t('New card in {title}', {
                title: column.title,
              })}
              placeholder={t('Add a card…')}
              onInput={() => setAddedId('')}
              required
              pattern=".*\S.*"
              maxLength={160}
            />
            <button
              type="submit"
              className="icon-button shrink-0"
              aria-label={t('Add card')}
              title={t('Add card')}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
          <p role="status" className="px-1 text-xs wrap-anywhere text-muted">
            {added && (
              <span className="mt-2 block">
                {t('Added {title}. Clear filters to see it.', {
                  title: added.title,
                })}
              </span>
            )}
          </p>
        </form>
      )}
    </Column>
  );
}
