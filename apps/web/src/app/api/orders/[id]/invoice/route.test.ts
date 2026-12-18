import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoiceTestSupport } from './route.test-support';

const {
  cookies,
  NextRequest,
  generatePeppolInvoiceXml,
  PEPPOL_BIS_BILLING_COMPLIANCE_NOTE,
  generateReceiptBlob,
  resolveReceiptLogoDataUri,
  createClient,
  GET,
  ORDER_ID,
  orderResult,
  createSupabaseMock,
  createOrderResultWithFulfillment,
  getGeneratedInvoiceItems,
  getGeneratedReceiptItems,
} = invoiceTestSupport;

describe('GET /api/orders/[id]/invoice', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(cookies).mockResolvedValue({ get: vi.fn() } as never);
    vi.mocked(generatePeppolInvoiceXml).mockReturnValue('<Invoice />');
    vi.mocked(generateReceiptBlob).mockResolvedValue(new Blob(['invoice']));
    vi.mocked(resolveReceiptLogoDataUri).mockResolvedValue(
      'data:image/png;base64,AA=='
    );
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock() as unknown as ReturnType<typeof createClient>
    );
  });

  it.each([
    'online_store',
    'mobile_app',
  ])('renders original and pinned amendment invoices for %s', async (source) => {
    const version = 'a95fed79-47c8-4cae-bfd0-b61c9900d1cd';
    const rpc = vi.fn(async (_name: string, args: { p_version: string }) => {
      const original = args.p_version === 'original';
      return {
        error: null,
        data: {
          amendment: {
            state: 'awaiting_payment',
            holdFulfillment: true,
            balanceDueMinor: 5000000,
            refundOwedMinor: 0,
            documentId: version,
            documentNumber: 1,
          },
          documentNumber: original ? null : 1,
          inputs: {
            sellerTax: { registrationStatus: 'registered', rate: 0 },
            revisedTaxPinned: !original,
            taxSubtotals: [
              {
                vat_category_code: 'Z',
                vat_rate: 0,
                taxable_amount: original ? 300000 : 350000,
                tax_amount: 0,
                exemption_reason: 'Fixture zero-rated category',
              },
            ],
            order: {
              total: original ? 300000 : 350000,
              subtotal: original ? 300000 : 350000,
              amount_paid: 300000,
            },
            items: [
              {
                id: 'snapshot',
                name: original ? 'Original phone' : 'Revised phone',
                variant_name: original ? '128 GB' : '256 GB',
                price: original ? 300000 : 350000,
                quantity: 1,
                vat_category_code: 'Z',
                vat_rate: 0,
                vat_amount: 0,
              },
            ],
          },
        },
      };
    });
    const supabase = createSupabaseMock({
      taxSubtotals: {
        data: null,
        error: { message: 'RLS denied live tax rows' },
      },
      order: {
        data: {
          ...(orderResult.data as object),
          source,
          merchants: {
            ...(orderResult.data as { merchants: object }).merchants,
            vat_registration_status: 'not_registered',
          },
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockReturnValue({
      ...supabase,
      rpc,
    } as unknown as ReturnType<typeof createClient>);
    const context = { params: Promise.resolve({ id: ORDER_ID }) };
    const original = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      context
    );
    expect(original.status).toBe(200);
    expect(generateReceiptBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({
        total: 300000,
        items: expect.arrayContaining([
          expect.objectContaining({ product_name: 'Original phone (128 GB)' }),
        ]),
      }),
      expect.anything(),
      expect.objectContaining({
        taxSubtotals: [
          expect.objectContaining({
            vat_category_code: 'Z',
            taxable_amount: 300000,
          }),
        ],
      })
    );
    const revised = await GET(
      new NextRequest(
        `http://localhost/api/orders/${ORDER_ID}/invoice?revision=${version}`
      ),
      context
    );
    expect(revised.status).toBe(200);
    expect(revised.headers.get('Content-Disposition')).toContain('ORD-1001-R1');
    expect(generateReceiptBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({
        total: 350000,
        balance: 50000,
        items: expect.arrayContaining([
          expect.objectContaining({
            product_name: expect.stringMatching(/Revised phone.*256 GB/),
          }),
        ]),
        fulfillment_details: null,
      }),
      expect.anything(),
      expect.objectContaining({
        taxSubtotals: [
          expect.objectContaining({
            vat_category_code: 'Z',
            taxable_amount: 350000,
            tax_amount: 0,
            exemption_reason: 'Fixture zero-rated category',
          }),
        ],
      })
    );
    expect(rpc).toHaveBeenLastCalledWith('read_paid_order_amendment_document', {
      p_order_id: ORDER_ID,
      p_version: version,
    });
  });

  it('does not issue an amended invoice from an incomplete money snapshot', async () => {
    const rpc = vi.fn().mockResolvedValue({
      error: null,
      data: {
        amendment: {
          state: 'settled',
          holdFulfillment: false,
          balanceDueMinor: 0,
          refundOwedMinor: 0,
          documentId: null,
          documentNumber: null,
        },
        documentNumber: null,
        inputs: {
          order: { total: null, subtotal: 300000, amount_paid: 300000 },
          items: [],
        },
      },
    });
    vi.mocked(createClient).mockReturnValue({
      ...createSupabaseMock(),
      rpc,
    } as unknown as ReturnType<typeof createClient>);

    const response = await GET(
      new NextRequest(
        `http://localhost/api/orders/${ORDER_ID}/invoice?revision=original`
      ),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(503);
    expect(generateReceiptBlob).not.toHaveBeenCalled();
  });

  it('serves the pinned merchant amendment PDF even when gift wrapping prevents Peppol XML', async () => {
    const originalPayment = {
      amount: 151,
      created_at: '2026-12-01T12:00:00Z',
      description: 'Original financing',
      gateway: 'credit_direct',
      status: 'completed',
      transaction_type: 'payment',
    };
    const topUp = {
      amount: 21.5,
      created_at: '2026-12-05T12:00:00Z',
      description: 'Order change payment',
      payment_method: 'bank_transfer',
      status: 'completed',
      transaction_type: 'payment',
    };
    const rpc = vi.fn(async (_name: string, args: { p_version: string }) => {
      const isOriginal = args.p_version === 'original';
      return {
        error: null,
        data: {
          amendment: {
            state: 'settled',
            holdFulfillment: false,
            balanceDueMinor: 0,
            refundOwedMinor: 0,
            documentId: null,
            documentNumber: 1,
          },
          documentNumber: isOriginal ? null : 1,
          inputs: {
            merchantRecordedPricing: true,
            revisedTaxPinned: !isOriginal,
            payments: isOriginal ? [originalPayment] : [originalPayment, topUp],
            order: isOriginal
              ? {
                  total: 151,
                  subtotal: 130,
                  shipping_fee: 20,
                  gift_wrapping_fee: 5,
                  discount_amount: 10,
                  amount_paid: 151,
                  tax_amount: 6,
                  tax_exclusive_amount: 130,
                  tax_inclusive_amount: 136,
                  tax_basis: 'exclusive',
                }
              : {
                  total: 172.5,
                  subtotal: 150,
                  shipping_fee: 20,
                  gift_wrapping_fee: 5,
                  discount_amount: 10,
                  amount_paid: 172.5,
                  tax_amount: 7.5,
                  tax_exclusive_amount: 150,
                  tax_inclusive_amount: 157.5,
                  tax_basis: 'exclusive',
                },
            items: isOriginal
              ? [
                  {
                    id: 'rounding',
                    name: 'Rounded line',
                    quantity: 1,
                    price: 50,
                    vat_category_code: 'S',
                    vat_rate: 7.5,
                    vat_amount: 0,
                  },
                  {
                    id: 'taxed-original',
                    name: 'Original taxed line',
                    quantity: 1,
                    price: 80,
                    vat_category_code: 'S',
                    vat_rate: 7.5,
                    vat_amount: 6,
                  },
                ]
              : [
                  {
                    id: 'rounding',
                    name: 'Rounded line',
                    quantity: 1,
                    price: 50,
                    vat_category_code: 'S',
                    vat_rate: 7.5,
                    vat_amount: 0,
                  },
                  {
                    id: 'taxed',
                    name: 'Taxed line',
                    quantity: 1,
                    price: 100,
                    vat_category_code: 'S',
                    vat_rate: 7.5,
                    vat_amount: 7.5,
                  },
                ],
            taxSubtotals: [
              {
                vat_category_code: 'S',
                vat_rate: 7.5,
                taxable_amount: isOriginal ? 130 : 150,
                tax_amount: isOriginal ? 6 : 7.5,
                exemption_reason: null,
              },
            ],
          },
        },
      };
    });
    vi.mocked(createClient).mockReturnValue({
      ...createSupabaseMock(),
      rpc,
    } as unknown as ReturnType<typeof createClient>);
    const peppol = await vi.importActual<
      typeof import('@/lib/peppol-ubl-invoice')
    >('@/lib/peppol-ubl-invoice');
    vi.mocked(generatePeppolInvoiceXml).mockImplementationOnce(
      peppol.generatePeppolInvoiceXml
    );
    const response = await GET(
      new NextRequest(
        `http://localhost/api/orders/${ORDER_ID}/invoice?revision=current`
      ),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    expect(response.status).toBe(200);
    expect(generatePeppolInvoiceXml).toHaveBeenLastCalledWith(
      expect.objectContaining({
        merchantRecordedPricing: true,
        tax_exclusive_amount: 165,
        tax_inclusive_amount: 172.5,
        total: 172.5,
      })
    );
    expect(generateReceiptBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({
        gift_wrapping_fee: 5,
        total: 172.5,
        transactions: [
          expect.objectContaining({
            amount: 151,
            description: 'Original financing',
          }),
          expect.objectContaining({
            amount: 21.5,
            metadata: { payment_method: 'bank_transfer' },
          }),
        ],
        items: [
          expect.objectContaining({ vat_amount: 0 }),
          expect.objectContaining({ vat_amount: 7.5 }),
        ],
      }),
      expect.anything(),
      expect.objectContaining({ complianceNote: undefined })
    );
    const original = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    expect(original.status).toBe(200);
    expect(generateReceiptBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({
        order_number: 'ORD-1001',
        total: 151,
        amount_paid: 151,
        transactions: [expect.objectContaining({ amount: 151 })],
      }),
      expect.anything(),
      expect.objectContaining({
        invoiceNotes: 'Archived copy of the original order',
      })
    );
  });

  it('infers inclusive tax_basis on legacy merchant-recorded mixed-VAT invoices when tax_basis is null', async () => {
    const rpc = vi.fn().mockResolvedValue({
      error: null,
      data: {
        amendment: null,
        documentNumber: null,
        inputs: {
          merchantRecordedPricing: true,
          revisedTaxPinned: true,
          payments: [
            {
              amount: 215,
              created_at: '2026-12-01T12:00:00Z',
              description: 'Original payment',
              gateway: 'cash',
              status: 'completed',
              transaction_type: 'payment',
            },
          ],
          order: {
            total: 215,
            subtotal: 215,
            shipping_fee: 0,
            gift_wrapping_fee: 0,
            discount_amount: 0,
            amount_paid: 215,
            tax_amount: 7.5,
            tax_exclusive_amount: 207.5,
            tax_inclusive_amount: 215,
            tax_basis: null,
          },
          items: [
            {
              id: 'std',
              name: 'Taxable item',
              quantity: 1,
              price: 107.5,
              line_extension_amount: 107.5,
              vat_category_code: 'S',
              vat_rate: 7.5,
              vat_amount: 7.5,
            },
            {
              id: 'zero',
              name: 'Zero-rated item',
              quantity: 1,
              price: 107.5,
              line_extension_amount: 107.5,
              vat_category_code: 'Z',
              vat_rate: 0,
              vat_amount: 0,
            },
          ],
          taxSubtotals: [
            {
              vat_category_code: 'S',
              vat_rate: 7.5,
              taxable_amount: 100,
              tax_amount: 7.5,
              exemption_reason: null,
            },
            {
              vat_category_code: 'Z',
              vat_rate: 0,
              taxable_amount: 107.5,
              tax_amount: 0,
              exemption_reason: null,
            },
          ],
        },
      },
    });
    vi.mocked(createClient).mockReturnValue({
      ...createSupabaseMock(),
      rpc,
    } as unknown as ReturnType<typeof createClient>);

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(generateReceiptBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({
        total: 215,
        tax_amount: 7.5,
        tax_basis: 'inclusive',
      }),
      expect.anything(),
      expect.anything()
    );
  });

  it.each([
    {
      exemptionReason: 'Statutory educational exemption',
      expectedComplianceNote: PEPPOL_BIS_BILLING_COMPLIANCE_NOTE,
    },
    {
      exemptionReason: null,
      expectedComplianceNote: undefined,
    },
  ])('handles pinned exempt tax breakdown exemption_reason=$exemptionReason in the invoice route', async ({
    exemptionReason,
    expectedComplianceNote,
  }) => {
    const rpc = vi.fn().mockResolvedValue({
      error: null,
      data: {
        amendment: null,
        documentNumber: null,
        inputs: {
          merchantRecordedPricing: true,
          revisedTaxPinned: true,
          payments: [
            {
              amount: 10000,
              created_at: '2026-12-01T12:00:00Z',
              description: 'Original payment',
              gateway: 'cash',
              status: 'completed',
              transaction_type: 'payment',
            },
          ],
          order: {
            total: 10000,
            subtotal: 10000,
            shipping_fee: 0,
            discount_amount: 0,
            amount_paid: 10000,
            tax_amount: 0,
            tax_exclusive_amount: 10000,
            tax_inclusive_amount: 10000,
            tax_basis: 'exclusive',
          },
          items: [
            {
              id: 'exempt-replacement',
              name: 'Exempt replacement item',
              quantity: 1,
              price: 10000,
              line_extension_amount: 10000,
              vat_category_code: 'E',
              vat_rate: 0,
              vat_amount: 0,
            },
          ],
          taxSubtotals: [
            {
              vat_category_code: 'E',
              vat_rate: 0,
              taxable_amount: 10000,
              tax_amount: 0,
              exemption_reason: exemptionReason,
            },
          ],
        },
      },
    });
    const orderData = orderResult.data as Record<string, unknown>;
    vi.mocked(createClient).mockReturnValue({
      ...createSupabaseMock({
        order: {
          data: {
            ...orderData,
            merchants: {
              ...(orderData.merchants as Record<string, unknown>),
              tax_identification_number: 'TIN-123456',
            },
          },
          error: null,
        },
      }),
      rpc,
    } as unknown as ReturnType<typeof createClient>);
    const peppol = await vi.importActual<
      typeof import('@/lib/peppol-ubl-invoice')
    >('@/lib/peppol-ubl-invoice');
    vi.mocked(generatePeppolInvoiceXml).mockImplementationOnce(
      peppol.generatePeppolInvoiceXml
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(generateReceiptBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({
        total: 10000,
      }),
      expect.anything(),
      expect.objectContaining({
        complianceNote: expectedComplianceNote,
        taxSubtotals: [
          expect.objectContaining({
            vat_category_code: 'E',
            exemption_reason: exemptionReason ?? undefined,
          }),
        ],
      })
    );
  });

  it.each([
    { projectionError: 'unavailable', summary: null, expectedStatus: 200 },
    {
      projectionError: 'unavailable',
      summary: { state: 'settled' },
      expectedStatus: 503,
    },
    { projectionError: 'invalid', summary: null, expectedStatus: 200 },
    {
      projectionError: 'invalid',
      summary: { state: 'settled' },
      expectedStatus: 503,
    },
  ])('falls back after a document projection returns $projectionError only after confirming the original is unamended ($expectedStatus)', async ({
    projectionError,
    summary,
    expectedStatus,
  }) => {
    const supabase = createSupabaseMock();
    const rpc = vi
      .fn()
      .mockResolvedValueOnce(
        projectionError === 'unavailable'
          ? { error: { code: 'PGRST202' }, data: null }
          : {
              error: null,
              data: { inputs: { order: { total: null }, items: [] } },
            }
      )
      .mockResolvedValueOnce({ error: null, data: { summary } });
    vi.mocked(createClient).mockReturnValue({
      ...supabase,
      rpc,
    } as unknown as ReturnType<typeof createClient>);

    const response = await GET(
      new NextRequest(
        `http://localhost/api/orders/${ORDER_ID}/invoice?revision=original`
      ),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(expectedStatus);
    expect(rpc).toHaveBeenLastCalledWith('read_paid_order_amendment', {
      p_order_id: ORDER_ID,
    });
    expect(generateReceiptBlob).toHaveBeenCalledTimes(
      expectedStatus === 200 ? 1 : 0
    );
  });

  it('attaches order-level IMEI details only to the device item', async () => {
    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toContain(
      'filename="invoice-ORD-1001.pdf"'
    );
    expect(response.headers.get('Content-Disposition')).toContain(
      "filename*=UTF-8''invoice-ORD-1001.pdf"
    );

    const invoiceItems = getGeneratedInvoiceItems();

    expect(invoiceItems[0]?.description).toBeUndefined();
    expect(invoiceItems[1]?.description).toContain('IMEI: IMEI-123');
    expect(invoiceItems[1]?.description).toContain('S/N: SN-456');
    expect(generateReceiptBlob).toHaveBeenCalledWith(
      expect.objectContaining({
        order_number: 'ORD-1001',
        items: expect.arrayContaining([
          expect.objectContaining({
            product_name: 'iPhone 15 Pro',
            description: expect.stringContaining('IMEI: IMEI-123'),
            line_extension_amount: 490000,
            sellers_item_id: 'SELLER-IPHONE-15',
            unit_code: 'EA',
            vat_amount: 0,
            vat_category_code: 'S',
            vat_rate: 7.5,
          }),
        ]),
        virtual_account: expect.objectContaining({
          account_number: '1234567890',
          bank_name: 'Wema Bank',
        }),
      }),
      expect.objectContaining({
        business_name: 'Test Merchant',
        registered_address: expect.objectContaining({
          street: '99 Registered Road',
        }),
      }),
      expect.objectContaining({
        buyerReference: 'BUYER-REF-001',
        complianceNote: PEPPOL_BIS_BILLING_COMPLIANCE_NOTE,
        documentDate: new Date('2026-04-01T00:00:00.000Z'),
        documentKind: 'invoice',
        dueDate: new Date('2026-04-15T00:00:00.000Z'),
        firsCsid: 'CSID-2026-001',
        firsIrn: 'IRN-2026-001',
        invoiceTypeCode: '380',
        invoiceNotes: 'Merchant invoice note',
        logoDataUri: 'data:image/png;base64,AA==',
        paymentTerms: 'Net 14',
        taxSubtotals: expect.any(Array),
      })
    );
  });

  it('falls back to the transaction day when the issue date is null', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: {
          data: {
            ...(orderResult.data as Record<string, unknown>),
            invoice_issue_date: null,
            transaction_date: '2026-03-05T10:00:00.000Z',
          },
          error: null,
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    const invoiceData = vi.mocked(generatePeppolInvoiceXml).mock
      .calls[0]?.[0] as {
      issue_date: Date;
    };
    // created_at is 2026-03-22 (recording day); the Peppol invoice must
    // carry the Mar 5 transaction day instead.
    expect(invoiceData.issue_date).toEqual(
      new Date('2026-03-05T10:00:00.000Z')
    );
  });

  it('attaches order-level fulfillment items to their matching invoice lines', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: createOrderResultWithFulfillment({
          items: [
            {
              imei: '111111111111111',
              orderItemId: 'item-1',
              productName: 'Leather Case',
            },
            {
              orderItemId: 'item-2',
              productName: 'iPhone 15 Pro',
              serialNumber: 'IPHONE-SERIAL-2',
            },
          ],
        }),
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);

    const invoiceItems = getGeneratedInvoiceItems();

    expect(invoiceItems[0]?.description).toContain('IMEI: 111111111111111');
    expect(invoiceItems[0]?.description).not.toContain('IPHONE-SERIAL-2');
    expect(invoiceItems[1]?.description).toContain('S/N: IPHONE-SERIAL-2');
    expect(invoiceItems[1]?.description).not.toContain('111111111111111');
    expect(getGeneratedReceiptItems()).toMatchObject([
      { id: 'item-1', line_id: 1, product_id: 'product-case' },
      { id: 'item-2', line_id: 2, product_id: 'product-phone' },
    ]);
  });

  it('includes the assurance premium in BT-109/BT-112 when stored tax totals are product-only', async () => {
    const orderData = orderResult.data as Record<string, unknown>;
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: {
          data: {
            ...orderData,
            subtotal: 103000,
            shipping_fee: 0,
            discount_amount: 0,
            tax_amount: 0,
            total: 103000,
            // Storefront RPC stores these from SUM(line_extension) = product
            // only (100,000), excluding the rolled-in 3,000 assurance premium.
            tax_exclusive_amount: 100000,
            tax_inclusive_amount: 100000,
            merchants: {
              ...(orderData.merchants as Record<string, unknown>),
              vat_registration_status: 'not_registered',
              vat_rate: 0,
            },
          },
          error: null,
        },
        items: {
          data: [
            {
              id: 'item-1',
              line_id: 1,
              name: 'iPhone 16',
              item_description: null,
              quantity: 1,
              price: 100000,
              unit_code: 'EA',
              line_extension_amount: 100000,
              vat_category_code: 'O',
              vat_rate: 0,
              vat_amount: 0,
              sellers_item_id: null,
              product_id: 'product-phone',
              assurance_fee: 3000,
            },
          ],
          error: null,
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    const invoiceData = vi.mocked(generatePeppolInvoiceXml).mock
      .calls[0]?.[0] as {
      tax_exclusive_amount: number;
      tax_inclusive_amount: number;
      items: Array<{ name: string }>;
    };
    expect(
      invoiceData.items.some((item) => item.name === 'Ogabassey Assurance')
    ).toBe(true);
    expect(invoiceData.tax_exclusive_amount).toBe(103000);
    expect(invoiceData.tax_inclusive_amount).toBe(103000);
  });

  it('preserves zero-rated line tax categories when subtotals are missing', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        items: {
          data: [
            {
              id: 'item-zero-rated',
              line_id: 1,
              name: 'Zero-rated accessory',
              item_description: null,
              quantity: 1,
              price: 10000,
              unit_code: 'EA',
              line_extension_amount: 10000,
              vat_category_code: 'Z',
              vat_rate: 0,
              vat_amount: 0,
              sellers_item_id: null,
              product_id: 'product-zero-rated',
            },
          ],
          error: null,
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(vi.mocked(generatePeppolInvoiceXml).mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        tax_subtotals: [
          {
            vat_category_code: 'Z',
            vat_rate: 0,
            taxable_amount: 10000,
            tax_amount: 0,
            exemption_reason: undefined,
          },
        ],
      })
    );
  });

  it('uses a stored zero-tax subtotal as line VAT metadata when item rows are sparse', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        items: {
          data: [
            {
              id: 'item-exempt',
              line_id: 1,
              name: 'Exempt accessory',
              item_description: null,
              quantity: 1,
              price: 10000,
              unit_code: 'EA',
              line_extension_amount: 10000,
              vat_category_code: null,
              vat_rate: null,
              vat_amount: null,
              sellers_item_id: null,
              product_id: 'product-exempt',
            },
          ],
          error: null,
        },
        taxSubtotals: {
          data: [
            {
              vat_category_code: 'E',
              vat_rate: 0,
              taxable_amount: 10000,
              tax_amount: 0,
              exemption_reason: 'VAT exempt',
            },
          ],
          error: null,
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(vi.mocked(generatePeppolInvoiceXml).mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            vat_category_code: 'E',
            vat_rate: 0,
            vat_amount: 0,
          }),
        ],
        tax_subtotals: [
          {
            vat_category_code: 'E',
            vat_rate: 0,
            taxable_amount: 10000,
            tax_amount: 0,
            exemption_reason: 'VAT exempt',
          },
        ],
      })
    );
  });

  it('allocates positive order tax when stored line VAT is missing or zero', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: {
          data: {
            ...(orderResult.data as Record<string, unknown>),
            subtotal: 10000,
            tax_amount: 750,
            total: 10750,
          },
          error: null,
        },
        items: {
          data: [
            {
              id: 'item-taxable',
              line_id: 1,
              name: 'Taxable accessory',
              item_description: null,
              quantity: 1,
              price: 10000,
              unit_code: 'EA',
              line_extension_amount: 10000,
              vat_category_code: 'S',
              vat_rate: 7.5,
              vat_amount: 0,
              sellers_item_id: null,
              product_id: 'product-taxable',
            },
          ],
          error: null,
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(vi.mocked(generatePeppolInvoiceXml).mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            vat_category_code: 'S',
            vat_rate: 7.5,
            vat_amount: 750,
          }),
        ],
        tax_subtotals: [
          {
            vat_category_code: 'S',
            vat_rate: 7.5,
            taxable_amount: 10000,
            tax_amount: 750,
            exemption_reason: undefined,
          },
        ],
      })
    );
  });

  it('allocates fallback order tax only across positive-rate taxable lines', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: {
          data: {
            ...(orderResult.data as Record<string, unknown>),
            subtotal: 20000,
            tax_amount: 750,
            total: 20750,
          },
          error: null,
        },
        items: {
          data: [
            {
              id: 'item-taxable',
              line_id: 1,
              name: 'Taxable accessory',
              item_description: null,
              quantity: 1,
              price: 10000,
              unit_code: 'EA',
              line_extension_amount: 10000,
              vat_category_code: 'S',
              vat_rate: 7.5,
              vat_amount: 0,
              sellers_item_id: null,
              product_id: 'product-taxable',
            },
            {
              id: 'item-zero-rated',
              line_id: 2,
              name: 'Zero-rated accessory',
              item_description: null,
              quantity: 1,
              price: 10000,
              unit_code: 'EA',
              line_extension_amount: 10000,
              vat_category_code: 'Z',
              vat_rate: 0,
              vat_amount: 0,
              sellers_item_id: null,
              product_id: 'product-zero-rated',
            },
          ],
          error: null,
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(vi.mocked(generatePeppolInvoiceXml).mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            vat_category_code: 'S',
            vat_rate: 7.5,
            vat_amount: 750,
          }),
          expect.objectContaining({
            vat_category_code: 'Z',
            vat_rate: 0,
            vat_amount: 0,
          }),
        ],
      })
    );
  });

  it('preserves stored zero line extension amounts instead of falling back to price', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: {
          data: {
            ...(orderResult.data as Record<string, unknown>),
            subtotal: 0,
            tax_amount: 750,
            total: 750,
          },
          error: null,
        },
        items: {
          data: [
            {
              id: 'item-zero-total',
              line_id: 1,
              name: 'Zero line total accessory',
              item_description: null,
              quantity: 1,
              price: 10000,
              unit_code: 'EA',
              line_extension_amount: 0,
              vat_category_code: 'S',
              vat_rate: 7.5,
              vat_amount: 0,
              sellers_item_id: null,
              product_id: 'product-zero-total',
            },
          ],
          error: null,
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(vi.mocked(generatePeppolInvoiceXml).mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            line_extension_amount: 0,
            vat_amount: 0,
          }),
        ],
      })
    );
  });

  it('falls back to merchant bank details when no order payment account exists', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: {
          ...orderResult,
          data: {
            ...(orderResult.data as Record<string, unknown>),
            merchants: {
              ...((orderResult.data as Record<string, unknown>)
                .merchants as Record<string, unknown>),
              bank_account_name: 'Merchant Settlement',
              bank_account_number: '9988776655',
              bank_name: 'Fallback Bank',
            },
          },
        },
        paymentAccounts: { data: [], error: null },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(generateReceiptBlob).toHaveBeenCalledWith(
      expect.objectContaining({
        virtual_account: null,
      }),
      expect.objectContaining({
        bank_account_name: 'Merchant Settlement',
        bank_account_number: '9988776655',
        bank_name: 'Fallback Bank',
      }),
      expect.any(Object)
    );
  });

  it('keeps null-expiry Paystack DVAs valid regardless of creation time', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        paymentAccounts: {
          data: [
            {
              account_number: '2222333344',
              bank_name: 'Paystack-Titan',
              account_name: 'Old Valid DVA',
              created_at: '2026-01-01T00:00:00.000Z',
              expires_at: null,
              provider: 'paystack',
            },
          ],
          error: null,
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(generateReceiptBlob).toHaveBeenCalledWith(
      expect.objectContaining({
        virtual_account: expect.objectContaining({
          account_name: 'Old Valid DVA',
          account_number: '2222333344',
          bank_name: 'Paystack-Titan',
        }),
      }),
      expect.any(Object),
      expect.any(Object)
    );
  });

  it('passes stored credit-note type codes into the branded renderer', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: {
          ...orderResult,
          data: {
            ...(orderResult.data as Record<string, unknown>),
            invoice_type_code: '381',
          },
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(vi.mocked(generateReceiptBlob).mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({
        invoiceTypeCode: '381',
      })
    );
  });

  it('skips Peppol artifacts for unpaid invoice proforma documents', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: {
          ...orderResult,
          data: {
            ...(orderResult.data as Record<string, unknown>),
            payment_method: 'invoice',
            payment_status: 'unpaid',
            invoice_type_code: '380',
          },
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);
    expect(generatePeppolInvoiceXml).not.toHaveBeenCalled();
    expect(vi.mocked(generateReceiptBlob).mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({
        complianceNote: undefined,
        documentKind: 'proforma_invoice',
        invoiceTypeCode: '325',
      })
    );
    expect(response.headers.get('Content-Disposition')).toContain(
      'filename="proforma-ORD-1001.pdf"'
    );
    expect(response.headers.get('Content-Disposition')).toContain(
      "filename*=UTF-8''proforma-ORD-1001.pdf"
    );
  });

  it('returns 500 when the order payment account lookup fails', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        paymentAccounts: {
          data: null,
          error: { message: 'database unavailable' },
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      error: 'Failed to load invoice payment account',
      code: 'PAYMENT_ACCOUNT_LOOKUP_FAILED',
    });
    expect(generateReceiptBlob).not.toHaveBeenCalled();
  });

  it('attaches order-level IMEI details to the first item when no device item exists', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        items: {
          data: [
            {
              id: 'item-1',
              line_id: 1,
              name: 'Leather Case',
              item_description: null,
              quantity: 1,
              price: 10000,
              unit_code: 'EA',
              line_extension_amount: 10000,
              vat_category_code: 'S',
              vat_rate: 7.5,
              vat_amount: 0,
              sellers_item_id: null,
              product_id: 'product-case',
            },
            {
              id: 'item-2',
              line_id: 2,
              name: 'Screen Protector',
              item_description: null,
              quantity: 1,
              price: 5000,
              unit_code: 'EA',
              line_extension_amount: 5000,
              vat_category_code: 'S',
              vat_rate: 7.5,
              vat_amount: 0,
              sellers_item_id: null,
              product_id: 'product-protector',
            },
          ],
          error: null,
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);

    const invoiceItems = getGeneratedInvoiceItems();

    expect(invoiceItems[0]?.description).toContain('IMEI: IMEI-123');
    expect(invoiceItems[0]?.description).toContain('S/N: SN-456');
    expect(invoiceItems[1]?.description).toBeUndefined();
  });

  it('attaches camelCase serialNumber fulfillment details to the device item', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: createOrderResultWithFulfillment({
          imei: 'IMEI-789',
          serialNumber: 'SN-CAMEL',
        }),
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);

    const invoiceItems = getGeneratedInvoiceItems();

    expect(invoiceItems[0]?.description).toBeUndefined();
    expect(invoiceItems[1]?.description).toContain('IMEI: IMEI-789');
    expect(invoiceItems[1]?.description).toContain('S/N: SN-CAMEL');
  });

  it('attaches IMEI-only fulfillment details without adding a serial label', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: createOrderResultWithFulfillment({
          imei: 'IMEI-ONLY',
          serial_number: null,
        }),
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);

    const invoiceItems = getGeneratedInvoiceItems();

    expect(invoiceItems[1]?.description).toContain('IMEI: IMEI-ONLY');
    expect(invoiceItems[1]?.description).not.toContain('S/N:');
  });

  it('attaches serial-only fulfillment details without adding an IMEI label', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: createOrderResultWithFulfillment({
          imei: null,
          serial_number: 'SN-ONLY',
        }),
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(200);

    const invoiceItems = getGeneratedInvoiceItems();

    expect(invoiceItems[1]?.description).toContain('S/N: SN-ONLY');
    expect(invoiceItems[1]?.description).not.toContain('IMEI:');
  });

  it('returns 401 when the merchant user is not authenticated', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({ user: null }) as unknown as ReturnType<
        typeof createClient
      >
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(401);
    expect(generateReceiptBlob).not.toHaveBeenCalled();
  });

  it('authenticates before validating malformed order ids', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({ user: null }) as unknown as ReturnType<
        typeof createClient
      >
    );

    const response = await GET(
      new NextRequest('http://localhost/api/orders/not-a-uuid/invoice'),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );

    expect(response.status).toBe(401);
    expect(generateReceiptBlob).not.toHaveBeenCalled();
  });

  it('returns 400 when the order id is invalid', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/orders/not-a-uuid/invoice'),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid order ID',
      code: 'INVALID_ID',
    });
    expect(generateReceiptBlob).not.toHaveBeenCalled();
  });

  it('returns 404 when the order lookup does not find a merchant-owned order', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        order: {
          data: null,
          error: { message: 'Order not found' },
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(404);
    expect(generateReceiptBlob).not.toHaveBeenCalled();
  });

  it.each([
    false,
    true,
  ])('requires merchant order-view permission for a non-owner (%s)', async (canViewOrders) => {
    const supabase = createSupabaseMock({
      canViewOrders,
      user: { id: 'another-user' },
    });
    vi.mocked(createClient).mockReturnValue(
      supabase as unknown as ReturnType<typeof createClient>
    );
    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    expect(supabase.rpc).toHaveBeenCalledWith('check_staff_permission', {
      p_user_id: 'another-user',
      p_merchant_id: 'merchant-1',
      p_resource: 'orders',
      p_action: 'view',
    });
    expect(response.status).toBe(canViewOrders ? 200 : 404);
    if (!canViewOrders) {
      await expect(response.json()).resolves.toEqual({
        error: 'Order not found',
      });
      expect(generateReceiptBlob).not.toHaveBeenCalled();
    }
  });

  it('returns 500 when order items cannot be loaded', async () => {
    vi.mocked(createClient).mockReturnValue(
      createSupabaseMock({
        items: {
          data: null,
          error: { message: 'Database error' },
        },
      }) as unknown as ReturnType<typeof createClient>
    );

    const response = await GET(
      new NextRequest(`http://localhost/api/orders/${ORDER_ID}/invoice`),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    expect(response.status).toBe(500);
    expect(generateReceiptBlob).not.toHaveBeenCalled();
  });
});
