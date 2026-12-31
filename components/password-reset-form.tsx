'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AuthShell } from './ui/auth-shell';
import { useI18n } from './ui/i18n';
import { useHydrated } from './ui/use-hydrated';
import { useRestoredFocus } from './ui/use-restored-focus';
import { api } from './ui/providers';
import { PasswordInput } from './ui/password-input';
import { asError } from '../src/lib/api-client';
import { ApiErrorNotice } from './ui/api-error-notice';

export function PasswordResetForm({
  signedIn = false,
}: {
  signedIn?: boolean;
}) {
  const { t } = useI18n();
  const hydrated = useHydrated();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  useRestoredFocus(busy);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (password !== confirmation) {
      setError(new Error('Passwords do not match'));
      return;
    }
    setBusy(true);
    try {
      await api('/api/auth/password-reset', {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      setPassword('');
      setConfirmation('');
      setDone(true);
    } catch (cause) {
      setError(asError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <h1 className="text-4xl font-semibold">{t('Reset your password')}</h1>
      <p className="mt-3 text-muted">
        {t(
          'First verify your email with Cloudflare Access. This resets the CollabEdge account using that same email.',
        )}
      </p>
      {done ? (
        <div role="status" className="notice mt-8 space-y-4">
          <p>
            {t(
              'Password updated. All previous CollabEdge sessions are signed out.',
            )}
          </p>
          <Link href="/login" className="button">
            {t('Sign in')}
          </Link>
        </div>
      ) : (
        <form
          onSubmit={(event) => void submit(event)}
          className="mt-8 space-y-5"
        >
          <div className="field">
            <label htmlFor="new-password">{t('New password')}</label>
            <PasswordInput
              disabled={!hydrated}
              id="new-password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="confirm-new-password">
              {t('Confirm new password')}
            </label>
            <PasswordInput
              disabled={!hydrated}
              id="confirm-new-password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </div>
          <ApiErrorNotice error={error} />
          <button
            type="submit"
            className="button w-full"
            disabled={busy || !hydrated}
          >
            {t(busy ? 'Just a moment…' : 'Set new password')}
          </button>
        </form>
      )}
      <p className="mt-6 text-center text-sm">
        <Link
          href={signedIn && !done ? '/workspaces' : '/login'}
          className="text-control text-primary"
        >
          {t(signedIn && !done ? 'Back to workspaces' : 'Back to sign in')}
        </Link>
      </p>
    </AuthShell>
  );
}
