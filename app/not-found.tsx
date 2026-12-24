import type { Metadata } from 'next';
import { NotFoundMessage } from '../components/ui/not-found-message';
import { pageTitle } from '../src/auth/page-session';

export function generateMetadata(): Promise<Metadata> {
  return pageTitle('Page not found');
}

export default function NotFound() {
  return <NotFoundMessage />;
}
