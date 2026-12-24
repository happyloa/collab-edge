import type { Metadata } from 'next';
import { PasswordResetForm } from '../../components/password-reset-form';
import { pageTitle, pageUser } from '../../src/auth/page-session';

export function generateMetadata(): Promise<Metadata> {
  return pageTitle('Reset your password');
}

export default async function Page() {
  return <PasswordResetForm signedIn={!!(await pageUser())} />;
}
