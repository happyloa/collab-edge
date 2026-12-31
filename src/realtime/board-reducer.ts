import type { Snapshot, Patch, BoardEvent, Mutation } from './protocol';
function upsert<T extends { id: string }>(items: T[], updates: T[] = []) {
  const values = new Map(items.map((item) => [item.id, item]));
  for (const item of updates) values.set(item.id, item);
  return [...values.values()];
}
export function applyPatch(state: Snapshot, patch: Patch): Snapshot {
  const removed = new Set(patch.removedColumns ?? []);
  const moved = new Map(patch.movedCards?.map((item) => [item.id, item]));
  const cards = upsert(state.cards, patch.cards)
    .map((c) => (moved.has(c.id) ? { ...c, ...moved.get(c.id) } : c))
    .filter((c) => !removed.has(c.columnId));
  const cardIds = new Set(cards.map((c) => c.id));
  const removedComments = new Set(patch.removedComments ?? []);
  return {
    ...state,
    board: { ...state.board, ...patch.board },
    columns: upsert(state.columns, patch.columns).filter(
      (c) => !removed.has(c.id),
    ),
    cards,
    comments: upsert(state.comments, patch.comments).filter(
      (c) => cardIds.has(c.cardId) && !removedComments.has(c.id),
    ),
    attachments: upsert(state.attachments, patch.attachments).filter(
      (a) => cardIds.has(a.cardId) && !patch.removedAttachments?.includes(a.id),
    ),
    attachmentReferences: upsert(
      state.attachmentReferences ?? [],
      patch.attachmentReferences,
    ).filter((attachment) => cardIds.has(attachment.cardId)),
  };
}
export function applyEvent(state: Snapshot, event: BoardEvent) {
  if (event.revision <= state.board.revision) return state;
  if (event.revision !== state.board.revision + 1)
    throw new Error('revision_gap');
  const patched = applyPatch(state, event.payload);
  return { ...patched, board: { ...patched.board, revision: event.revision } };
}
type Positioned = { id: string; position: number };
/** The one ordering used by the server, the optimistic state and the UI. */
export function byPosition(a: Positioned, b: Positioned) {
  return a.position - b.position || a.id.localeCompare(b.id);
}
// Counting siblings would reuse a position left behind by a moved or removed
// entity, so new items always go after the highest existing position.
function nextPosition(items: Positioned[]) {
  return items.reduce((max, item) => Math.max(max, item.position + 1), 0);
}
export function ordered<T extends Positioned>(
  items: T[],
  movingId: string,
  beforeId: string | null,
) {
  const moving = items.find((item) => item.id === movingId);
  if (!moving) throw new Error('Entity not found');
  const rest = items.filter((item) => item.id !== movingId).sort(byPosition);
  const index = beforeId
    ? rest.findIndex((item) => item.id === beforeId)
    : rest.length;
  rest.splice(index < 0 ? rest.length : index, 0, moving);
  return rest.map((item, position) => ({ ...item, position }));
}
export function optimistic(
  state: Snapshot,
  mutation: Mutation,
  actorId: string,
): Snapshot {
  const { command: c } = mutation;
  const revision = state.board.revision;
  switch (c.type) {
    case 'board.rename':
      return { ...state, board: { ...state.board, name: c.payload.title } };
    case 'board.archive':
      return { ...state, board: { ...state.board, archived: true } };
    case 'board.restore':
      return { ...state, board: { ...state.board, archived: false } };
    case 'card.create':
      return applyPatch(state, {
        cards: [
          {
            ...c.payload,
            boardId: state.board.id,
            description: '',
            archived: false,
            position: nextPosition(
              state.cards.filter((v) => v.columnId === c.payload.columnId),
            ),
            updatedRevision: revision,
            titleRevision: revision,
            descriptionRevision: revision,
            assigneeId: null,
            dueDate: null,
            assigneeRevision: revision,
            dueDateRevision: revision,
          },
        ],
      });
    case 'column.create':
      return applyPatch(state, {
        columns: [
          {
            ...c.payload,
            boardId: state.board.id,
            position: nextPosition(state.columns),
            updatedRevision: revision,
            titleRevision: revision,
          },
        ],
      });
    case 'card.update':
      return {
        ...state,
        cards: state.cards.map((card) =>
          card.id === c.payload.id ? { ...card, ...c.payload } : card,
        ),
      };
    case 'column.rename':
      return {
        ...state,
        columns: state.columns.map((col) =>
          col.id === c.payload.id ? { ...col, title: c.payload.title } : col,
        ),
      };
    case 'card.archive':
    case 'card.restore':
      return {
        ...state,
        cards: state.cards.map((card) =>
          card.id === c.payload.id
            ? { ...card, archived: c.type === 'card.archive' }
            : card,
        ),
      };
    case 'column.remove':
      // The server refuses this, so do not preview the loss of the cards.
      if (state.cards.some((card) => card.columnId === c.payload.id))
        return state;
      return applyPatch(state, { removedColumns: [c.payload.id] });
    case 'column.move':
      return {
        ...state,
        columns: ordered(state.columns, c.payload.id, c.payload.beforeId),
      };
    case 'card.move': {
      const moving = state.cards.find((card) => card.id === c.payload.id);
      if (!moving) return state;
      return applyPatch(state, {
        cards: ordered(
          [
            ...state.cards.filter(
              (card) =>
                card.columnId === c.payload.columnId && card.id !== moving.id,
            ),
            { ...moving, columnId: c.payload.columnId },
          ],
          moving.id,
          c.payload.beforeId,
        ),
      });
    }
    case 'comment.create':
      return applyPatch(state, {
        comments: [
          {
            ...c.payload,
            boardId: state.board.id,
            actorId,
            createdAt: new Date().toISOString(),
          },
        ],
      });
    case 'comment.update':
      // An unchanged body is not an edit and must not mark the comment edited.
      if (
        !state.comments.some(
          (comment) =>
            comment.id === c.payload.id && comment.body !== c.payload.body,
        )
      )
        return state;
      return {
        ...state,
        comments: state.comments.map((comment) =>
          comment.id === c.payload.id
            ? {
                ...comment,
                body: c.payload.body,
                editedAt: new Date().toISOString(),
              }
            : comment,
        ),
      };
    case 'comment.remove':
      if (!state.comments.some((comment) => comment.id === c.payload.id))
        return state;
      return applyPatch(state, { removedComments: [c.payload.id] });
  }
}
