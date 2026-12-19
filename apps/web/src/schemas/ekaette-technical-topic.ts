import { z } from 'zod';

// Closed topics emitted by the private interpreter, independent of ranking.
export const technicalTopic = z.enum([
  'nfc',
  'wireless_charging',
  'bluetooth',
  'wifi',
  'fast_charging',
  'usb_c',
  'cellular_5g',
]);
