import { checkoutControllerSubmitParams } from './checkout-controller-submit-params';

describe('checkoutControllerSubmitParams', () => {
  it('combines wallet-transfer and deferred invoice/pay-for-me fields', () => {
    const isHeld = jest.fn(() => false);
    const fallbackReason = jest.fn(() => 'unconfirmed' as const);

    expect(
      checkoutControllerSubmitParams({
        billingCompanyName: 'Acme Ltd',
        invoiceDueDays: 7,
        isWalletFundedBankTransferHeld: isHeld,
        payForMeDetails: {
          name: 'Tunde',
          email: 'tunde@example.com',
          note: 'Thanks',
        },
        walletFundedBankTransferOptionEnabled: true,
        walletTransferFallbackReason: fallbackReason,
      })
    ).toEqual({
      billingCompanyName: 'Acme Ltd',
      invoiceDueDays: 7,
      isWalletFundedBankTransferHeld: isHeld,
      payForMeDetails: {
        name: 'Tunde',
        email: 'tunde@example.com',
        note: 'Thanks',
      },
      walletFundedBankTransferOptionEnabled: true,
      walletTransferFallbackReason: fallbackReason,
    });
  });
});
