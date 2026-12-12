import { useRef, useState } from 'react';
import type { CachedMerchant } from '@/lib/cached-data';
import {
  buildNextSocialMediaSyncState,
  buildSocialMediaDraft,
} from './settings-social-media-draft';
import type { SocialMediaSyncState } from './social-media-card';

export function useSocialMediaDraftSync(initialMerchant: CachedMerchant) {
  const draftRevisionRef = useRef(0);
  const twitterRevisionRef = useRef(0);
  const lastTwitterValueRef = useRef(
    buildSocialMediaDraft(initialMerchant).twitter
  );
  const [edits, setEdits] = useState<Record<string, string> | null>(null);
  const [syncState, setSyncState] = useState<SocialMediaSyncState | undefined>(
    undefined
  );

  const handleSocialMediaChange = (
    socialMedia: Record<string, string>,
    changedField?: string
  ) => {
    draftRevisionRef.current += 1;
    const nextTwitter = socialMedia.twitter ?? '';
    if (
      changedField === 'twitter' ||
      (changedField === undefined &&
        nextTwitter !== lastTwitterValueRef.current)
    ) {
      twitterRevisionRef.current += 1;
    }
    lastTwitterValueRef.current = nextTwitter;
    setEdits(socialMedia);
  };

  const resetForMerchant = (merchant: CachedMerchant) => {
    const draft = buildSocialMediaDraft(merchant);
    setEdits(null);
    setSyncState((prev) => ({
      mode: 'replace',
      values: draft,
      version: (prev?.version ?? 0) + 1,
    }));
    draftRevisionRef.current = 0;
    twitterRevisionRef.current = 0;
    lastTwitterValueRef.current = draft.twitter;
  };

  const captureRevisions = () => ({
    draftRevision: draftRevisionRef.current,
    twitterRevision: twitterRevisionRef.current,
  });

  const adoptSavedSocial = (
    captured: { draftRevision: number; twitterRevision: number },
    savedSocialMedia?: Record<string, string>,
    savedTwitter?: string
  ) => {
    const socialUnchangedDuringSave =
      captured.draftRevision === draftRevisionRef.current;
    const twitterUnchangedDuringSave =
      captured.twitterRevision === twitterRevisionRef.current;
    const nextSavedTwitter = savedTwitter ?? savedSocialMedia?.twitter;
    if (socialUnchangedDuringSave) {
      setEdits(null);
    } else if (twitterUnchangedDuringSave && nextSavedTwitter !== undefined) {
      setEdits((prev) =>
        prev ? { ...prev, twitter: nextSavedTwitter } : prev
      );
    }
    if (socialUnchangedDuringSave || twitterUnchangedDuringSave) {
      lastTwitterValueRef.current =
        nextSavedTwitter ?? lastTwitterValueRef.current;
    }
    setSyncState(
      (prev) =>
        buildNextSocialMediaSyncState({
          previousVersion: prev?.version ?? 0,
          savedSocialMedia,
          savedTwitter,
          socialUnchangedDuringSave,
          twitterUnchangedDuringSave,
        }) ?? prev
    );
  };

  return {
    edits,
    syncState,
    handleSocialMediaChange,
    resetForMerchant,
    captureRevisions,
    adoptSavedSocial,
  };
}
