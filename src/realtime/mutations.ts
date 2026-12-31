import type { Snapshot, Mutation, Patch } from './protocol';
import { optimistic } from './board-reducer';
import { assert, AppError } from '../lib/errors';
import { LIMITS } from '../lib/limits';
export class ConflictError extends AppError {
  constructor() {
    super(
      409,
      'This field changed while you were editing. Your draft is preserved.',
    );
  }
}
function changedEntity<T extends { id: string }>(
  previous: Map<string, T>,
  current: T,
) {
  const before = previous.get(current.id);
  if (!before) return true;
  if (before === current) return false;
  return Object.keys(current).some(
    (key) => current[key as keyof T] !== before[key as keyof T],
  );
}
/**
 * The last change of a card's own fields. Moves renumber sibling cards, archived
 * ones included, so position alone must not block an archive or a restore.
 */
function contentRevision(card: Snapshot['cards'][number]) {
  return Math.max(
    card.titleRevision,
    card.descriptionRevision,
    card.assigneeRevision,
    card.dueDateRevision,
  );
}
/**
 * Validates a command against the board and returns the patch to commit.
 * `moderator` is true for a workspace owner, who may delete any comment.
 */
export function prepareMutation(
  state: Snapshot,
  mutation: Mutation,
  actorId: string,
  moderator = false,
): Patch {
  const { command: c, baseRevision } = mutation;
  assert(baseRevision <= state.board.revision, 400, 'Invalid base revision');
  assert(
    !state.board.archived ||
      c.type === 'board.archive' ||
      c.type === 'board.restore',
    410,
    'This board is archived',
  );
  const next = state.board.revision + 1;
  const card = state.cards.find((v) => v.id === c.payload.id);
  const column = state.columns.find((v) => v.id === c.payload.id);
  const changed = (revision: number) => {
    if (revision > baseRevision) throw new ConflictError();
  };
  if (
    c.type.startsWith('card.') &&
    c.type !== 'card.create' &&
    c.type !== 'card.archive' &&
    c.type !== 'card.restore'
  )
    assert(card && !card.archived, 404, 'Card no longer exists');
  if (
    c.type.startsWith('column.') &&
    c.type !== 'column.create' &&
    c.type !== 'column.remove'
  )
    assert(column, 404, 'Column no longer exists');
  switch (c.type) {
    case 'board.rename':
      assert(c.payload.id === state.board.id, 400, 'Invalid board ID');
      if (c.payload.title !== state.board.name)
        changed(state.board.nameRevision);
      break;
    case 'board.archive':
      assert(c.payload.id === state.board.id, 400, 'Invalid board ID');
      if (!state.board.archived) changed(state.board.revision);
      break;
    case 'board.restore':
      assert(c.payload.id === state.board.id, 400, 'Invalid board ID');
      if (state.board.archived) changed(state.board.revision);
      break;
    case 'card.restore':
      assert(card, 404, 'Card no longer exists');
      if (card.archived) changed(contentRevision(card));
      break;
    case 'card.create':
      assert(
        state.columns.some((v) => v.id === c.payload.columnId),
        404,
        'Column no longer exists',
      );
      assert(!card, 409, 'Card ID already exists');
      assert(
        state.cards.length < LIMITS.cardsPerBoard,
        429,
        'Board card limit reached',
      );
      break;
    case 'column.create':
      assert(!column, 409, 'Column ID already exists');
      assert(
        state.columns.length < LIMITS.columnsPerBoard,
        429,
        'Column limit reached',
      );
      break;
    case 'card.update':
      if (card) {
        if (
          c.payload.assigneeId !== undefined &&
          c.payload.assigneeId !== card.assigneeId
        )
          changed(card.assigneeRevision);
        if (
          c.payload.dueDate !== undefined &&
          c.payload.dueDate !== card.dueDate
        )
          changed(card.dueDateRevision);
        if (c.payload.title !== undefined && c.payload.title !== card.title)
          changed(card.titleRevision);
        if (
          c.payload.description !== undefined &&
          c.payload.description !== card.description
        )
          changed(card.descriptionRevision);
      }
      break;
    case 'column.rename':
      if (column && c.payload.title !== column.title)
        changed(column.titleRevision);
      break;
    case 'column.remove':
      if (column) {
        changed(column.updatedRevision);
        assert(
          !state.cards.some((v) => v.columnId === column.id),
          409,
          'This column still holds cards, including archived ones. Restore archived cards, then move every card to another column first.',
        );
      }
      break;
    case 'card.archive':
      if (card && !card.archived) changed(contentRevision(card));
      break;
    case 'card.move':
      assert(
        state.columns.some((v) => v.id === c.payload.columnId),
        404,
        'Destination no longer exists',
      );
      break;
    case 'comment.create':
      assert(
        state.cards.some((v) => v.id === c.payload.cardId && !v.archived),
        404,
        'Card no longer exists',
      );
      assert(
        !state.comments.some((v) => v.id === c.payload.id),
        409,
        'Comment ID already exists',
      );
      assert(
        state.comments.filter((v) => v.cardId === c.payload.cardId).length <
          LIMITS.commentsPerCard,
        429,
        'Comment limit reached',
      );
      break;
    case 'comment.update': {
      const comment = state.comments.find((v) => v.id === c.payload.id);
      assert(comment, 404, 'Comment no longer exists');
      assert(
        state.cards.some((v) => v.id === comment.cardId && !v.archived),
        404,
        'Card no longer exists',
      );
      // 409, not 403: the room closes the socket on 403 as lost board access.
      assert(
        comment.actorId === actorId && !comment.importedAuthorName,
        409,
        'Only the author can edit this comment',
      );
      if (c.payload.body !== comment.body) changed(comment.bodyRevision ?? 0);
      break;
    }
    case 'comment.remove': {
      // Removing a comment that is already gone succeeds without a change.
      const comment = state.comments.find((v) => v.id === c.payload.id);
      if (comment) {
        assert(
          state.cards.some((v) => v.id === comment.cardId && !v.archived),
          404,
          'Card no longer exists',
        );
        assert(
          comment.actorId === actorId || moderator,
          409,
          'Only the author or a workspace owner can delete this comment',
        );
        changed(comment.bodyRevision ?? 0);
      }
      break;
    }
  }
  const after = optimistic(state, mutation, actorId);
  const patch: Patch = {};
  if (
    c.type === 'board.rename' ||
    c.type === 'board.archive' ||
    c.type === 'board.restore'
  )
    patch.board = {
      name: after.board.name,
      archived: after.board.archived,
      nameRevision: c.type === 'board.rename' ? next : after.board.nameRevision,
    };
  if (c.type === 'column.remove') patch.removedColumns = [c.payload.id];
  const previousColumns = new Map(state.columns.map((item) => [item.id, item]));
  const previousCards = new Map(state.cards.map((item) => [item.id, item]));
  patch.columns = after.columns
    .filter((v) => changedEntity(previousColumns, v))
    .map((v) => ({
      ...v,
      updatedRevision: next,
      titleRevision:
        c.type === 'column.rename' || c.type === 'column.create'
          ? next
          : v.titleRevision,
    }));
  const changedCards = after.cards.filter((v) =>
    changedEntity(previousCards, v),
  );
  if (c.type === 'card.move')
    // Full copies would spend the lifetime event budget on unchanged text.
    patch.movedCards = changedCards.map(({ id, columnId, position }) => ({
      id,
      columnId,
      position,
      updatedRevision: next,
    }));
  else
    patch.cards = changedCards.map((v) => ({
      ...v,
      updatedRevision: next,
      titleRevision:
        c.type === 'card.create' ||
        (c.type === 'card.update' && c.payload.title !== undefined)
          ? next
          : v.titleRevision,
      descriptionRevision:
        c.type === 'card.create' ||
        (c.type === 'card.update' && c.payload.description !== undefined)
          ? next
          : v.descriptionRevision,
      assigneeRevision:
        c.type === 'card.create' ||
        (c.type === 'card.update' && c.payload.assigneeId !== undefined)
          ? next
          : v.assigneeRevision,
      dueDateRevision:
        c.type === 'card.create' ||
        (c.type === 'card.update' && c.payload.dueDate !== undefined)
          ? next
          : v.dueDateRevision,
    }));
  if (after.comments === state.comments) patch.comments = [];
  else if (c.type === 'comment.remove') {
    patch.comments = [];
    patch.removedComments = [c.payload.id];
  } else if (c.type === 'comment.update')
    patch.comments = after.comments
      .filter((item) => item.id === c.payload.id)
      .map((item) => ({ ...item, bodyRevision: next }));
  else {
    const previousCommentIds = new Set(state.comments.map((item) => item.id));
    patch.comments = after.comments.filter(
      (item) => !previousCommentIds.has(item.id),
    );
  }
  return patch;
}
