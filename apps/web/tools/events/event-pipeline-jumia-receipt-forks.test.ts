import { expect, it } from 'vitest';
import { findJumiaUnreviewedReceiptForks } from './event-pipeline-jumia-receipt-forks';

const receipt = ['route', 'quota', 'signer', 'env'];
const legacy = ['route', 'metadata', 'loader', 'signer', 'env'];

function find(edges: Readonly<Record<string, readonly string[]>>) {
  return findJumiaUnreviewedReceiptForks(
    'route',
    'env',
    [receipt],
    [legacy],
    (node) => edges[node] ?? []
  );
}

it('does not flag an exact legacy path, a dead branch, or a cycle returning to the current prefix', () => {
  expect(
    find({
      route: ['quota', 'metadata', 'dead'],
      quota: ['signer', 'cycle'],
      cycle: ['quota', 'route'],
      metadata: ['loader'],
      loader: ['signer'],
      signer: ['env'],
    })
  ).toEqual([]);
});

it('retains both distinct unauthorized forks when they merge before the terminal', () => {
  expect(
    find({
      route: ['quota', 'metadata'],
      quota: ['signer'],
      metadata: ['loader', 'relay-a', 'relay-b'],
      loader: ['signer'],
      'relay-a': ['common'],
      'relay-b': ['common'],
      common: ['signer'],
      signer: ['env'],
    })
  ).toEqual([
    ['route', 'metadata', 'relay-a', 'common', 'signer', 'env'],
    ['route', 'metadata', 'relay-b', 'common', 'signer', 'env'],
  ]);
});

it('keeps the edge when the selected witness trails intersect in a cycle', () => {
  const edges: Readonly<Record<string, readonly string[]>> = {
    route: ['quota', 'first', 'alternate'],
    quota: ['signer'],
    first: ['before', 'signer'],
    alternate: ['before'],
    before: ['after', 'signer'],
    after: ['first'],
    signer: ['env'],
  };
  // BFS chooses route -> first -> before, and the reverse trail from after
  // runs back through first. A simple witness exists via alternate instead.
  const witness = find(edges).find((path) =>
    path.some((node, index) => node === 'before' && path[index + 1] === 'after')
  );
  expect(witness).toBeDefined();
  expect(witness?.[0]).toBe('route');
  expect(witness?.at(-1)).toBe('env');
  expect(
    witness?.every(
      (node, i, path) => i === 0 || edges[path[i - 1] ?? '']?.includes(node)
    )
  ).toBe(true);
});

it('bounds a chain of converging diamonds by dependency edges, not combinations of routes', () => {
  const edges: Record<string, readonly string[]> = {
    route: ['quota', 'extra-0'],
    quota: ['signer'],
    signer: ['env'],
  };
  for (let i = 0; i < 20; i++) {
    edges[`extra-${i}`] = [`left-${i}`, `right-${i}`];
    edges[`left-${i}`] = edges[`right-${i}`] = [
      i === 19 ? 'signer' : `extra-${i + 1}`,
    ];
  }
  const witnesses = find(edges);
  expect(witnesses.length).toBeGreaterThan(1);
  expect(witnesses.length).toBeLessThanOrEqual(81);
  expect(witnesses.some((path) => path.includes('left-19'))).toBe(true);
  expect(witnesses.some((path) => path.includes('right-19'))).toBe(true);
});
