import { oxygenLinkedCustomerPrefill } from './customer-prefill';

const owner = {
  userId: 'user',
  customerId: 'customer',
  merchantId: 'merchant',
};
const customer = {
  id: 'customer',
  user_id: 'user',
  merchant_id: 'merchant',
  first_name: 'Saved',
  last_name: 'Customer',
  email: 'saved@example.invalid',
  date_of_birth: '1990-01-02',
};

it('uses linked profile names when order persistence omitted separate names, preserving checkout edits', () => {
  expect(
    oxygenLinkedCustomerPrefill(customer, owner, {
      email: 'checkout@example.invalid',
    })
  ).toEqual({
    first_name: 'Saved',
    last_name: 'Customer',
    email: 'checkout@example.invalid',
    date_of_birth: '1990-01-02',
  });
});

it.each([
  { user_id: 'other' },
  { merchant_id: 'other' },
  { id: 'other' },
])('never copies a mismatched profile %j', (mismatch) => {
  expect(
    oxygenLinkedCustomerPrefill({ ...customer, ...mismatch }, owner, {})
  ).toEqual({});
});

it('suggests the owned checkout name before a new profile refreshes', () => {
  const fresh = { ...customer, first_name: '', last_name: '' };
  expect(
    oxygenLinkedCustomerPrefill(fresh, owner, {}, 'Test Buyer')
  ).toMatchObject({
    first_name: 'Test',
    last_name: 'Buyer',
  });
  expect(
    oxygenLinkedCustomerPrefill(fresh, owner, {}, 'Test Middle Buyer')
  ).not.toHaveProperty('first_name');
  expect(
    oxygenLinkedCustomerPrefill(customer, owner, {}, 'Test Buyer').first_name
  ).toBe('Saved');
});
