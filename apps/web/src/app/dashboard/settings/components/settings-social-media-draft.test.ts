import { describe, expect, it } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import {
  buildNextSocialMediaSyncState,
  buildSocialMediaDraft,
} from './settings-social-media-draft';

describe('buildSocialMediaDraft', () => {
  it('returns every editable social channel while defaulting absent values to empty strings', () => {
    const merchant = {
      social_media: { twitter: '@baci', instagram: 'baci' },
    } as CachedMerchant;

    expect(buildSocialMediaDraft(merchant)).toEqual({
      twitter: '@baci',
      facebook: '',
      instagram: 'baci',
      tiktok: '',
      youtube: '',
      pinterest: '',
      linkedin: '',
      snapchat: '',
    });
  });
});

describe('buildNextSocialMediaSyncState', () => {
  it('replaces the card state when no social field changed during save', () => {
    expect(
      buildNextSocialMediaSyncState({
        previousVersion: 1,
        savedSocialMedia: { twitter: '@saved', instagram: '@ig' },
        savedTwitter: '@saved',
        socialUnchangedDuringSave: true,
        twitterUnchangedDuringSave: true,
      })
    ).toEqual({
      mode: 'replace',
      values: { twitter: '@saved', instagram: '@ig' },
      version: 2,
    });
  });

  it('syncs twitter-only when another social field changed during save but Twitter did not', () => {
    expect(
      buildNextSocialMediaSyncState({
        previousVersion: 2,
        savedSocialMedia: { twitter: '@saved', instagram: '@old-ig' },
        savedTwitter: '@saved',
        socialUnchangedDuringSave: false,
        twitterUnchangedDuringSave: true,
      })
    ).toEqual({
      mode: 'twitter-only',
      values: { twitter: '@saved', instagram: '@old-ig' },
      version: 3,
    });
  });

  it('skips synchronization when Twitter itself was edited in SocialMediaCard while save was in flight', () => {
    expect(
      buildNextSocialMediaSyncState({
        previousVersion: 2,
        savedSocialMedia: { twitter: '@older-saved', instagram: '@ig' },
        savedTwitter: '@older-saved',
        socialUnchangedDuringSave: false,
        twitterUnchangedDuringSave: false,
      })
    ).toBeNull();
  });
});
