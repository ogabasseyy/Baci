import { describe, expect, it } from 'vitest';
import { parsePhoneOptions } from './ogabassey-phone-options';

describe('phone catalog options', () => {
  it('recognizes full finish names and keeps them distinct from basic colors', () => {
    expect(parsePhoneOptions('Midnight or Natural Titanium').colors).toEqual([
      'midnight',
      'natural titanium',
    ]);
    expect(parsePhoneOptions('Space Grey').colors).toEqual(['space gray']);
    expect(parsePhoneOptions('color: cerulean').colors).toEqual(['cerulean']);
    expect(parsePhoneOptions('color: black brand new').colors).toEqual([
      'black',
    ]);
    expect(
      parsePhoneOptions('color: natural titanium with 256GB').colors
    ).toEqual(['natural titanium']);
  });

  it('separates storage from RAM and converts terabytes', () => {
    expect(parsePhoneOptions('8GB RAM, 1TB storage').storage).toEqual([1024]);
    expect(parsePhoneOptions('RAM: 16GB').storage).toEqual([]);
  });

  it('recognizes used and open box conditions', () => {
    expect(parsePhoneOptions('second-hand or open box').conditions).toEqual([
      'used',
      'open_box',
    ]);
    expect(parsePhoneOptions('iPhone 15').conditions).toEqual([]);
  });
});
