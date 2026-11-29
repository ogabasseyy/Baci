import { describe, expect, it } from 'vitest';
import {
  parseSantaTeamRequests,
  stripSantaTeamRequests,
} from './chat-santa-team-request';

describe('ASK_TEAM lines', () => {
  it('reads the product and hides the line, whatever the price says', () => {
    const text =
      'Let me ask the elves! ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:70,000 NGN';
    expect(parseSantaTeamRequests(text)).toEqual(['Demo Phone X']);
    expect(stripSantaTeamRequests(text)).toBe('Let me ask the elves!');
    expect(
      stripSantaTeamRequests('Hi ACTION:ASK_TEAM|PRODUCT:X|PRICE:free')
    ).toBe('Hi');
  });

  it('finds nothing in plain words', () => {
    expect(parseSantaTeamRequests('Merry Christmas!')).toEqual([]);
  });
});
