'use client';
import { focusConfirmButton, isDoubleClick } from '../ui/confirm-button';
import { useI18n } from '../ui/i18n';
import { useEffect, useRef, useState } from 'react';
import { api } from '../ui/providers';
import type { Snapshot } from '../../src/realtime/protocol';
import { asError } from '../../src/lib/api-client';
import { ApiErrorNotice } from '../ui/api-error-notice';
export function Attachments({
  cardId,
  items,
  references = [],
  readOnly,
  enabled = false,
}: {
  cardId: string;
  items: Snapshot['attachments'];
  references?: Snapshot['attachmentReferences'];
  readOnly: boolean;
  enabled?: boolean;
}) {
  const { t } = useI18n();

  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const busyFocus = useRef<Element | null>(null);
  // Disabling the control in use has dropped focus out of the dialog.
  useEffect(() => {
    const previous = busyFocus.current;
    if (busy || document.activeElement !== document.body) return;
    if (previous instanceof HTMLElement)
      (previous.isConnected ? previous : heading.current)?.focus();
  }, [busy]);
  function startBusy() {
    busyFocus.current = document.activeElement;
    setBusy(true);
    setError(null);
  }
  async function remove(id: string) {
    startBusy();
    try {
      await api(`/api/attachments/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setConfirmDelete(null);
      // The file leaves the list; keep focus in the dialog.
      heading.current?.focus();
    } catch (e) {
      setError(asError(e, 'Delete failed'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mt-8 border-t border-border pt-6">
      <h2 ref={heading} tabIndex={-1} className="font-semibold">
        {t('Attachments')}
      </h2>
      <ul className="my-4 space-y-3">
        {items
          .filter((a) => a.cardId === cardId)
          .map((a) => (
            <li
              key={a.id}
              className="flex items-center justify-between gap-3 text-sm"
            >
              {enabled ? (
                <a
                  className="break-all text-primary underline"
                  href={`/api/attachments/${encodeURIComponent(a.id)}`}
                >
                  {a.filename}
                </a>
              ) : (
                <span className="break-all text-muted">{a.filename}</span>
              )}
              {!readOnly && enabled && (
                <div className="flex shrink-0 flex-wrap items-center gap-4 text-xs">
                  <button
                    type="button"
                    className={`text-control text-destructive ${confirmDelete === a.id ? 'font-semibold' : ''}`}
                    disabled={busy}
                    onClick={(event) => {
                      if (confirmDelete !== a.id) setConfirmDelete(a.id);
                      else if (!isDoubleClick(event)) void remove(a.id);
                    }}
                  >
                    {t(
                      confirmDelete === a.id ? 'Confirm remove file' : 'Remove',
                    )}
                  </button>
                  {confirmDelete === a.id && (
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
      {references.some((item) => item.cardId === cardId) && (
        <div className="mb-4 text-sm">
          <p className="text-muted">
            {t(
              'Backup file references only. Original files are not available for download.',
            )}
          </p>
          <ul className="mt-3 space-y-2">
            {references
              .filter((item) => item.cardId === cardId)
              .map((item) => (
                <li key={item.id} className="rounded-lg bg-background p-3">
                  <span className="break-all">{item.filename}</span>
                  <span className="ml-2 text-xs text-muted">
                    {t('{bytes} bytes · File unavailable', {
                      bytes: item.size,
                    })}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}
      <ApiErrorNotice error={error} />
      {!enabled && (
        <p className="notice mb-4 text-sm">
          {t('File uploads and downloads are disabled in this environment.')}
        </p>
      )}
      {!readOnly && enabled && (
        <label className="field">
          {t('Upload a file')}
          <input
            type="file"
            disabled={busy}
            accept="image/png,image/jpeg,image/webp,application/pdf,text/plain"
            onChange={async (e) => {
              const input = e.target;
              const file = input.files?.[0];
              if (!file) return;
              startBusy();
              try {
                if (file.size > 10 * 1024 * 1024)
                  throw new Error('Maximum file size is 10 MB');
                await api(
                  `/api/cards/${encodeURIComponent(cardId)}/attachments`,
                  {
                    method: 'POST',
                    headers: {
                      'Content-Type': file.type,
                      'X-Filename': encodeURIComponent(file.name),
                    },
                    body: file,
                  },
                );
              } catch (e) {
                setError(asError(e, 'Upload failed'));
              } finally {
                // Picking the same file again only fires change once cleared.
                input.value = '';
                setBusy(false);
              }
            }}
          />
          <span className="text-xs text-muted">
            {t('PNG, JPEG, WebP, PDF or text · 10 MB each · 10 files per card')}
          </span>
        </label>
      )}
    </section>
  );
}
