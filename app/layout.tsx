import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { translate } from '../src/i18n/messages';
import './globals.css';
import { Providers } from '../components/ui/providers';
import { SkipLink } from '../components/ui/skip-link';
import { parseTheme, themeCookie } from '../components/ui/theme-cookie';
import { pageLocale } from '../src/auth/page-session';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await pageLocale();
  const title = translate(
    locale,
    'CollabEdge — realtime kanban on Cloudflare Workers',
  );
  const description = translate(
    locale,
    'A realtime kanban board that keeps your draft when edits collide. Runs on Cloudflare Workers.',
  );
  return {
    title: { default: title, template: '%s · CollabEdge' },
    description,
    openGraph: { type: 'website', siteName: 'CollabEdge', title, description },
    icons: {
      icon: [{ url: '/favicon.svg', type: 'image/svg+xml', sizes: 'any' }],
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const locale = await pageLocale();
  const theme = parseTheme((await cookies()).get(themeCookie)?.value);
  return (
    <html lang={locale} data-theme={theme}>
      <body>
        <Providers locale={locale}>
          <SkipLink />
          {children}
        </Providers>
      </body>
    </html>
  );
}
