'use client';
import { useCallback, useRef } from 'react';
import {
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type CollisionDetection,
  type KeyboardCoordinateGetter,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { byPosition } from '../../src/realtime/board-reducer';
import type { Snapshot } from '../../src/realtime/protocol';

/** Sensors and drop targeting for cards; `columns` are in display order. */
export function useCardDragging(
  cards: Snapshot['cards'],
  columns: Snapshot['columns'],
) {
  // The slot chosen with Up or Down. Overlap alone would pick the column over
  // a card that is shorter than the dragged one.
  const keyboardTarget = useRef<UniqueIdentifier | null>(null);
  const coordinateGetter = useCallback<KeyboardCoordinateGetter>(
    (event, { context }) => {
      const {
        active,
        over,
        collisionRect,
        droppableRects,
        droppableContainers,
      } = context;
      const vertical = event.code === 'ArrowUp' || event.code === 'ArrowDown';
      const horizontal =
        event.code === 'ArrowLeft' || event.code === 'ArrowRight';
      if ((!vertical && !horizontal) || !active || !collisionRect) return;
      event.preventDefault();

      const rectOf = (id: UniqueIdentifier) =>
        droppableRects.get(id) ??
        droppableContainers.get(id)?.node.current?.getBoundingClientRect();
      const step =
        event.code === 'ArrowRight' || event.code === 'ArrowDown' ? 1 : -1;
      const targetId = String(over?.id ?? active.id);
      const ownColumnId = cards.find((card) => card.id === active.id)?.columnId;
      const currentColumnId =
        cards.find((card) => card.id === targetId)?.columnId ??
        columns.find((column) => column.id === targetId)?.id ??
        ownColumnId;
      const currentIndex = columns.findIndex(
        (column) => column.id === currentColumnId,
      );
      if (currentIndex < 0) return;

      if (horizontal) {
        const nextColumn = columns[currentIndex + step];
        const nextRect = nextColumn && rectOf(nextColumn.id);
        if (!nextRect) return;
        keyboardTarget.current = null;
        return {
          x: nextRect.left + (nextRect.width - collisionRect.width) / 2,
          y: nextRect.top + (nextRect.height - collisionRect.height) / 2,
        };
      }

      const own = currentColumnId === ownColumnId;
      const slots = cards
        .filter((card) => card.columnId === currentColumnId && !card.archived)
        .sort(byPosition)
        .map((card) => card.id);
      // Another column also has a slot after its last card: the column itself.
      if (!own) slots.push(columns[currentIndex]!.id);
      const found = slots.indexOf(targetId);
      const from = found < 0 ? slots.length - 1 : found;
      const next = slots[from + step];
      if (!next) return;
      const atEnd = next === currentColumnId;
      const rect = rectOf(atEnd ? slots[from]! : next);
      if (!rect) return;
      keyboardTarget.current = next;
      const below = own && from + step > slots.indexOf(String(active.id));
      return {
        x: rect.left,
        y: atEnd
          ? rect.bottom
          : below
            ? rect.bottom - collisionRect.height
            : rect.top,
      };
    },
    [cards, columns],
  );
  const collisionDetection = useCallback<CollisionDetection>(
    (args) => {
      if (!args.pointerCoordinates) {
        const chosen = args.droppableContainers.find(
          ({ id }) => id === keyboardTarget.current,
        );
        return chosen ? [{ id: chosen.id }] : rectIntersection(args);
      }
      // The handle sits at the card's right edge, so most of a card dragged
      // right still covers its old column. Trust the pointer for the column.
      const pointed = pointerWithin(args);
      const column = pointed.find(({ id }) =>
        columns.some((item) => item.id === id),
      );
      if (!column) return rectIntersection(args);
      const inColumn = new Set<UniqueIdentifier>([column.id]);
      for (const card of cards)
        if (card.columnId === column.id) inColumn.add(card.id);
      // A tall card overlaps the column more than any short card under it.
      const pointedCards = pointed.filter(
        ({ id }) => id !== column.id && inColumn.has(id),
      );
      if (pointedCards.length > 0) return pointedCards;
      const droppableContainers = args.droppableContainers.filter(({ id }) =>
        inColumn.has(id),
      );
      const top = (id: UniqueIdentifier) =>
        args.droppableRects.get(id)?.top ?? Infinity;
      const [first] = droppableContainers
        .filter(({ id }) => id !== column.id)
        .sort((a, b) => top(a.id) - top(b.id));
      // Over the column's title, a dragged card barely covers the first card,
      // and the column would put it last.
      if (first && args.pointerCoordinates.y < top(first.id))
        return [{ id: first.id }];
      return rectIntersection({ ...args, droppableContainers });
    },
    [cards, columns],
  );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter }),
  );
  const onDragStart = useCallback(() => {
    keyboardTarget.current = null;
  }, []);
  return { sensors, collisionDetection, onDragStart };
}
