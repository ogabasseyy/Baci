import { expect, it } from 'vitest';
import { parsePetrockPlayStationVoucher } from './playstation-voucher';

it.each([
  'FAKE0CODE123\n SN',
  'FAKE0CODE123\r\nSN',
])('extracts the code from the confirmed receipt shape', (replay) => {
  expect(parsePetrockPlayStationVoucher(replay)).toBe('FAKE0CODE123');
});

it.each([
  'FAKE0CODE123',
  'FAKE0CODE123\n US',
  'FAKE0CODE123\n SN\n EXTRA',
  'FAKECODE123\n SN',
  'FAKE0CODE123 SN',
])('rejects text outside the verified receipt shape', (replay) => {
  expect(parsePetrockPlayStationVoucher(replay)).toBeUndefined();
});
