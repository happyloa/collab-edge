import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { BoardLoader } from '../../../components/board/board';
import { pageTitle, requirePageUser } from '../../../src/auth/page-session';
import { env } from 'cloudflare:workers';

type Props = { params: Promise<{ boardId: string }> };

const isBoardId = (value: string) => z.uuid().safeParse(value).success;

// A board names the tab itself once it has loaded.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return isBoardId((await params).boardId) ? {} : pageTitle('Page not found');
}

export default async function Page({ params }: Props) {
  const { boardId } = await params;
  await requirePageUser(`/boards/${boardId}`);
  if (!isBoardId(boardId)) notFound();
  return (
    <BoardLoader
      id={boardId}
      attachmentsEnabled={env.ATTACHMENTS_ENABLED === 'true'}
    />
  );
}
