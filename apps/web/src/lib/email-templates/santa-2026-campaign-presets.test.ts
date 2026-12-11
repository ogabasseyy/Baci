import { describe, expect, it } from 'vitest';
import {
  NEW_CUSTOMER_SANTA_STICKERS,
  POST_BLACK_FRIDAY_STICKERS,
  SANTA_WORKSHOP_STICKERS,
  UPGRADE_TRUST_STICKERS,
} from './santa-2026-campaign-presets';

describe('santa-2026-campaign-presets', () => {
  it('defines consistent sticker collections for returning, new-2026, workshop, and upgrade campaigns', () => {
    expect(POST_BLACK_FRIDAY_STICKERS).toHaveLength(4);
    expect(NEW_CUSTOMER_SANTA_STICKERS).toHaveLength(4);
    expect(SANTA_WORKSHOP_STICKERS).toHaveLength(4);
    expect(UPGRADE_TRUST_STICKERS).toHaveLength(2);
  });
});
