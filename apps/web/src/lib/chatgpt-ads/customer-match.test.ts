import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { chatgptCustomerMatch } from './customer-match';

const hash = (value: string) => [
  createHash('sha256').update(value).digest('hex'),
];
it('normalizes consented identifiers without exposing raw contact details', () => {
  expect(
    chatgptCustomerMatch({
      measurement_consent: true,
      email: ' User@Example.org ',
      phone: '0803 123 4567',
      country: 'Nigeria',
      first_name: 'JosÉ-Marie',
      last_name: "O'Connor",
      external_id: ' Mixed-Case ',
    })
  ).toEqual({
    emails_sha256: hash('user@example.org'),
    phone_numbers_sha256: hash('2348031234567'),
    countries: ['NG'],
    first_names_sha256: hash('josémarie'),
    last_names_sha256: hash('oconnor'),
    external_ids_sha256: hash('Mixed-Case'),
  });
});
it('supports other markets and international calling codes without guessing a local country', () => {
  expect(
    chatgptCustomerMatch({
      measurement_consent: true,
      country: 'gb',
      phone: '020 7946 0958',
    })
  ).toEqual({ countries: ['GB'], phone_numbers_sha256: hash('442079460958') });
  expect(
    chatgptCustomerMatch({
      measurement_consent: true,
      phone: '+1 (415) 555-2671',
    })
  ).toEqual({ phone_numbers_sha256: hash('14155552671') });
  expect(
    chatgptCustomerMatch({
      measurement_consent: true,
      phone: '08031234567',
      country: 'ZZ',
      email: 'invalid',
      first_name: '---',
    })
  ).toEqual({});
  expect(
    chatgptCustomerMatch({ phone: '+14155552671', email: 'test@example.org' })
  ).toEqual({});
});
it('omits contact fields under limited use or contradictory consent', () => {
  const user = {
    measurement_consent: true,
    obref: 'browser',
    email: 'person@example.org',
    external_id: 'customer',
  };
  expect(chatgptCustomerMatch({ ...user, analytics_consent: false })).toEqual(
    {}
  );
  expect(chatgptCustomerMatch(user, true)).toEqual({ obref: 'browser' });
});

it('normalizes local and international phones in the delivery worker runtime', () => {
  const output = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--conditions',
      'react-server',
      '--input-type=module',
      '--eval',
      `
      import { chatgptCustomerMatch } from './src/lib/chatgpt-ads/customer-match.ts';
      const phones = ['0803 123 4567', '+12025550148'];
      console.log(JSON.stringify(phones.map(phone => chatgptCustomerMatch({
        measurement_consent: true, phone, country: 'NG',
      }))));
    `,
    ],
    { cwd: new URL('../../../', import.meta.url), encoding: 'utf8' }
  );
  expect(JSON.parse(output)).toEqual(
    ['2348031234567', '12025550148'].map((phone) => ({
      countries: ['NG'],
      phone_numbers_sha256: hash(phone),
    }))
  );
});
