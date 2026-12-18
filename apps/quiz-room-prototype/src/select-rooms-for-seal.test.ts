import { expect, it } from 'vitest';
import { selectRoomsForSeal } from './select-rooms-for-seal';

it('gives archiving and retry rooms a slot before filling remaining capacity', () => {
  const rows = [
    { id: 'retry-first', status: 'retry' },
    { id: 'retry-next', status: 'retry' },
    { id: 'pending', status: 'pending' },
    { id: 'archiving', status: 'archiving' },
  ];
  expect(selectRoomsForSeal(rows, 2).map((row) => row.id)).toEqual([
    'archiving',
    'retry-first',
  ]);
  expect(selectRoomsForSeal(rows.slice(0, 3), 2).map((row) => row.id)).toEqual([
    'pending',
    'retry-first',
  ]);
  expect(selectRoomsForSeal(rows.slice(0, 2), 1).map((row) => row.id)).toEqual([
    'retry-first',
  ]);
});

it('keeps the input order with no retry backlog and honors the sweep limit', () => {
  const rows = [
    { id: 'pending', status: 'pending' },
    { id: 'archiving', status: 'archiving' },
  ];

  expect(selectRoomsForSeal(rows)).toEqual(rows);
  expect(selectRoomsForSeal(rows, 0)).toEqual([]);
  expect(selectRoomsForSeal(rows, 1)).toEqual([rows[0]]);
});
