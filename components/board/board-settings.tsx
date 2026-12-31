'use client';
import { useEffect, useRef, useState } from 'react';
import { isDoubleClick } from '../ui/confirm-button';
import { useI18n } from '../ui/i18n';
import type { Snapshot, Command } from '../../src/realtime/protocol';

export function BoardSettings({
  initial,
  current,
  held,
  mutate,
  close,
}: {
  initial: Snapshot['board'];
  current: Snapshot['board'];
  /** Own changes are unconfirmed, so no revision includes them yet. */
  held: boolean;
  mutate: (command: Command, base?: number) => Promise<boolean>;
  close: () => void;
}) {
  const { t } = useI18n();
  const reason = held ? t('Waiting for server confirmation.') : undefined;
  const [title, setTitle] = useState(initial.name);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const confirmButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // It replaces the button that had focus.
    if (confirmArchive) confirmButton.current?.focus();
  }, [confirmArchive]);
  return (
    <section
      className="surface motion-reveal mb-4 space-y-4 p-5"
      aria-label={t('Board settings')}
    >
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (held) return;
          if (
            await mutate(
              { type: 'board.rename', payload: { id: initial.id, title } },
              // A name changed by someone else since then is a conflict; the
              // user's own earlier rename is not.
              current.name === initial.name
                ? current.revision
                : initial.revision,
            )
          )
            close();
        }}
      >
        <label className="field">
          {t('Board name')}
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            required
            pattern=".*\S.*"
            maxLength={160}
          />
        </label>
        <button
          type="submit"
          className="button"
          aria-disabled={held}
          title={reason}
        >
          {t('Save board name')}
        </button>
        <button type="button" className="button secondary" onClick={close}>
          {t('Cancel')}
        </button>
      </form>
      {confirmArchive ? (
        <div className="space-y-3">
          <p>
            {t(
              'Archive this board? It will become read-only and disappear from the workspace list. History is retained and still counts toward usage limits.',
            )}
          </p>
          <button
            ref={confirmButton}
            className="button secondary"
            aria-disabled={held}
            title={reason}
            onClick={async (event) => {
              if (held || isDoubleClick(event)) return;
              // Not from `initial.revision`: every change since these settings
              // were opened, one's own included, would be a conflict.
              if (
                await mutate({
                  type: 'board.archive',
                  payload: { id: initial.id },
                })
              )
                close();
            }}
          >
            {t('Confirm archive board')}
          </button>
        </div>
      ) : (
        <button
          className="min-h-11 text-sm text-destructive"
          onClick={() => setConfirmArchive(true)}
        >
          {t('Archive board')}
        </button>
      )}
    </section>
  );
}
