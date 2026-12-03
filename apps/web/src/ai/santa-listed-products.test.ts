import { describe, expect, it } from 'vitest';
import {
  listedProductNamedIn,
  withoutListedModelNumbers,
} from './santa-listed-products';

const names = ['Demo Phone', 'Demo Phone X', 'Nokia 3310 Classic', 'Tablet Y'];

describe('listedProductNamedIn', () => {
  it('finds the longest listed name written in the message', () => {
    expect(listedProductNamedIn('70k for demo phone x please', names)).toBe(
      'Demo Phone X'
    );
  });

  it('names nothing when two different products are written', () => {
    expect(
      listedProductNamedIn('Demo Phone X or Tablet Y?', names)
    ).toBeUndefined();
  });

  it('does not match inside another word', () => {
    expect(listedProductNamedIn('a Demo Phones fan', names)).toBeUndefined();
  });
});

describe('withoutListedModelNumbers', () => {
  it('removes only the number that follows its listed model word', () => {
    expect(withoutListedModelNumbers('A Nokia 3310, please', names)).toBe(
      'A Nokia, please'
    );
    expect(withoutListedModelNumbers('Yours for 3310', names)).toBe(
      'Yours for 3310'
    );
    expect(withoutListedModelNumbers('Nokia 3310,000', names)).toBe(
      'Nokia 3310,000'
    );
  });
});

describe('bugfix: two products where one name contains the other', () => {
  const nested = ['MacBook', 'MacBook Air'];

  it('names neither when both are written', () => {
    expect(
      listedProductNamedIn('70k for MacBook and 80k for MacBook Air', nested)
    ).toBeUndefined();
  });

  it('still names the longer one written on its own', () => {
    expect(listedProductNamedIn('80k for the macbook air', nested)).toBe(
      'MacBook Air'
    );
  });
});
