import { describe, expect, it } from 'vitest';
import { getOrderGiglReceiverPin } from './get-order-gigl-receiver-pin';

describe('getOrderGiglReceiverPin', () => {
  it('returns valid finite latitude and longitude pairs', () => {
    expect(
      getOrderGiglReceiverPin({
        latitude: 6.6018,
        longitude: 3.3515,
      })
    ).toEqual({ latitude: 6.6018, longitude: 3.3515 });
  });

  it('rejects incomplete, non-finite, or out-of-range coordinates', () => {
    expect(getOrderGiglReceiverPin({ latitude: 6.6018 })).toBeUndefined();
    expect(
      getOrderGiglReceiverPin({ latitude: Number.NaN, longitude: 3.3515 })
    ).toBeUndefined();
    expect(
      getOrderGiglReceiverPin({ latitude: 91, longitude: 3.3515 })
    ).toBeUndefined();
    expect(
      getOrderGiglReceiverPin({ latitude: 6.6, longitude: -181 })
    ).toBeUndefined();
  });
});
