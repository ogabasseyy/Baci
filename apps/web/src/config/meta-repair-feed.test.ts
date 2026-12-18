import { expect, it } from 'vitest';
import { metaRepairFeed } from './meta-repair-feed';

it('uses Meta Commerce Manager catalog character limits', () => {
  expect(metaRepairFeed).toMatchObject({
    titleMax: 150,
    descriptionMin: 30,
    descriptionMax: 5000,
    customLabelMax: 100,
  });
});
