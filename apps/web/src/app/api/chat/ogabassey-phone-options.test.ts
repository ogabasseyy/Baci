import { describe, expect, it } from 'vitest';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { parseRequestedPhoneOptions } from './parse-requested-phone-options';

it.each([
  ['Show me an iPhone 15 not more than ₦500k, color: red', ['red']],
  ['Show me color: red iPhone 15', ['red']],
  ['Show me color: deep purple iPhone 14 Pro Max', ['deep purple']],
  ['iPhone 15 color: red or color: blue', ['red', 'blue']],
  ['Show me iPhone 15, but not color: red or color: blue', []],
  ['Show me an iPhone 15, but I prefer red', ['red']],
  ['Show me an iPhone 15, preferably red', ['red']],
  ['Show me an iPhone 15, and I’d prefer blue', ['blue']],
  ['Show me an iPhone 15, ideally blue', ['blue']],
  ['Show me an iPhone 15, but I would like red', ['red']],
  ['Show me an iPhone 15, and I want blue', ['blue']],
  ['On the iPhone 15, I prefer red flags to be obvious', []],
])('scopes explicit finishes to the supplied values in %s', (text, colors) => {
  expect(parseRequestedPhoneOptions(text).colors).toEqual(colors);
});

it.each([
  'and above',
  'and higher',
])('does not treat 128 GB %s as exactly 128 GB', (qualifier) => {
  expect(
    parsePhoneOptions(`Show me an iPhone 15 with 128GB ${qualifier}`).storage
  ).toEqual([]);
});

it.each([
  'I would like new iPhone 15',
  "I'd like new iPhone 15",
])('keeps the new condition when like is a verb in %s', (question) =>
  expect(parsePhoneOptions(question).conditions).toEqual(['new']));

it.each([
  'like-new',
  'like new',
])('treats standalone %s as used condition', (condition) => {
  expect(
    parsePhoneOptions(`Show me a ${condition} iPhone 15`).conditions
  ).toEqual(['used']);
});

it.each([
  'iPhone 6s 2GB 16GB',
  'iPhone 6 1GB 16GB',
])('uses the storage value in %s', (text) => {
  expect(parsePhoneOptions(text).storage).toEqual([16]);
});

it.each([
  'black, blue',
  'black and blue',
  'black, or blue',
  'black, blue, and white',
])('preserves all explicit finishes in a list of %s', (colors) => {
  expect(parsePhoneOptions(`iPhone 15 colors: ${colors}`).colors).toEqual(
    colors.includes('white') ? ['black', 'blue', 'white'] : ['black', 'blue']
  );
});

it('does not interpret conditions after an explicit finish as additional colors', () => {
  expect(
    parsePhoneOptions('iPhone 15 colors: black, blue and used')
  ).toMatchObject({
    colors: ['black', 'blue'],
    conditions: ['used'],
  });
});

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

  it.each([
    ['iPhone 15 with one terabyte of storage', [1024]],
    ['iPhone 15 with one hundred and twenty-eight gigabytes', [128]],
    ['Can a 128 gigabytes phone take a one terabyte microSD card?', [128]],
    ['Galaxy S24 with eight gigabytes of RAM and 256GB storage', [256]],
  ])('parses capacity in natural units in %s', (text, storage) => {
    expect(parsePhoneOptions(text).storage).toEqual(storage);
  });

  it('distinguishes small memory capacities from storage', () => {
    expect(parsePhoneOptions('12GB memory and 256GB storage').storage).toEqual([
      256,
    ]);
    expect(parsePhoneOptions('128GB memory').storage).toEqual([128]);
  });

  it.each([
    ['Does iPhone 15 Pro support microSD cards up to 1TB?', []],
    ['Can the 256GB Galaxy take a 1TB microSD card?', [256]],
    ['Can a 128GB handset handle 2GB video files?', [128]],
    ['Can it record video files of up to 2GB?', []],
  ])('keeps external media capacities out of handset storage in %s', (text, storage) => {
    expect(parsePhoneOptions(text).storage).toEqual(storage);
  });

  it.each([
    ['Are there any red flags with the iPhone 15?', []],
    ['Does iPhone 16 support a blue-light filter on its display?', []],
    ['How is the white balance on iPhone 16?', []],
    ['Does the blue iPhone 16 have a blue light filter?', ['blue']],
    ['Do you have iPhone 16 in blue?', ['blue']],
    ['iPhone 11 Pro Max in Midnight Green', ['midnight green']],
    ['Does iPhone 14 Pro Max come in Deep Purple?', ['deep purple']],
    ['Is iPhone 12 Pro available in Pacific Blue?', ['pacific blue']],
    ['Do you have it in Forest Green?', ['forest green']],
    ['iPhone 17 Pro Max in Cosmic Orange', ['cosmic orange']],
    ['iPhone 15 color: black or white please', ['black', 'white']],
    [
      'color: natural titanium or space grey, used',
      ['natural titanium', 'space gray'],
    ],
    [
      'colours: cerulean or white or rose gold',
      ['cerulean', 'white', 'rose gold'],
    ],
  ])('interprets the finish in %s', (text, colors) => {
    expect(parsePhoneOptions(text).colors).toEqual(colors);
  });

  it.each([
    ['8GB+256GB', [256]],
    ['12 GB + 1 TB', [1024]],
    ['4GB+32GB', [32]],
    ['Redmi A5 4GB / 128GB', [128]],
    ['Infinix Hot 60i 4Gb 128Gb', [128]],
    ['128GB / 256GB', [128, 256]],
    ['iPhone 15 in 128/256GB', [128, 256]],
    ['128 / 256 / 512 GB', [128, 256, 512]],
    ['4/128GB', [128]],
    ['storage: 32/128GB', [32, 128]],
    ['1/2 TB', [1024, 2048]],
    ['storage: 32GB / 128GB', [32, 128]],
    ['128GB + 256GB', [128, 256]],
    ['8GB or 32GB', [8, 32]],
  ])('interprets compact memory configurations in %s', (text, storage) => {
    expect(parsePhoneOptions(text).storage).toEqual(storage);
  });

  it('distinguishes past usage from the condition the shopper wants', () => {
    expect(
      parsePhoneOptions("I've used Android before; show me an iPhone 15")
        .conditions
    ).toEqual([]);
    expect(
      parsePhoneOptions("I've used Android before; show me a used iPhone 15")
        .conditions
    ).toEqual(['used']);
    expect(parsePhoneOptions('Do you have used iPhone 15?').conditions).toEqual(
      ['used']
    );
  });

  it('separates monochrome photos from a requested device finish', () => {
    expect(
      parsePhoneOptions(
        "Show me an iPhone 15 that's good for black and white photography"
      ).colors
    ).toEqual([]);
    expect(
      parsePhoneOptions(
        'A blue iPhone 15 that takes good black-and-white photos'
      ).colors
    ).toEqual(['blue']);
  });

  it.each([
    ["Color doesn't matter", ['colors']],
    ["I don't care about storage", ['storage']],
    ['Condition does not matter', ['conditions']],
  ])('clears an explicitly relaxed choice in %s', (text, cleared) => {
    expect(parsePhoneOptions(text).cleared).toEqual(cleared);
  });

  it('recognizes used and open box conditions', () => {
    expect(parsePhoneOptions('second-hand or open box').conditions).toEqual([
      'used',
      'open_box',
    ]);
    expect(parsePhoneOptions('iPhone 15').conditions).toEqual([]);
  });

  it.each([
    ['What processor is used in the iPhone 16?', []],
    ['Can an iPhone 16 be used as a webcam?', []],
    ['Do you have an iPhone 16 used as well as new?', ['new', 'used']],
    ['Can the iPhone 16 be used as well for gaming?', []],
    ['What are the new features of iPhone 16?', []],
    ['What new iPhone 15 features were introduced?', []],
    ['What new Apple iPhone 15 camera features were introduced?', []],
    ['How good is the new Galaxy S24 display?', []],
    ['Do you have a new Galaxy S24 with a brighter display?', ['new']],
    ['What is new in iPhone 16?', []],
    ['Is the iPhone 16 new in blue?', ['new']],
    ['Do you sell a new iPhone 16?', ['new']],
    ['How much is a used iPhone 16?', ['used']],
    ['Do you have an iPhone 11 used in good condition?', ['used']],
    ['Show me a used iPhone 15 in like-new condition', ['used']],
    ['iPhone 15 used in like-new condition', ['used']],
    ['Do you have a new or used like-new iPhone 15?', ['new', 'used']],
    ['Which processor is used in new condition iPhone 11?', ['new']],
    [
      'How much is a used iPhone 16 and what processor is used in it?',
      ['used'],
    ],
  ])('interprets the condition in %s', (text, conditions) => {
    expect(parsePhoneOptions(text).conditions).toEqual(conditions);
  });
});
