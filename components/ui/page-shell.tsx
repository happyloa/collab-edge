'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { BrandMark } from './brand-mark';
import { LanguageSelect } from './i18n';
import { ThemeToggle } from './theme';

/** Header with language and theme controls above a single narrow column. */
export function PageShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen px-5 pb-12 sm:px-8">
      <header className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 border-b border-border py-5">
        <Link href="/" className="brand">
          <BrandMark />
        </Link>
        <div className="flex items-center gap-3">
          <LanguageSelect />
          <ThemeToggle />
        </div>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="motion-reveal mx-auto w-full max-w-sm py-12 sm:py-20"
      >
        {children}
      </main>
    </div>
  );
}
