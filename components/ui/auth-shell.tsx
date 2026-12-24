'use client';

import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { useI18n } from './i18n';
import { PageShell } from './page-shell';

export function AuthShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <PageShell>
      {children}
      <p className="mt-10 border-t border-border pt-5 text-xs leading-relaxed text-muted">
        {t(
          'The private app requires authorized Cloudflare Access. The public playground needs no sign-in.',
        )}{' '}
        <a
          href="https://happyloa.github.io/collab-edge/"
          className="inline-flex items-center gap-1 text-primary underline underline-offset-4"
        >
          {t('Explore the public playground')}{' '}
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </p>
    </PageShell>
  );
}
