import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthForm } from '../../components/auth-form';
import { pageTitle, pageUser, safeReturnTo } from '../../src/auth/page-session';

export function generateMetadata(): Promise<Metadata> {
  return pageTitle('Create an account');
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  if (await pageUser()) redirect(safeReturnTo(next));
  return <AuthForm registerMode returnTo={safeReturnTo(next)} />;
}
