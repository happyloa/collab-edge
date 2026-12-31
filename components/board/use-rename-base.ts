'use client';
import { useEffect, useRef } from 'react';
import type { Pending } from '../../src/realtime/socket-client';

type Named = { name: string; revision: number };

/**
 * Names the revision a new name for a board or column is based on. That is the
 * current one while the name is still what the edit started from, so that the
 * user's own earlier renames cannot conflict, and otherwise the one the edit
 * started at, so that a name given by someone else always does.
 */
export function useRenameBase(
  id: string,
  current: Named,
  pending: Pending[],
  opened: Named | null = null,
) {
  const start = useRef(opened);
  const own = pending.flatMap(({ state, mutation }): Named[] => {
    const { command, baseRevision } = mutation;
    return state === 'pending' &&
      (command.type === 'board.rename' ||
        command.type === 'column.create' ||
        command.type === 'column.rename') &&
      command.payload.id === id
      ? [{ name: command.payload.title, revision: baseRevision }]
      : [];
  });
  // An own name still unconfirmed is the one on screen, and what the edit goes
  // on from. It can hide a newer one, which must not count as seen.
  const follow = () => {
    for (const { name, revision } of own)
      if (start.current)
        start.current = {
          name,
          revision: Math.min(start.current.revision, revision),
        };
  };
  useEffect(follow);
  return {
    /** Until an own name is confirmed, no revision includes it. */
    unconfirmed: own.length > 0,
    begin: () => {
      start.current ??= current;
      follow();
    },
    end: () => {
      start.current = null;
    },
    base: () =>
      start.current && start.current.name !== current.name
        ? start.current.revision
        : current.revision,
  };
}
