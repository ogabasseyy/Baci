// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import { useSocialMediaDraftSync } from './use-social-media-draft-sync';

const merchantA = {
  id: 'merchant-a',
  social_media: { twitter: '@old-handle', instagram: '@old-ig' },
} as CachedMerchant;

const merchantB = {
  id: 'merchant-b',
  social_media: { twitter: '@store-b', instagram: '@ig-b' },
} as CachedMerchant;

describe('useSocialMediaDraftSync', () => {
  it('replaces card state when no social field changed during save', () => {
    const { result } = renderHook(() => useSocialMediaDraftSync(merchantA));
    const captured = result.current.captureRevisions();

    act(() => {
      result.current.adoptSavedSocial(
        captured,
        { twitter: '@saved', instagram: '@old-ig' },
        '@saved'
      );
    });

    expect(result.current.edits).toBeNull();
    expect(result.current.syncState).toEqual({
      mode: 'replace',
      values: { twitter: '@saved', instagram: '@old-ig' },
      version: 1,
    });
  });

  it('syncs twitter-only and merges saved Twitter into retained edits when only Instagram was edited in flight', () => {
    const { result } = renderHook(() => useSocialMediaDraftSync(merchantA));
    const captured = result.current.captureRevisions();

    act(() => {
      result.current.handleSocialMediaChange(
        { twitter: '@old-handle', instagram: '@draft-ig' },
        'instagram'
      );
    });
    act(() => {
      result.current.adoptSavedSocial(
        captured,
        { twitter: '@saved', instagram: '@old-ig' },
        '@saved'
      );
    });

    expect(result.current.edits).toEqual({
      twitter: '@saved',
      instagram: '@draft-ig',
    });
    expect(result.current.syncState).toEqual({
      mode: 'twitter-only',
      values: { twitter: '@saved', instagram: '@old-ig' },
      version: 1,
    });
  });

  it('merges a cleared Twitter handle into retained edits when Instagram was edited in flight', () => {
    const { result } = renderHook(() => useSocialMediaDraftSync(merchantA));
    const captured = result.current.captureRevisions();

    act(() => {
      result.current.handleSocialMediaChange(
        { twitter: '@old-handle', instagram: '@draft-ig' },
        'instagram'
      );
    });
    act(() => {
      result.current.adoptSavedSocial(
        captured,
        { twitter: '', instagram: '@old-ig' },
        ''
      );
    });

    expect(result.current.edits).toEqual({
      twitter: '',
      instagram: '@draft-ig',
    });
  });

  it('skips sync and keeps newer Twitter draft when Twitter itself was edited in flight', () => {
    const { result } = renderHook(() => useSocialMediaDraftSync(merchantA));
    const captured = result.current.captureRevisions();

    act(() => {
      result.current.handleSocialMediaChange(
        { twitter: '@newer-twitter', instagram: '@old-ig' },
        'twitter'
      );
    });
    act(() => {
      result.current.adoptSavedSocial(
        captured,
        { twitter: '@stale-saved', instagram: '@old-ig' },
        '@stale-saved'
      );
    });

    expect(result.current.edits).toEqual({
      twitter: '@newer-twitter',
      instagram: '@old-ig',
    });
    expect(result.current.syncState).toBeUndefined();

    act(() => {
      result.current.resetForMerchant(merchantB);
    });

    expect(result.current.edits).toBeNull();
    expect(result.current.syncState?.mode).toBe('replace');
    expect(result.current.syncState?.values.twitter).toBe('@store-b');
  });
});
