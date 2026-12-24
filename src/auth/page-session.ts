import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  localeCookie,
  parseLocale,
  translate,
  type MessageKey,
} from '../i18n/messages';
import { currentUserForToken } from './session';

export function safeReturnTo(value: unknown): string {
  if (value === '/workspaces') return value;
  if (
    typeof value === 'string' &&
    /^\/boards\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  )
    return value;
  return '/workspaces';
}

export async function pageLocale() {
  return parseLocale((await cookies()).get(localeCookie)?.value);
}

/** Page metadata; the root layout's template appends the product name. */
export async function pageTitle(title: MessageKey) {
  return { title: translate(await pageLocale(), title) };
}

export async function pageUser() {
  return currentUserForToken((await cookies()).get('ce_session')?.value);
}

export async function requirePageUser(returnTo: string) {
  const user = await pageUser();
  if (!user)
    redirect(`/login?next=${encodeURIComponent(safeReturnTo(returnTo))}`);
  return user;
}
