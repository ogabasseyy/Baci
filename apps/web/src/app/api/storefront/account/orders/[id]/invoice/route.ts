import { isNonNegativeMoney } from '@baci/shared/receipt';
import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-auth';
import { buildPdfContentDisposition } from '@/lib/download-filename';
import { mergeReceiptItemsWithInvoiceMetadata } from '@/lib/invoice-receipt-item-metadata';
import { logger } from '@/lib/logger';
import { generatePeppolInvoiceXml } from '@/lib/peppol-ubl-invoice';
import { checkRateLimit } from '@/lib/rate-limiter';
import { receiptPdfUnavailableResponse } from '@/lib/receipt-html-to-pdf';
import {
  generateReceiptBlob,
  resolveReceiptLogoDataUri,
} from '@/lib/receipt-pdf-generator';
import {
  getStorefrontAccountDocumentData,
  StorefrontAccountDocumentError,
} from '@/lib/storefront-account-document-data';
import { loadPublicProformaPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import { paidOrderDocumentVersionSchema } from '@/schemas/order-amendment-document';
import {
  storefrontAccountDocumentParamsSchema,
  storefrontAccountDocumentQuerySchema,
} from '@/schemas/storefront-account-document';

const RATE_LIMIT_WINDOW_MINUTES = 1;
const RETRY_AFTER_SECONDS = String(RATE_LIMIT_WINDOW_MINUTES * 60);

function toErrorResponse(error: unknown) {
  if (error instanceof StorefrontAccountDocumentError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  console.error('Unexpected storefront invoice download error:', error);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateApiRequest(request);

  if (!auth.user || !auth.supabase) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsedParams = storefrontAccountDocumentParamsSchema.safeParse(
    await params
  );
  const search = new URL(request.url).searchParams;
  const merchantSlug = search.get('merchantSlug');
  const revision = search.get('revision');
  const version = paidOrderDocumentVersionSchema.safeParse(
    revision ?? 'original'
  );
  const parsedQuery = storefrontAccountDocumentQuerySchema.safeParse({
    merchantSlug,
  });

  if (!parsedParams.success || !parsedQuery.success || !version.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const isAllowed = await checkRateLimit(
    auth.supabase,
    auth.user.id,
    'storefront_account_invoice_download',
    10,
    RATE_LIMIT_WINDOW_MINUTES
  );

  if (!isAllowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please try again later.' },
      { status: 429, headers: { 'Retry-After': RETRY_AFTER_SECONDS } }
    );
  }

  try {
    const data = await getStorefrontAccountDocumentData({
      supabase: auth.supabase,
      userId: auth.user.id,
      merchantSlug: parsedQuery.data.merchantSlug,
      orderId: parsedParams.data.id,
      ...(revision ? { version: version.data } : {}),
    });
    // Manual orders live or die by the availability gate like the archive:
    // a sender-refused manual row (failed content validity, cancelled)
    // must not serve a direct-URL download. Non-manual invoice downloads
    // keep their legacy ungated behavior.
    if (data.order.is_manual_order && !data.order.manual_document_available) {
      return NextResponse.json(
        {
          error: 'Invoice is not available for this order',
          code: 'INVOICE_NOT_AVAILABLE',
        },
        { status: 409 }
      );
    }
    // The availability gate skips tax for paid orders (the archive links
    // the receipt, which prints no breakdown), but this route renders
    // the breakdown on demand: validate what it prints, like the sender.
    if (data.order.is_manual_order) {
      const taxValid = (data.invoiceData.tax_subtotals ?? []).every((row) =>
        [row.vat_rate, row.taxable_amount, row.tax_amount].every(
          isNonNegativeMoney
        )
      );
      if (!taxValid) {
        return NextResponse.json(
          {
            error: 'Invoice is not available for this order',
            code: 'INVOICE_NOT_AVAILABLE',
          },
          { status: 409 }
        );
      }
    }

    try {
      generatePeppolInvoiceXml(data.invoiceData);
    } catch (error) {
      logger.warn({
        message: 'Generated branded invoice PDF without Peppol UBL validation',
        orderId: parsedParams.data.id,
        error,
      });
    }

    let logoDataUri: string | null = null;
    try {
      logoDataUri = await resolveReceiptLogoDataUri(data.receiptMerchant);
    } catch (logoError) {
      logger.warn({
        message:
          'Failed to resolve storefront invoice logo; using fallback PDF branding',
        orderId: parsedParams.data.id,
        error: logoError,
      });
    }

    const receiptOrder = {
      ...data.receiptOrder,
      order_number: data.invoiceData.invoice_number,
      items: mergeReceiptItemsWithInvoiceMetadata(
        data.receiptOrder.items,
        data.invoiceData.items
      ),
    };
    const blob = await generateReceiptBlob(receiptOrder, data.receiptMerchant, {
      proformaPolicyLinks:
        data.invoiceData.invoice_type_code === '325'
          ? await loadPublicProformaPolicyLinks(parsedQuery.data.merchantSlug)
          : undefined,
      buyerReference: data.invoiceData.buyer_reference,
      documentDate: data.invoiceData.issue_date,
      documentKind:
        data.invoiceData.invoice_type_code === '325'
          ? 'proforma_invoice'
          : 'invoice',
      dueDate: data.invoiceData.due_date,
      firsCsid: data.invoiceData.firs_csid,
      firsIrn: data.invoiceData.firs_irn,
      invoiceTypeCode: data.invoiceData.invoice_type_code,
      invoiceNotes: data.invoiceData.notes,
      logoDataUri,
      paymentTerms: data.invoiceData.payment_terms,
      taxSubtotals: data.invoiceData.tax_subtotals,
    });

    return new NextResponse(blob, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': buildPdfContentDisposition(
          data.invoiceData.invoice_type_code === '325' ? 'proforma' : 'invoice',
          data.invoiceData.invoice_number
        ),
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return receiptPdfUnavailableResponse(error) ?? toErrorResponse(error);
  }
}
