'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  activateDraftOwner,
  listDrafts,
  removeDraft,
  DRAFT_DATABASE,
  draftErrorMessage,
  type DraftLease,
  type CardDraft,
} from '../../src/drafts/store';

export function useBoardDrafts(ownerId: string, boardId: string) {
  const [lease, setLease] = useState<DraftLease | null>(null);
  const [drafts, setDrafts] = useState<CardDraft[]>([]);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    if (!lease) return;
    try {
      setDrafts(await listDrafts(lease, boardId));
      setError('');
    } catch (error) {
      setDrafts([]);
      setError(draftErrorMessage(error));
    }
  }, [lease, boardId]);
  // Signing out ends the lease of every open tab, even when the same person
  // signs in again. This succeeds only while the device belongs to the account
  // this board was opened with, so nobody else's drafts can be reached.
  const renew = useCallback(async () => {
    try {
      const next = await activateDraftOwner(ownerId, false);
      setLease((current) => (current?.epoch === next.epoch ? current : next));
    } catch (error) {
      setError(draftErrorMessage(error));
    }
  }, [ownerId]);
  useEffect(() => {
    void renew();
  }, [renew]);
  useEffect(() => {
    void refresh();
    const listener = () => {
      void refresh();
    };
    window.addEventListener('collabedge-drafts', listener);
    const channel =
      typeof BroadcastChannel === 'undefined'
        ? null
        : new BroadcastChannel(DRAFT_DATABASE);
    channel?.addEventListener('message', listener);
    return () => {
      window.removeEventListener('collabedge-drafts', listener);
      channel?.close();
    };
  }, [refresh]);
  const discard = async (draftId: string) => {
    try {
      if (!lease) throw new Error('Storage unavailable');
      await removeDraft(lease, draftId);
      await refresh();
    } catch (error) {
      setError(draftErrorMessage(error));
    }
  };
  return { lease, drafts, error, refresh, renew, discard };
}
