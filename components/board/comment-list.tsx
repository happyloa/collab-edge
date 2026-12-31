'use client';
import { useEffect, useRef, useState } from 'react';
import { focusConfirmButton, isDoubleClick } from '../ui/confirm-button';
import { useI18n } from '../ui/i18n';
import {
  id as uuid,
  type Snapshot,
  type Command,
} from '../../src/realtime/protocol';
import type { Pending } from '../../src/realtime/socket-client';
import type { CardDraft } from '../../src/drafts/store';

type Comment = Snapshot['comments'][number];
export type CommentEdit = NonNullable<CardDraft['commentEdit']>;

/** `required` accepts spaces, but the server trims a comment before checking it. */
export function reportBlank(field: HTMLTextAreaElement, message: string) {
  field.setCustomValidity(message);
  field.addEventListener('input', () => field.setCustomValidity(''), {
    once: true,
  });
  field.reportValidity();
}

/** Shown beside the button that sends the text, after "Save changes" did not. */
export function UnsentHint() {
  const { t } = useI18n();
  return (
    <p role="alert" className="text-xs">
      {t('Not sent yet. Save changes does not include comments.')}
    </p>
  );
}

/**
 * A card's comments. Authors can edit and delete their own; a workspace owner
 * can delete anyone's. The open edit lives in the card dialog so it is saved
 * with the card draft and guards closing like any other unsent field.
 */
export function CommentList({
  comments,
  people = [],
  userId,
  canModerate,
  readOnly,
  busy,
  pending = [],
  revision,
  edit,
  onEdit,
  showUnsent = false,
  submit,
}: {
  comments: Comment[];
  people?: { id: string; name: string }[];
  userId: string;
  canModerate: boolean;
  readOnly: boolean;
  busy: boolean;
  pending?: Pending[];
  revision: number;
  edit: CommentEdit | null;
  onEdit: (edit: CommentEdit | null) => void;
  /** Points out that the open edit is still unsent. */
  showUnsent?: boolean;
  submit: (command: Command, base?: number) => Promise<boolean>;
}) {
  const { t, locale } = useI18n();
  const list = useRef<HTMLUListElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const returnTo = useRef<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const canEdit = (comment: Comment) =>
    !readOnly && comment.actorId === userId && !comment.importedAuthorName;
  const canDelete = (comment: Comment) =>
    !readOnly && (comment.actorId === userId || canModerate);
  // Until an own edit is confirmed, no revision includes it, so a further change
  // would conflict with it.
  const unconfirmed = (comment: Comment) =>
    pending.some(
      ({ state, mutation: { command } }) =>
        state === 'pending' &&
        command.type === 'comment.update' &&
        command.payload.id === comment.id,
    );
  // An imported comment belongs to whoever restored it in the database, so its
  // author is the unverified name from the file, shown on its own line below.
  const authorName = (comment: Comment) =>
    comment.importedAuthorName
      ? null
      : (people.find((person) => person.id === comment.actorId)?.name ??
        t('Former member'));
  const target = edit && comments.find((comment) => comment.id === edit.id);
  const editingId = target && canEdit(target) ? target.id : null;
  useEffect(() => {
    if (editingId) editor.current?.focus();
    else if (returnTo.current) {
      list.current
        ?.querySelector<HTMLElement>(
          `[data-comment-edit="${returnTo.current}"]`,
        )
        ?.focus();
      returnTo.current = null;
    }
    // The comment is gone, and focus with it: the unsent text took its place.
    else if (document.activeElement === document.body) editor.current?.focus();
  }, [editingId]);
  function stopEditing(id: string) {
    returnTo.current = id;
    onEdit(null);
  }
  return (
    <>
      <ul ref={list} className="my-4 divide-y divide-border">
        {comments.map((comment) => (
          <li key={comment.id} className="py-3 text-sm first:pt-0">
            <p className="mb-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted">
              {authorName(comment) && (
                <span className="text-sm font-semibold wrap-anywhere text-foreground">
                  {authorName(comment)}
                </span>
              )}
              <time>{new Date(comment.createdAt).toLocaleString(locale)}</time>
              {comment.editedAt && (
                <span title={new Date(comment.editedAt).toLocaleString(locale)}>
                  {t('Edited')}
                </span>
              )}
            </p>
            {edit && editingId === comment.id ? (
              <form
                onSubmit={async (event) => {
                  event.preventDefault();
                  const body = edit.body.trim();
                  if (!body) {
                    if (editor.current)
                      reportBlank(editor.current, t('Enter some text.'));
                    return;
                  }
                  if (
                    body === comment.body ||
                    (await submit(
                      {
                        type: 'comment.update',
                        payload: { id: comment.id, body },
                      },
                      edit.baseRevision,
                    ))
                  )
                    stopEditing(comment.id);
                }}
              >
                <label className="field">
                  <span className="sr-only">{t('Edit comment')}</span>
                  <textarea
                    ref={editor}
                    data-comment-editor
                    aria-label={t('Edit comment')}
                    required
                    maxLength={2000}
                    value={edit.body}
                    onChange={(event) =>
                      onEdit({ ...edit, body: event.target.value })
                    }
                    disabled={busy}
                  />
                </label>
                <div className="mt-3 flex flex-wrap items-center gap-4">
                  <button
                    type="submit"
                    className="button secondary"
                    disabled={busy}
                  >
                    {t('Save comment')}
                  </button>
                  <button
                    type="button"
                    className="text-control"
                    disabled={busy}
                    onClick={() => stopEditing(comment.id)}
                  >
                    {t('Cancel')}
                  </button>
                  {showUnsent && edit.body !== comment.body && <UnsentHint />}
                </div>
              </form>
            ) : (
              <p className="wrap-anywhere whitespace-pre-wrap">
                {comment.body}
              </p>
            )}
            {comment.importedAuthorName && (
              <p className="mt-2 text-xs wrap-anywhere text-muted">
                {t('Imported author: {name} (unverified)', {
                  // A file names only the members of its time; for anyone
                  // else the restore stored their ID.
                  name: uuid.safeParse(comment.importedAuthorName).success
                    ? t('Former member')
                    : comment.importedAuthorName,
                })}
              </p>
            )}
            {editingId !== comment.id &&
              (canEdit(comment) || canDelete(comment)) && (
                <div className="mt-2 flex flex-wrap items-center gap-4 text-xs">
                  {canEdit(comment) && confirmDelete !== comment.id && (
                    <button
                      type="button"
                      data-comment-edit={comment.id}
                      className="text-control text-muted underline underline-offset-4 hover:text-foreground"
                      disabled={busy}
                      aria-disabled={unconfirmed(comment)}
                      title={
                        unconfirmed(comment)
                          ? t('Waiting for server confirmation.')
                          : undefined
                      }
                      onClick={() => {
                        if (!unconfirmed(comment))
                          onEdit({
                            id: comment.id,
                            body: comment.body,
                            baseRevision: revision,
                          });
                      }}
                    >
                      {t('Edit comment')}
                    </button>
                  )}
                  {canDelete(comment) && (
                    <button
                      type="button"
                      className={
                        confirmDelete === comment.id
                          ? 'text-control font-semibold text-destructive'
                          : 'text-control text-muted underline underline-offset-4 hover:text-destructive'
                      }
                      disabled={busy}
                      aria-disabled={unconfirmed(comment)}
                      title={
                        unconfirmed(comment)
                          ? t('Waiting for server confirmation.')
                          : undefined
                      }
                      onClick={async (event) => {
                        if (unconfirmed(comment)) return;
                        if (confirmDelete !== comment.id) {
                          setConfirmDelete(comment.id);
                          return;
                        }
                        if (isDoubleClick(event)) return;
                        if (
                          await submit({
                            type: 'comment.remove',
                            payload: { id: comment.id },
                          })
                        ) {
                          setConfirmDelete(null);
                          // The comment leaves the list; keep focus in the dialog.
                          list.current
                            ?.closest('section')
                            ?.querySelector<HTMLElement>(
                              '[data-conversation-heading]',
                            )
                            ?.focus();
                        }
                      }}
                    >
                      {t(
                        confirmDelete === comment.id
                          ? 'Confirm delete comment'
                          : 'Delete comment',
                      )}
                    </button>
                  )}
                  {confirmDelete === comment.id && (
                    <button
                      type="button"
                      className="text-control"
                      disabled={busy}
                      onClick={(event) => {
                        focusConfirmButton(event.currentTarget);
                        setConfirmDelete(null);
                      }}
                    >
                      {t('Cancel')}
                    </button>
                  )}
                </div>
              )}
          </li>
        ))}
      </ul>
      {edit && !editingId && (
        <div className="notice attention mb-4 space-y-3 text-sm">
          <p>
            {t(
              'This comment can no longer be edited. Your text is kept here so you can copy it.',
            )}
          </p>
          <label className="field">
            {t('Unsent comment edit')}
            <textarea
              ref={editor}
              data-comment-editor
              aria-label={t('Unsent comment edit')}
              value={edit.body}
              readOnly
            />
          </label>
          <button
            type="button"
            className="text-control"
            disabled={busy}
            onClick={() => onEdit(null)}
          >
            {t('Discard draft')}
          </button>
        </div>
      )}
    </>
  );
}
