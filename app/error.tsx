'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { startTransition } from 'react';
import { useI18n } from '../components/ui/i18n';
import { PageShell } from '../components/ui/page-shell';

export default function ErrorPage({ reset }: { reset: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <PageShell>
      <div role="alert">
        <h1 className="text-4xl font-semibold">{t('Something went wrong')}</h1>
        <p className="mt-3 text-muted">
          {t('This page could not be displayed. Try again in a moment.')}
        </p>
      </div>
      <div className="mt-8 flex flex-wrap gap-3">
        <button
          type="button"
          className="button"
          onClick={() =>
            // reset() alone re-renders the same failed server result.
            startTransition(() => {
              router.refresh();
              reset();
            })
          }
        >
          {t('Try again')}
        </button>
        <Link href="/workspaces" className="button secondary">
          {t('Go to workspaces')}
        </Link>
      </div>
    </PageShell>
  );
}
