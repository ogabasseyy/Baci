import {
  DocumentPolicyLinksSchema,
  generateReceiptHtml,
  itemizeReceiptAssurance,
  type ReceiptOrder,
  resolveInvoiceTypeCode,
} from '@baci/shared';
import { Alert } from 'react-native';
import type { OrderDetailsRecord } from '@/components/orders/order-details.types';
import { apiClient } from '@/lib/api-client';
import { supabase } from '@/lib/supabase';
import {
  buildOrderReceiptMerchant,
  type ReceiptMerchantDetails,
} from './buildOrderReceiptMerchant';
import { resolveOrderReceiptLogo } from './resolveOrderReceiptLogo';
import { resolveOrderReceiptVirtualAccount } from './resolveOrderReceiptVirtualAccount';
import { resolveReceiptItemFulfillmentDetails } from './resolveReceiptItemFulfillmentDetails';

let PrintModule: typeof import('expo-print') | null = null;
let SharingModule: typeof import('expo-sharing') | null = null;

async function loadNativeModules() {
  if (PrintModule && SharingModule) {
    return;
  }

  try {
    const [printModule, sharingModule] = await Promise.all([
      import('expo-print'),
      import('expo-sharing'),
    ]);
    PrintModule = printModule;
    SharingModule = sharingModule;
  } catch {
    console.debug('[OrderDetails] Native export modules unavailable');
  }
}

interface CreateOrderDetailsReceiptActionsParams {
  isGeneratingReceipt: boolean;
  merchant: ReceiptMerchantDetails | null | undefined;
  order: OrderDetailsRecord | undefined;
  receiptHtml: string;
  setIsGeneratingReceipt: (value: boolean) => void;
  setReceiptHtml: (value: string) => void;
  setShowReceiptPreview: (value: boolean) => void;
  storeUrl?: string;
}

function resolveMerchantPages(
  pages: Record<string, unknown> | null | undefined
): { terms?: string } | null {
  if (
    pages &&
    typeof pages === 'object' &&
    'terms' in pages &&
    typeof pages.terms === 'string'
  ) {
    return { terms: pages.terms };
  }

  return null;
}

function getOrderReceiptDate(order: OrderDetailsRecord | undefined) {
  const orderDateValue =
    order?.invoice_issue_date ?? order?.transaction_date ?? order?.created_at;
  const orderDate = orderDateValue ? new Date(orderDateValue) : null;
  return orderDate && Number.isFinite(orderDate.getTime())
    ? orderDate
    : new Date();
}

function getDocumentDetails(order: OrderDetailsRecord | undefined) {
  const paymentStatus =
    typeof order?.payment_status === 'string'
      ? order.payment_status.trim().toLowerCase()
      : 'unpaid';
  const isPaid = paymentStatus === 'paid';
  const invoiceTypeCode = resolveInvoiceTypeCode({
    paymentMethod: order?.payment_method,
    isPaid,
    wasPaid: paymentStatus === 'refunded',
    paymentStatus,
    amountPaid: order?.amount_paid,
    storedTypeCode: order?.invoice_type_code,
  });
  // Ordinary settled orders get receipts. An explicitly stored commercial
  // subtype, such as a credit note, keeps its invoice identity after payment.
  const hasCommercialSubtype =
    invoiceTypeCode !== '380' && invoiceTypeCode !== '325';
  const kind =
    isPaid && !hasCommercialSubtype
      ? 'receipt'
      : !isPaid && invoiceTypeCode === '325'
        ? 'proforma'
        : 'invoice';
  return { kind, invoiceTypeCode, paymentStatus } as const;
}

export function createOrderDetailsReceiptActions({
  isGeneratingReceipt,
  merchant,
  order,
  receiptHtml,
  setIsGeneratingReceipt,
  setReceiptHtml,
  setShowReceiptPreview,
  storeUrl,
}: CreateOrderDetailsReceiptActionsParams) {
  const document = getDocumentDetails(order);
  const handleSendReceipt = async () => {
    if (!order || !merchant || isGeneratingReceipt) {
      return;
    }

    setIsGeneratingReceipt(true);

    try {
      const virtualAccount = await resolveOrderReceiptVirtualAccount({
        merchant,
        order,
      });
      const receiptOrder: ReceiptOrder = {
        amount_paid: Number(order.amount_paid) || 0,
        balance: Number(order.balance) || 0,
        billing_company_name: order.billing_company_name ?? null,
        created_at: order.created_at,
        transaction_date: order.transaction_date ?? null,
        invoice_issue_date: order.invoice_issue_date ?? null,
        currency: order.currency ?? 'NGN',
        customer_email: order.customer_email,
        customer_name: order.customer_name,
        customer_phone: order.customer_phone ?? null,
        discount_amount: Number(order.discount_amount) || 0,
        fulfillment_details: order.fulfillment_details ?? null,
        is_credit_order: order.is_credit_order ?? false,
        items: itemizeReceiptAssurance(
          (order.items ?? []).map((item) => ({
            assurance_fee: item.assurance_fee,
            condition: item.condition,
            description: item.details ?? null,
            line_extension_amount: item.line_extension_amount,
            sellers_item_id: item.sellers_item_id,
            fulfillment_details: resolveReceiptItemFulfillmentDetails(
              order.fulfillment_details,
              item
            ),
            price: Number(item.price) || 0,
            product_name: item.product_name || item.name || 'Product',
            quantity: item.quantity,
            variant_name: item.variant_name,
          }))
        ),
        order_number: order.order_number,
        payment_method: order.payment_method ?? null,
        payment_status: document.paymentStatus,
        shipping_fee: Number(order.shipping_fee) || 0,
        subtotal: Number(order.subtotal) || Number(order.total) || 0,
        tax_amount: Number(order.tax_amount) || 0,
        total: Number(order.total) || 0,
        virtual_account: virtualAccount,
      };

      let merchantPages = resolveMerchantPages(merchant.pages);
      try {
        const { data, error } = await supabase
          .from('merchants')
          .select('pages')
          .eq('id', merchant.id)
          .maybeSingle();

        if (error) {
          console.warn('[OrderDetails] Merchant pages refresh failed', error);
        } else {
          merchantPages = resolveMerchantPages(data?.pages) ?? merchantPages;
        }
      } catch {
        // Ignore merchant-page refresh failures and fall back to the local merchant payload.
      }

      const policySlug = merchant.slug;
      const [{ logoUrl, svgXml }, policyData] = await Promise.all([
        resolveOrderReceiptLogo(merchant.logo_url),
        policySlug && document.kind !== 'invoice'
          ? apiClient(
              `/api/storefront/${encodeURIComponent(policySlug)}/receipt-policy-links`,
              {
                requiresAuth: false,
                timeout: 1500,
              }
            ).catch(() => undefined)
          : undefined,
      ]);
      const policyLinks = DocumentPolicyLinksSchema.safeParse(policyData).data;
      const receiptMerchant = await buildOrderReceiptMerchant(
        merchant,
        logoUrl,
        merchantPages ?? undefined,
        document.paymentStatus !== 'paid' && receiptOrder.balance > 0
      );

      setReceiptHtml(
        generateReceiptHtml(receiptOrder, receiptMerchant, {
          documentKind: document.kind,
          invoiceTypeCode: document.invoiceTypeCode,
          ...policyLinks,
          storeUrl,
          svgXml,
        })
      );
      setShowReceiptPreview(true);
    } catch {
      Alert.alert('Error', 'Failed to generate receipt');
    } finally {
      setIsGeneratingReceipt(false);
    }
  };

  const handleShareReceiptPdf = async () => {
    if (!receiptHtml) {
      return;
    }

    try {
      await loadNativeModules();

      if (!PrintModule || !SharingModule) {
        Alert.alert(
          'Error',
          'Export modules are not available on this platform.'
        );
        return;
      }

      const documentType =
        document.kind === 'receipt'
          ? 'Receipt'
          : document.kind === 'proforma'
            ? 'Proforma-Invoice'
            : 'Invoice';
      const businessName = (merchant?.business_name || 'Baci').replace(
        /[^a-zA-Z0-9]/g,
        '-'
      );
      const customerName = (order?.customer_name || 'Customer')
        .replace(/[^a-zA-Z0-9 ]/g, '')
        .trim()
        .replace(/\s+/g, '-');
      const dateString = getOrderReceiptDate(order)
        .toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          timeZone: /^\d{4}-\d{2}-\d{2}$/.test(order?.invoice_issue_date ?? '')
            ? 'UTC'
            : 'Africa/Lagos',
        })
        .replace(/ /g, '-');
      const fileName = `${businessName}_${documentType}_${customerName}_${dateString}`;
      const { uri } = await PrintModule.printToFileAsync({ html: receiptHtml });
      const { File } = await import('expo-file-system');
      const sourceFile = new File(uri);
      const directory = uri.substring(0, uri.lastIndexOf('/'));
      const destinationFile = new File(`${directory}/${fileName}.pdf`);

      if (destinationFile.exists) {
        destinationFile.delete();
      }

      await sourceFile.move(destinationFile, { overwrite: true });
      await SharingModule.shareAsync(destinationFile.uri, {
        UTI: '.pdf',
        mimeType: 'application/pdf',
      });
    } catch {
      Alert.alert('Error', 'Failed to share receipt PDF');
    }
  };

  return {
    handleSendReceipt,
    handleShareReceiptPdf,
  };
}
