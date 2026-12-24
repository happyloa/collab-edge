'use client';
import {
  useState,
  useRef,
  useEffect,
  useId,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useI18n } from '../ui/i18n';
import { ApiErrorNotice } from '../ui/api-error-notice';
import { ApiError } from '../../src/lib/api-client';
import { Attachments } from './attachments';
import { CommentList, reportBlank, type CommentEdit } from './comment-list';
import { cardFieldStatus, type CardField } from './card-field-status';
import type { Pending } from '../../src/realtime/socket-client';
import type { Snapshot, Command } from '../../src/realtime/protocol';
import { byPosition } from '../../src/realtime/board-reducer';
import { restoreCardDraft } from '../../src/drafts/restore';
import {
  saveDraft,
  removeDraft,
  type CardDraft,
  type DraftLease,
  type DraftFields,
  draftErrorMessage,
} from '../../src/drafts/store';
type Card = Snapshot['cards'][number];
type People = { id: string; name: string }[];
export function CardDialog({
  initial,
  state,
  readOnly,
  mutate,
  close,
  people,
  reconnect,
  connectionStatus,
  connectionError,
  ownerId,
  canModerate = false,
  draftLease,
  restoredDraft,
  attention,
  attachmentsEnabled,
  pending,
  moveCard,
  moveMessage,
}: {
  initial: Card;
  state: Snapshot;
  readOnly: boolean;
  mutate: (command: Command, base?: number) => Promise<boolean>;
  close: () => void;
  people: People;
  reconnect: () => void;
  connectionStatus: string;
  connectionError: string;
  ownerId: string;
  canModerate?: boolean;
  draftLease: DraftLease | null;
  restoredDraft?: CardDraft | null;
  attention?: ReactNode;
  attachmentsEnabled: boolean;
  pending: Pending[];
  moveCard: (
    command: Extract<Command, { type: 'card.move' }>,
  ) => Promise<boolean>;
  moveMessage: string;
}) {
  const { t } = useI18n();

  const dialog = useRef<HTMLDialogElement>(null);
  const closeGuard = useRef<HTMLDivElement>(null);
  const archiveButton = useRef<HTMLButtonElement>(null);
  const commentField = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef<Element | null>(null);
  const editFormId = useId();
  const [restored] = useState(() => {
    const current: DraftFields = {
      title: initial.title,
      description: initial.description,
      assigneeId: initial.assigneeId,
      dueDate: initial.dueDate,
    };
    return restoredDraft
      ? restoreCardDraft(restoredDraft, current)
      : { original: current, fields: current };
  });
  const original = restored.original;
  const [draftId] = useState(() => restoredDraft?.id ?? crypto.randomUUID());
  const [title, setTitle] = useState(restored.fields.title);
  const [description, setDescription] = useState(restored.fields.description);
  const [assigneeId, setAssigneeId] = useState(
    restored.fields.assigneeId ?? '',
  );
  const [dueDate, setDueDate] = useState(restored.fields.dueDate ?? '');
  const [comment, setComment] = useState(restoredDraft?.comment ?? '');
  const [commentEdit, setCommentEdit] = useState<CommentEdit | null>(
    restoredDraft?.commentEdit ?? null,
  );
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [base] = useState(restoredDraft?.baseRevision ?? state.board.revision);
  const [busy, setBusy] = useState(false);
  const [submittingFields, setSubmittingFields] = useState(false);
  const [beforeId, setBeforeId] = useState('');
  const [positionOpen, setPositionOpen] = useState(false);
  const movePending = useRef(false);
  const [saveStatus, setSaveStatus] = useState(
    restoredDraft ? 'Draft saved on this device.' : '',
  );
  // The last outcome of a draft write, repeated during routine autosaves so
  // the live region does not announce every keystroke.
  const [settledStatus, setSettledStatus] = useState(saveStatus);
  const writes = useRef(Promise.resolve());
  const nextDraft = useRef<CardDraft | 'remove' | null>(null);
  const writing = useRef(false);
  const comments = state.comments.filter((item) => item.cardId === initial.id);
  // An edit whose comment has since been deleted still holds unsent text.
  const commentEditDirty =
    commentEdit !== null &&
    commentEdit.body !==
      comments.find((item) => item.id === commentEdit.id)?.body;
  const dirty =
    title !== original.title ||
    description !== original.description ||
    (assigneeId || null) !== original.assigneeId ||
    (dueDate || null) !== (original.dueDate || null) ||
    comment !== '' ||
    commentEditDirty;
  const currentCard =
    state.cards.find((card) => card.id === initial.id) ?? initial;
  const fieldStatusId = (field: CardField) => `${editFormId}-${field}-status`;
  function fieldStatus(field: CardField, value: string | null) {
    const status = cardFieldStatus({
      field,
      value,
      original: original[field],
      current: currentCard,
      pending,
      busy: submittingFields,
      saveStatus,
    });
    // The settled state is the normal case; only say it to screen readers and
    // keep the visible line for drafts, pending saves and conflicts.
    return (
      <span
        id={fieldStatusId(field)}
        className={
          status === 'Server-confirmed value.'
            ? 'sr-only'
            : 'block text-xs font-normal text-muted'
        }
      >
        {t(status)}
      </span>
    );
  }
  useEffect(() => {
    if (readOnly) return;
    if (!draftLease) return;
    const draft: CardDraft = {
      kind: 'card',
      version: 1,
      id: draftId,
      ownerId,
      boardId: state.board.id,
      cardId: initial.id,
      baseRevision: base,
      original,
      fields: {
        title,
        description,
        assigneeId: assigneeId || null,
        dueDate: dueDate || null,
      },
      comment,
      ...(commentEditDirty && commentEdit ? { commentEdit } : {}),
      updatedAt: Date.now(),
    };
    setSaveStatus('Saving draft on this device…');
    nextDraft.current = dirty ? draft : 'remove';
    if (writing.current) return;
    writing.current = true;
    let stored = false;
    const next = writes.current
      .catch(() => {})
      .then(async () => {
        try {
          while (nextDraft.current) {
            const latest = nextDraft.current;
            nextDraft.current = null;
            if (latest === 'remove') await removeDraft(draftLease, draftId);
            else await saveDraft(draftLease, latest);
            stored = latest !== 'remove';
          }
        } finally {
          writing.current = false;
        }
      });
    writes.current = next;
    void next
      .then(() => {
        if (nextDraft.current) return;
        setSaveStatus('Draft saved on this device.');
        setSettledStatus(stored ? 'Draft saved on this device.' : '');
      })
      .catch((error) => {
        setSaveStatus(draftErrorMessage(error));
        setSettledStatus(draftErrorMessage(error));
      });
  }, [
    title,
    description,
    assigneeId,
    dueDate,
    comment,
    commentEdit,
    commentEditDirty,
    dirty,
    readOnly,
    draftLease,
    draftId,
    ownerId,
    state.board.id,
    initial.id,
    base,
    original,
  ]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty && saveStatus !== 'Draft saved on this device.')
        event.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty, saveStatus]);
  useEffect(() => {
    const content = dialog.current?.querySelector<HTMLElement>(
      '.card-detail-content',
    );
    if (!content) return;
    let focusVersion = 0;
    function revealField(event: FocusEvent) {
      const version = ++focusVersion;
      const field = event
        .composedPath()
        .find(
          (target): target is HTMLElement =>
            target instanceof HTMLElement &&
            target.matches('input, select, textarea'),
        );
      if (!field) return;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (version !== focusVersion || !field.isConnected) return;
          const bounds = field.getBoundingClientRect();
          const viewport = content!.getBoundingClientRect();
          if (
            bounds.top < viewport.top + 12 ||
            bounds.bottom > viewport.bottom - 12
          )
            field.scrollIntoView({
              block: 'center',
              inline: 'nearest',
              behavior: 'instant',
            });
        }),
      );
    }
    // WebKit date editors can emit focus without React's delegated focusin.
    content.addEventListener('focus', revealField, true);
    return () => {
      focusVersion++;
      content.removeEventListener('focus', revealField, true);
    };
  }, []);
  useEffect(() => {
    const previousFocus = document.activeElement;
    dialog.current?.showModal();
    dialog.current
      ?.querySelector<HTMLButtonElement>('[data-card-dialog-close]')
      ?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus();
      else document.querySelector<HTMLElement>('[data-board-heading]')?.focus();
    };
  }, []);
  useEffect(() => {
    if (confirmClose) closeGuard.current?.focus();
  }, [confirmClose]);
  function requestClose() {
    if (busy) return;
    if (dirty) {
      if (!confirmClose) returnFocus.current = document.activeElement;
      setConfirmClose(true);
    } else close();
  }
  function continueEditing() {
    setConfirmClose(false);
    const content = dialog.current?.querySelector('.card-detail-content');
    const previous = returnFocus.current;
    if (
      previous instanceof HTMLElement &&
      previous !== dialog.current &&
      previous !== content &&
      dialog.current?.contains(previous)
    )
      previous.focus();
    else
      dialog.current
        ?.querySelector<HTMLElement>('[data-card-dialog-close]')
        ?.focus();
  }
  function containTabFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (
      event.key !== 'Tab' ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;
    const controls = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, [tabindex]',
      ),
    ].filter(
      (element) =>
        element.tabIndex >= 0 &&
        !element.matches(':disabled') &&
        !element.closest('[inert]') &&
        element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility !== 'hidden',
    );
    const destination = event.shiftKey ? controls.at(-1) : controls[0];
    const boundary = event.shiftKey ? controls[0] : controls.at(-1);
    // Native modal inertness protects the page, but Chromium can otherwise
    // leave the document after the last control. Wrap only at the boundary;
    // keep native keyboard navigation within date/select/file controls.
    if (destination && document.activeElement === boundary) {
      event.preventDefault();
      destination.focus();
    }
  }
  async function discardAndClose() {
    setBusy(true);
    try {
      await writes.current.catch(() => {});
      if (draftLease) await removeDraft(draftLease, draftId);
      close();
    } catch (error) {
      setSaveStatus(draftErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  async function keepAndClose() {
    setBusy(true);
    try {
      if (!draftLease) throw new Error('Storage unavailable');
      await writes.current;
      close();
    } catch (error) {
      setSaveStatus(draftErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      onKeyDown={containTabFocus}
      onClose={() => {
        // Browsers let a page cancel only one close request per user
        // activation, so a second Escape closes the dialog natively.
        if (busy || dirty) dialog.current?.showModal();
        requestClose();
        closeGuard.current?.focus();
      }}
      onCancel={(event) => {
        // A dismissed file picker also bubbles a cancel event.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        requestClose();
      }}
      aria-labelledby="card-dialog-title"
      className="motion-dialog card-detail-dialog m-auto max-h-[calc(100dvh_-_1rem)] w-[calc(100%_-_1rem)] max-w-xl overflow-hidden rounded-2xl border border-border bg-surface p-0 text-foreground shadow-float backdrop:bg-black/40 open:flex open:flex-col lg:max-w-4xl"
    >
      <div className="card-detail-content min-h-0 overflow-auto p-5 sm:p-7">
        <div className="mb-5 flex items-center gap-1 border-b border-border pb-3">
          <h2 id="card-dialog-title" className="eyebrow mr-auto">
            {t('CARD DETAILS')}
          </h2>
          <span className="badge mr-1">{t(connectionStatus)}</span>
          {/* Reconnecting stays reachable while "Connected": a session that
              expired elsewhere only shows up on the next message. */}
          <button
            type="button"
            className="icon-button"
            aria-label={t('Reconnect board')}
            title={t('Reconnect board')}
            onClick={reconnect}
            disabled={
              connectionStatus === 'Connecting' ||
              connectionStatus === 'Syncing'
            }
          >
            <RefreshCw size={17} aria-hidden="true" />
          </button>
          <button
            className="icon-button"
            data-card-dialog-close
            aria-label={t('Close card')}
            onClick={requestClose}
            disabled={busy}
          >
            <X size={20} />
          </button>
        </div>
        {attention}
        {dirty && (
          <p
            role="status"
            aria-label={t('Draft status')}
            className="notice attention mb-4 text-sm"
          >
            {t(
              (saveStatus === 'Saving draft on this device…' &&
                settledStatus) ||
                saveStatus ||
                'Draft storage is unavailable. Keep this tab open or copy your edits.',
            )}
          </p>
        )}
        {confirmClose && (
          <div
            ref={closeGuard}
            role="alert"
            tabIndex={-1}
            className="notice attention mb-4 space-y-3"
          >
            <p>{t('Keep your edits on this device before closing?')}</p>
            <div className="flex flex-wrap gap-3">
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => void keepAndClose()}
              >
                {t('Keep draft and close')}
              </button>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => void discardAndClose()}
              >
                {t('Discard and close')}
              </button>
              <button disabled={busy} onClick={continueEditing}>
                {t('Continue editing')}
              </button>
            </div>
          </div>
        )}
        {(connectionError || connectionStatus === 'Access expired') && (
          <ApiErrorNotice
            error={
              connectionStatus === 'Access expired'
                ? new ApiError(connectionError, 401, 'UNAUTHENTICATED')
                : connectionError
            }
            className="mb-4"
          />
        )}
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div className="min-w-0">
            <form
              id={editFormId}
              className="space-y-5"
              onSubmit={async (e) => {
                e.preventDefault();
                const payload: {
                  id: string;
                  title?: string;
                  description?: string;
                  assigneeId?: string | null;
                  dueDate?: string | null;
                } = { id: initial.id };
                if (title !== original.title) payload.title = title;
                if (description !== original.description)
                  payload.description = description;
                if ((assigneeId || null) !== original.assigneeId)
                  payload.assigneeId = assigneeId || null;
                if ((dueDate || null) !== (original.dueDate || null))
                  payload.dueDate = dueDate || null;
                if (Object.keys(payload).length === 1) return;
                if (busy) return;
                setBusy(true);
                setSubmittingFields(true);
                try {
                  if (await mutate({ type: 'card.update', payload }, base)) {
                    // The socket queue is durable before clearing the form draft.
                    await writes.current;
                    if (comment === '' && !commentEditDirty) {
                      if (draftLease) await removeDraft(draftLease, draftId);
                      close();
                    } else {
                      if (draftLease)
                        await saveDraft(draftLease, {
                          kind: 'card',
                          version: 1,
                          id: draftId,
                          ownerId,
                          boardId: state.board.id,
                          cardId: initial.id,
                          baseRevision: base,
                          original: {
                            title,
                            description,
                            assigneeId: assigneeId || null,
                            dueDate: dueDate || null,
                          },
                          fields: {
                            title,
                            description,
                            assigneeId: assigneeId || null,
                            dueDate: dueDate || null,
                          },
                          comment,
                          ...(commentEditDirty && commentEdit
                            ? { commentEdit }
                            : {}),
                          updatedAt: Date.now(),
                        });
                      close();
                    }
                  }
                } catch (error) {
                  setSaveStatus(draftErrorMessage(error));
                } finally {
                  setSubmittingFields(false);
                  setBusy(false);
                }
              }}
            >
              <label className="field">
                <span className="sr-only">{t('Title')}</span>
                <input
                  className="rounded-none border-0 border-b border-border bg-transparent px-0 pt-0 pb-2 text-2xl font-semibold tracking-tight sm:text-2xl"
                  aria-label={t('Title')}
                  aria-describedby={fieldStatusId('title')}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  pattern=".*\S.*"
                  maxLength={160}
                  readOnly={readOnly}
                  disabled={busy}
                />
                {fieldStatus('title', title)}
              </label>
              <label className="field">
                {t('Description')}
                <textarea
                  aria-label={t('Description')}
                  aria-describedby={fieldStatusId('description')}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={10000}
                  readOnly={readOnly}
                  disabled={busy}
                />
                {fieldStatus('description', description)}
              </label>
              <div className="grid gap-5 sm:grid-cols-2">
                <label className="field">
                  {t('Assignee')}
                  <select
                    aria-label={t('Assignee')}
                    aria-describedby={fieldStatusId('assigneeId')}
                    disabled={readOnly || busy}
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                  >
                    <option value="">{t('Unassigned')}</option>
                    {assigneeId && !people.some((p) => p.id === assigneeId) && (
                      <option value={assigneeId}>{t('Former member')}</option>
                    )}
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  {fieldStatus('assigneeId', assigneeId || null)}
                </label>
                <label className="field">
                  {t('Due date')}
                  <input
                    type="date"
                    aria-label={t('Due date')}
                    aria-describedby={fieldStatusId('dueDate')}
                    readOnly={readOnly}
                    disabled={busy}
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                  {fieldStatus('dueDate', dueDate || null)}
                </label>
              </div>
              {!readOnly && (
                <div className="flex flex-wrap justify-between gap-3">
                  <button
                    type="submit"
                    className="button card-desktop-save"
                    disabled={busy}
                  >
                    {t('Save changes')}
                  </button>
                  <button
                    ref={archiveButton}
                    type="button"
                    className="text-sm text-destructive"
                    disabled={busy}
                    onClick={async () => {
                      if (!confirmArchive) {
                        setConfirmArchive(true);
                        return;
                      }
                      if (
                        await mutate(
                          { type: 'card.archive', payload: { id: initial.id } },
                          base,
                        )
                      )
                        // Only queued so far: a rejected archive must not
                        // have cost the user their unsaved text.
                        await (dirty ? keepAndClose() : discardAndClose());
                    }}
                  >
                    {t(
                      confirmArchive ? 'Confirm archive card' : 'Archive card',
                    )}
                  </button>
                  {confirmArchive && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmArchive(false);
                        archiveButton.current?.focus();
                      }}
                    >
                      {t('Cancel')}
                    </button>
                  )}
                </div>
              )}
            </form>
            {!readOnly && (
              <section
                className="mt-6 space-y-3 border-t border-border pt-5"
                aria-label={t('Move without dragging')}
              >
                <label className="field sm:flex-row sm:items-center sm:gap-3 sm:[&>select]:flex-1">
                  {t('Move to')}
                  <select
                    value={
                      state.cards.find((c) => c.id === initial.id)?.columnId ??
                      initial.columnId
                    }
                    disabled={busy}
                    onChange={(e) => {
                      setBeforeId('');
                      void moveCard({
                        type: 'card.move',
                        payload: {
                          id: initial.id,
                          columnId: e.target.value,
                          beforeId: null,
                        },
                      });
                    }}
                  >
                    {[...state.columns].sort(byPosition).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="text-sm text-primary underline underline-offset-4"
                  aria-expanded={positionOpen}
                  onClick={() => setPositionOpen((value) => !value)}
                >
                  {t('Choose position in column')}
                </button>
                {positionOpen && (
                  <form
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (busy || movePending.current) return;
                      const columnId =
                        state.cards.find((card) => card.id === initial.id)
                          ?.columnId ?? initial.columnId;
                      movePending.current = true;
                      setBusy(true);
                      try {
                        await moveCard({
                          type: 'card.move',
                          payload: {
                            id: initial.id,
                            columnId,
                            beforeId: beforeId || null,
                          },
                        });
                      } finally {
                        movePending.current = false;
                        setBusy(false);
                      }
                    }}
                    className="space-y-3"
                  >
                    <label className="field">
                      {t('Position')}
                      <select
                        value={beforeId}
                        onChange={(event) => setBeforeId(event.target.value)}
                        disabled={busy}
                      >
                        <option value="">{t('End of column')}</option>
                        {state.cards
                          .filter(
                            (card) =>
                              !card.archived &&
                              card.id !== initial.id &&
                              card.columnId ===
                                (state.cards.find(
                                  (item) => item.id === initial.id,
                                )?.columnId ?? initial.columnId),
                          )
                          .sort(byPosition)
                          .map((card) => (
                            <option key={card.id} value={card.id}>
                              {t('Before {title}', { title: card.title })}
                            </option>
                          ))}
                      </select>
                    </label>
                    <button
                      className="button secondary"
                      type="submit"
                      disabled={busy}
                      aria-busy={busy}
                    >
                      {t('Move card')}
                    </button>
                  </form>
                )}
                <p
                  role="status"
                  aria-label={t('Card movement')}
                  className="text-sm text-muted"
                >
                  {moveMessage}
                </p>
              </section>
            )}
          </div>
          <div className="min-w-0 lg:border-l lg:border-border lg:pl-8">
            <section className="mt-8 border-t border-border pt-6 lg:mt-0 lg:border-t-0 lg:pt-0">
              <h2
                className="font-semibold"
                tabIndex={-1}
                data-conversation-heading
              >
                {t('Conversation')}
              </h2>
              <CommentList
                comments={comments}
                people={people}
                userId={ownerId}
                canModerate={canModerate}
                readOnly={readOnly}
                busy={busy}
                revision={state.board.revision}
                edit={commentEdit}
                onEdit={setCommentEdit}
                submit={async (command, baseRevision) => {
                  if (busy) return false;
                  setBusy(true);
                  try {
                    return await mutate(command, baseRevision);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
              {readOnly && comment && (
                <label className="field">
                  {t('Unsent comment')}
                  <textarea
                    aria-label={t('Unsent comment')}
                    value={comment}
                    readOnly
                  />
                </label>
              )}
              {!readOnly && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (busy) return;
                    if (!comment.trim()) {
                      if (commentField.current)
                        reportBlank(
                          commentField.current,
                          t('Enter some text.'),
                        );
                      return;
                    }
                    setBusy(true);
                    if (
                      await mutate({
                        type: 'comment.create',
                        payload: {
                          id: crypto.randomUUID(),
                          cardId: initial.id,
                          body: comment,
                        },
                      })
                    )
                      setComment('');
                    setBusy(false);
                  }}
                >
                  <label className="field">
                    {t('Add a comment')}
                    <textarea
                      ref={commentField}
                      aria-label={t('Add a comment')}
                      name="body"
                      required
                      maxLength={2000}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <button
                    type="submit"
                    className="button secondary mt-3"
                    disabled={busy}
                  >
                    {t('Post comment')}
                  </button>
                </form>
              )}
            </section>
            <Attachments
              cardId={initial.id}
              items={state.attachments}
              references={state.attachmentReferences}
              readOnly={readOnly}
              enabled={attachmentsEnabled}
            />
          </div>
        </div>
      </div>
      {!readOnly && (
        <div className="card-mobile-actions flex shrink-0 gap-3 border-t border-border bg-surface px-5 pt-3 sm:hidden">
          <button
            type="submit"
            form={editFormId}
            className="button"
            disabled={busy}
          >
            {t('Save changes')}
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={requestClose}
            disabled={busy}
          >
            {t('Cancel')}
          </button>
        </div>
      )}
    </dialog>
  );
}
