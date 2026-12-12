import { expect, it } from 'vitest';
import { parseProvisionedRoomIds } from './parse-provisioned-room-ids';

const eventId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const first = `${eventId}:room-0000`;
const second = `${eventId}:room-0001`;
const config = {
  admissionSettlementVersion: 'v2_edge_manifest',
  eventId,
  expectedRoomIds: [first, second],
} as const;

it('preserves matching manifest order and tolerates duplicate legacy references', () => {
  expect(parseProvisionedRoomIds([first, second], config)).toEqual([
    first,
    second,
  ]);
  expect(parseProvisionedRoomIds([first, first], { eventId })).toEqual([first]);
});

it('rejects empty, cross-event, and invalid archive key room IDs', () => {
  expect(() => parseProvisionedRoomIds([''], config)).toThrow(/roomIds/);
  expect(() => parseProvisionedRoomIds(['other:room-0000'], config)).toThrow(
    /scoped/
  );
  expect(() =>
    parseProvisionedRoomIds([`${eventId}:room?0000`], config)
  ).toThrow(/archive key/);
});

it('requires the distinct provisioned rooms to match the pinned coordinator order', () => {
  expect(() => parseProvisionedRoomIds([first, first], config)).toThrow(
    /exactly match/
  );
  expect(() =>
    parseProvisionedRoomIds([second, first], {
      ...config,
      expectedRoomIds: [second, first],
    })
  ).toThrow(/coordinator room order/);
});
