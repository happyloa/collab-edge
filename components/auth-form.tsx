'use client';
import { useI18n } from './ui/i18n';
import Link from 'next/link';
import { useState } from 'react';
import { useHydrated } from './ui/use-hydrated';
import { useRestoredFocus } from './ui/use-restored-focus';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthShell } from './ui/auth-shell';
import { api } from './ui/providers';
import { PasswordInput } from './ui/password-input';
import { asError } from '../src/lib/api-client';
import { ApiErrorNotice } from './ui/api-error-notice';
const schema = z.object({
  email: z.email('Enter a valid email address'),
  password: z
    .string()
    .min(12, 'Use at least 12 characters')
    .max(128, 'Use at most 128 characters'),
  name: z.string().max(80, 'Use at most 80 characters').optional(),
});
export function AuthForm({
  registerMode = false,
  returnTo = '/workspaces',
}: {
  registerMode?: boolean;
  returnTo?: string;
}) {
  const { t } = useI18n();

  const hydrated = useHydrated();
  const [error, setError] = useState<Error | null>(null);
  const switchModeHref = `${registerMode ? '/login' : '/register'}${returnTo === '/workspaces' ? '' : `?next=${encodeURIComponent(returnTo)}`}`;
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  useRestoredFocus(isSubmitting);
  return (
    <AuthShell>
      <h1 className="text-4xl font-semibold">
        {t(registerMode ? 'Create an account' : 'Sign in')}
      </h1>
      <form
        method="post"
        className="mt-8 space-y-5"
        onSubmit={handleSubmit(async (values) => {
          try {
            setError(null);
            await api(`/api/auth/${registerMode ? 'register' : 'login'}`, {
              method: 'POST',
              body: JSON.stringify(values),
            });
            location.replace(returnTo);
          } catch (e) {
            setError(asError(e, 'Sign in failed'));
          }
        })}
      >
        {registerMode && (
          <label className="field">
            {t('Your name')}
            <input
              disabled={!hydrated}
              autoComplete="name"
              required
              pattern=".*\S.*"
              maxLength={80}
              aria-invalid={!!errors.name}
              {...register('name')}
            />
            {errors.name && (
              <span className="text-destructive">
                {t(errors.name.message ?? 'Use at most 80 characters')}
              </span>
            )}
          </label>
        )}
        <label className="field">
          {t('Email address')}
          <input
            disabled={!hydrated}
            type="email"
            autoComplete="email"
            aria-invalid={!!errors.email}
            {...register('email')}
          />
          {registerMode && (
            <span className="text-xs font-normal text-muted">
              {t(
                'On the private site, use the email you verified with Cloudflare Access.',
              )}
            </span>
          )}
          {errors.email && (
            <span className="text-destructive">
              {t(errors.email.message ?? 'Enter a valid email address')}
            </span>
          )}
        </label>
        <div className="field">
          <label htmlFor="account-password">{t('Password')}</label>
          <PasswordInput
            disabled={!hydrated}
            id="account-password"
            autoComplete={registerMode ? 'new-password' : 'current-password'}
            aria-invalid={!!errors.password}
            aria-describedby={
              errors.password ? 'account-password-error' : undefined
            }
            {...register('password')}
          />
          {errors.password && (
            <span id="account-password-error" className="text-destructive">
              {t(errors.password.message ?? 'Use at least 12 characters')}
            </span>
          )}
        </div>
        {!registerMode && (
          <div className="text-right text-sm">
            <Link href="/reset-password" className="text-control text-primary">
              {t('Forgot password?')}
            </Link>
          </div>
        )}
        <ApiErrorNotice error={error} />
        <button
          type="submit"
          className="button w-full"
          disabled={isSubmitting || !hydrated}
        >
          {t(
            isSubmitting
              ? 'Just a moment…'
              : registerMode
                ? 'Create account'
                : 'Sign in',
          )}
        </button>
      </form>
      <p className="mt-6 text-sm text-muted">
        {t(registerMode ? 'Already have an account?' : 'New here?')}{' '}
        <Link
          className="text-control text-primary underline underline-offset-4"
          href={switchModeHref}
        >
          {t(registerMode ? 'Sign in' : 'Create an account')}
        </Link>
      </p>
      <p className="mt-8 text-xs leading-relaxed text-muted">
        {t(
          'Portfolio environment · limited capacity. Keep sensitive information out of shared demo boards.',
        )}
      </p>
    </AuthShell>
  );
}
