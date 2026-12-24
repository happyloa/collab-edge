'use client';
import { useEffect, useState } from 'react';
import { ApiError } from '../../src/lib/api-client';
import { useI18n } from './i18n';

export function ApiErrorNotice({
  error,
  onRetry,
  retryLabel = 'Try again',
  className = '',
}: {
  error: unknown;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  const { t, errorText } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const retryAt = error instanceof ApiError ? error.retryAt : null;
  useEffect(() => {
    if (retryAt === null) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= retryAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);
  if (!error) return null;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Request failed';
  const needsSignIn =
    error instanceof ApiError &&
    ['UNAUTHENTICATED', 'ACCESS_REQUIRED'].includes(error.code);
  // `now` is stale until the first tick when the notice was mounted without an
  // error, so the wait can never exceed what the server asked for.
  const remaining =
    error instanceof ApiError && error.retryAt !== null
      ? Math.min(
          error.retryAfterSeconds ?? 0,
          Math.max(0, Math.ceil((error.retryAt - now) / 1000)),
        )
      : 0;
  return (
    <div className={`notice error ${className}`}>
      <div role="alert">
        <p>{errorText(message)}</p>
        {needsSignIn && (
          <p className="mt-2 text-sm">
            {t(
              'Sign in in another tab, then retry here. Your current inputs stay on this page.',
            )}{' '}
            <a
              className="text-primary underline"
              href="/login"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('Sign in in another tab')}
            </a>
          </p>
        )}
      </div>
      {/* Outside the alert: it changes every second and would be re-announced. */}
      {remaining > 0 && (
        <p className="mt-2 text-sm">
          {t('Try again in {seconds} second(s).', { seconds: remaining })}
        </p>
      )}
      {onRetry && (
        <button
          type="button"
          className="button secondary mt-3"
          disabled={remaining > 0}
          onClick={onRetry}
        >
          {t(retryLabel)}
        </button>
      )}
    </div>
  );
}
