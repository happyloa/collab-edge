'use client';

import Link from 'next/link';
import { useI18n } from './i18n';
import { PageShell } from './page-shell';

export function NotFoundMessage() {
  const { t } = useI18n();
  return (
    <PageShell>
      <h1 className="text-4xl font-semibold">{t('Page not found')}</h1>
      <p className="mt-3 text-muted">
        {t('The address may be mistyped, or the page may have moved.')}
      </p>
      <Link href="/workspaces" className="button mt-8">
        {t('Go to workspaces')}
      </Link>
    </PageShell>
  );
}
