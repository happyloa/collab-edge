import type { Metadata } from 'next';
import { Dashboard } from '../../components/workspace/dashboard';
import { pageTitle, requirePageUser } from '../../src/auth/page-session';

export function generateMetadata(): Promise<Metadata> {
  return pageTitle('Your workspaces');
}

export default async function Page() {
  await requirePageUser('/workspaces');
  return <Dashboard />;
}
