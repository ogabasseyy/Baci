import { bookingJournalTerms } from './booking-journal-terms';

it('persists plan terms without the home address', () => {
  expect(
    bookingJournalTerms({
      action: 'book',
      equityPercentage: 25,
      tenure: 3,
      homeAddress: {
        street: 'Olumo Street',
        house_number: '12',
        city: 'Ikeja',
        lga: 'Ikeja',
        state: 'Lagos',
      },
    })
  ).toEqual({ terms: { equityPercentage: 25, tenure: 3 } });
  expect(bookingJournalTerms({ action: 'refresh_kyc' })).toEqual({});
});
