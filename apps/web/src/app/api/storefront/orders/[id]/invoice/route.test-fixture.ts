export function guestTrackingResult(orderId: string, merchantId: string) {
  return {
    data: [
      {
        id: orderId,
        order_number: 'ORD-261202-00NP-N',
        merchant_id: merchantId,
        created_at: '2026-12-02T05:45:00.000Z',
        currency: 'NGN',
        subtotal: 2600,
        shipping_cost: 0,
        gift_wrapping_fee: 500,
        discount_amount: 0,
        tax_amount: 80,
        total: 3180,
        amount_paid: 0,
        wallet_ledger_used: 0,
        savings_ledger_used: 0,
        payment_status: 'unpaid',
        shipping_status: 'pending',
        payment_method: 'invoice',
        billing_company_name: 'Access Bank Plc',
        customer_name: 'Ada Okafor',
        customer_email: 'ada@example.com',
        customer_phone: '+2348091234567',
        shipping_address: {
          address: '14 Admiralty Way',
          city: 'Lagos',
          postalCode: '100001',
          countryCode: 'NG',
        },
        items: [
          {
            product_name: 'Phone',
            condition: 'open_box',
            variant_name: '256GB / Blue',
            fulfillment_data: { imei: '000000000000000' },
            quantity: 1,
            price: 2500,
            assurance_fee: 100,
            line_extension_amount: 2600,
          },
        ],
        payment_accounts: [
          {
            account_name: 'Ogabassey / Ada',
            account_number: '9988776655',
            bank_name: 'Wema Bank',
            provider: 'paystack',
            status: 'active',
          },
        ],
      },
    ],
    error: null,
  };
}
