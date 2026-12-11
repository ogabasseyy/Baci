import type { InvoiceData, InvoiceLineItem } from '@/lib/invoice-generator';
import { deriveTaxSubtotalsFromInvoiceItems } from '@/lib/invoice-tax-subtotals';
import { escapeXml } from '@/lib/xml-utils';

const PEPPOL_CUSTOMIZATION_ID =
  'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0';
const PEPPOL_PROFILE_ID = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0';
const DEFAULT_BUYER_REFERENCE = 'BACI-CUSTOMER';
const EMAIL_EAS_SCHEME_ID = 'EM';
const NIGERIA_TAX_ID_EAS_SCHEME_ID = '0244';
const EMAIL_ENDPOINT_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EXEMPTION_REASON_REQUIRED_VAT_CATEGORIES = new Set([
  'E',
  'AE',
  'K',
  'G',
  'O',
]);

export const PEPPOL_BIS_BILLING_COMPLIANCE_NOTE =
  'This invoice complies with Peppol BIS Billing 3.0 through a generated UBL XML invoice artifact created from this order.';

function isValidDate(value: Date) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function formatDate(value: Date) {
  if (!isValidDate(value)) {
    throw new Error('Invoice issue date is invalid');
  }

  return value.toISOString().slice(0, 10);
}

function formatAmount(value: number) {
  if (!Number.isFinite(value)) {
    throw new Error('Invoice amount is invalid');
  }

  return value.toFixed(2);
}

function normalizeCountry(value: string | undefined) {
  const normalized = value?.trim().toUpperCase();
  return normalized && normalized.length === 2 ? normalized : 'NG';
}

function normalizeVatCategory(item: InvoiceLineItem) {
  return item.vat_category_code?.trim() || 'O';
}

function normalizeVatRate(item: InvoiceLineItem) {
  return typeof item.vat_rate === 'number' && Number.isFinite(item.vat_rate)
    ? item.vat_rate
    : 0;
}

function normalizeText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function element(name: string, value: string | number, attributes = '') {
  return `<${name}${attributes}>${escapeXml(String(value))}</${name}>`;
}

function optionalElement(
  name: string,
  value: string | number | null | undefined,
  attributes = ''
) {
  if (value == null || String(value).trim().length === 0) {
    return '';
  }

  return element(name, value, attributes);
}

function partyAddress(address: InvoiceData['merchant']['registered_address']) {
  const country = normalizeCountry(address?.country);

  return `<cac:PostalAddress>
${optionalElement('cbc:StreetName', address?.street)}
${optionalElement('cbc:CityName', address?.city)}
${optionalElement('cbc:PostalZone', address?.postal_code)}
${optionalElement('cbc:CountrySubentity', address?.state)}
<cac:Country>${element('cbc:IdentificationCode', country)}</cac:Country>
</cac:PostalAddress>`;
}

function endpointId({
  endpointId: explicitEndpointId,
  schemeId: explicitSchemeId,
  taxId,
}: {
  endpointId?: string;
  schemeId?: string;
  taxId?: string;
}) {
  const normalizedExplicitEndpointId = normalizeText(explicitEndpointId);
  const normalizedExplicitSchemeId = normalizeText(explicitSchemeId);

  if (normalizedExplicitEndpointId && normalizedExplicitSchemeId) {
    return {
      id: normalizedExplicitEndpointId,
      schemeId: normalizedExplicitSchemeId,
    };
  }

  const normalizedTaxId = normalizeText(taxId);
  if (normalizedTaxId) {
    return {
      id: normalizedTaxId,
      schemeId: NIGERIA_TAX_ID_EAS_SCHEME_ID,
    };
  }

  return null;
}

function supplierEndpoint(data: InvoiceData) {
  if (!data.merchant) {
    return null;
  }

  return endpointId({
    endpointId: data.merchant.endpoint_id,
    schemeId: data.merchant.endpoint_scheme_id,
    taxId: data.merchant.tax_identification_number,
  });
}

function customerEndpoint(data: InvoiceData) {
  if (!data.customer) {
    return null;
  }

  const explicitEndpoint = endpointId({
    endpointId: data.customer.endpoint_id,
    schemeId: data.customer.endpoint_scheme_id,
    taxId: data.customer.tax_id,
  });
  if (explicitEndpoint) {
    return explicitEndpoint;
  }

  const normalizedEmail = normalizeText(data.customer.email).toLowerCase();
  if (EMAIL_ENDPOINT_PATTERN.test(normalizedEmail)) {
    return {
      id: normalizedEmail,
      schemeId: EMAIL_EAS_SCHEME_ID,
    };
  }

  return null;
}

function supplierParty(data: InvoiceData) {
  const merchant = data.merchant;
  const registrationName =
    merchant.legal_entity_name || merchant.business_name || 'Seller';
  const endpoint = supplierEndpoint(data);

  return `<cac:AccountingSupplierParty>
<cac:Party>
${endpoint ? element('cbc:EndpointID', endpoint.id, ` schemeID="${escapeXml(endpoint.schemeId)}"`) : ''}
<cac:PartyName>${element('cbc:Name', registrationName)}</cac:PartyName>
${partyAddress(merchant.registered_address)}
${
  merchant.tax_identification_number
    ? `<cac:PartyTaxScheme>
${element('cbc:CompanyID', merchant.tax_identification_number)}
<cac:TaxScheme>${element('cbc:ID', 'VAT')}</cac:TaxScheme>
</cac:PartyTaxScheme>`
    : ''
}
<cac:PartyLegalEntity>
${element('cbc:RegistrationName', registrationName)}
${optionalElement('cbc:CompanyID', merchant.cac_rc_number)}
</cac:PartyLegalEntity>
<cac:Contact>
${optionalElement('cbc:Telephone', merchant.support_phone)}
${optionalElement('cbc:ElectronicMail', merchant.support_email)}
</cac:Contact>
</cac:Party>
</cac:AccountingSupplierParty>`;
}

function customerParty(data: InvoiceData) {
  const customer = data.customer;
  const endpoint = customerEndpoint(data);

  return `<cac:AccountingCustomerParty>
<cac:Party>
${endpoint ? element('cbc:EndpointID', endpoint.id, ` schemeID="${escapeXml(endpoint.schemeId)}"`) : ''}
<cac:PartyName>${element('cbc:Name', customer.name)}</cac:PartyName>
${partyAddress(customer.address)}
${
  customer.tax_id
    ? `<cac:PartyTaxScheme>
${element('cbc:CompanyID', customer.tax_id)}
<cac:TaxScheme>${element('cbc:ID', 'VAT')}</cac:TaxScheme>
</cac:PartyTaxScheme>`
    : ''
}
<cac:PartyLegalEntity>${element('cbc:RegistrationName', customer.name)}</cac:PartyLegalEntity>
<cac:Contact>
${optionalElement('cbc:Telephone', customer.phone)}
${optionalElement('cbc:ElectronicMail', customer.email)}
</cac:Contact>
</cac:Party>
</cac:AccountingCustomerParty>`;
}

function taxTotal(data: InvoiceData) {
  const taxSubtotalXml = data.tax_subtotals
    .map(
      (subtotal) => `<cac:TaxSubtotal>
${element('cbc:TaxableAmount', formatAmount(subtotal.taxable_amount), ` currencyID="${escapeXml(data.currency)}"`)}
${element('cbc:TaxAmount', formatAmount(subtotal.tax_amount), ` currencyID="${escapeXml(data.currency)}"`)}
<cac:TaxCategory>
${element('cbc:ID', subtotal.vat_category_code)}
${subtotal.vat_category_code === 'O' ? '' : element('cbc:Percent', formatAmount(subtotal.vat_rate))}
${optionalElement('cbc:TaxExemptionReason', subtotal.exemption_reason)}
<cac:TaxScheme>${element('cbc:ID', 'VAT')}</cac:TaxScheme>
</cac:TaxCategory>
</cac:TaxSubtotal>`
    )
    .join('\n');

  return `<cac:TaxTotal>
${element('cbc:TaxAmount', formatAmount(data.tax_amount), ` currencyID="${escapeXml(data.currency)}"`)}
${taxSubtotalXml}
</cac:TaxTotal>`;
}

function documentLevelAllowanceCharge({
  amount,
  chargeIndicator,
  currency,
  reason,
  vatCategoryCode,
  vatRate,
}: {
  amount: number;
  chargeIndicator: boolean;
  currency: string;
  reason: string;
  vatCategoryCode: string;
  vatRate: number;
}) {
  return `<cac:AllowanceCharge>
${element('cbc:ChargeIndicator', chargeIndicator ? 'true' : 'false')}
${element('cbc:AllowanceChargeReason', reason)}
${element('cbc:Amount', formatAmount(amount), ` currencyID="${escapeXml(currency)}"`)}
<cac:TaxCategory>
${element('cbc:ID', vatCategoryCode)}
${vatCategoryCode === 'O' ? '' : element('cbc:Percent', formatAmount(vatRate))}
<cac:TaxScheme>${element('cbc:ID', 'VAT')}</cac:TaxScheme>
</cac:TaxCategory>
</cac:AllowanceCharge>`;
}

function documentLevelAllowanceCharges(data: InvoiceData) {
  const primaryTaxSubtotal = data.tax_subtotals[0];
  const vatCategoryCode = primaryTaxSubtotal?.vat_category_code || 'O';
  const vatRate =
    typeof primaryTaxSubtotal?.vat_rate === 'number' &&
    Number.isFinite(primaryTaxSubtotal.vat_rate)
      ? primaryTaxSubtotal.vat_rate
      : 0;
  const charges = [];

  if (data.discount_amount > 0) {
    charges.push(
      documentLevelAllowanceCharge({
        amount: data.discount_amount,
        chargeIndicator: false,
        currency: data.currency,
        reason: 'Discount',
        vatCategoryCode,
        vatRate,
      })
    );
  }

  if (data.shipping_fee > 0) {
    charges.push(
      documentLevelAllowanceCharge({
        amount: data.shipping_fee,
        chargeIndicator: true,
        currency: data.currency,
        reason: 'Shipping',
        vatCategoryCode,
        vatRate,
      })
    );
  }

  if (data.gift_wrapping_fee && data.gift_wrapping_fee > 0) {
    charges.push(
      documentLevelAllowanceCharge({
        amount: data.gift_wrapping_fee,
        chargeIndicator: true,
        currency: data.currency,
        reason: 'Gift wrapping',
        vatCategoryCode: 'O',
        vatRate: 0,
      })
    );
  }

  return charges.join('\n');
}

function getPrepaidAmount(data: InvoiceData) {
  const amountPaid =
    typeof data.amount_paid === 'number' && Number.isFinite(data.amount_paid)
      ? data.amount_paid
      : 0;

  if (amountPaid <= 0) {
    return 0;
  }

  return Math.min(amountPaid, Math.max(data.total, 0));
}

function legalMonetaryTotal(data: InvoiceData) {
  const prepaidAmount = getPrepaidAmount(data);
  const payableAmount = Math.max(data.total - prepaidAmount, 0);
  const chargeTotal = data.shipping_fee + (data.gift_wrapping_fee ?? 0);

  return `<cac:LegalMonetaryTotal>
${element('cbc:LineExtensionAmount', formatAmount(data.subtotal), ` currencyID="${escapeXml(data.currency)}"`)}
${element('cbc:TaxExclusiveAmount', formatAmount(data.tax_exclusive_amount), ` currencyID="${escapeXml(data.currency)}"`)}
${element('cbc:TaxInclusiveAmount', formatAmount(data.tax_inclusive_amount), ` currencyID="${escapeXml(data.currency)}"`)}
${data.discount_amount > 0 ? element('cbc:AllowanceTotalAmount', formatAmount(data.discount_amount), ` currencyID="${escapeXml(data.currency)}"`) : ''}
${chargeTotal > 0 ? element('cbc:ChargeTotalAmount', formatAmount(chargeTotal), ` currencyID="${escapeXml(data.currency)}"`) : ''}
${prepaidAmount > 0 ? element('cbc:PrepaidAmount', formatAmount(prepaidAmount), ` currencyID="${escapeXml(data.currency)}"`) : ''}
${element('cbc:PayableAmount', formatAmount(payableAmount), ` currencyID="${escapeXml(data.currency)}"`)}
</cac:LegalMonetaryTotal>`;
}

function paymentMeans(data: InvoiceData) {
  const accountNumber = normalizeText(data.payment_account?.account_number);
  if (!accountNumber) {
    return '';
  }

  const accountName = normalizeText(data.payment_account?.account_name);

  return `<cac:PaymentMeans>
${element('cbc:PaymentMeansCode', '30')}
<cac:PayeeFinancialAccount>
${element('cbc:ID', accountNumber)}
${accountName ? element('cbc:Name', accountName) : ''}
</cac:PayeeFinancialAccount>
</cac:PaymentMeans>`;
}

function invoiceLine(data: InvoiceData, item: InvoiceLineItem) {
  const vatCategory = normalizeVatCategory(item);
  const vatRate = normalizeVatRate(item);

  return `<cac:InvoiceLine>
${element('cbc:ID', item.line_id)}
${element('cbc:InvoicedQuantity', formatAmount(item.quantity), ` unitCode="${escapeXml(item.unit_code || 'EA')}"`)}
${element('cbc:LineExtensionAmount', formatAmount(item.line_extension_amount), ` currencyID="${escapeXml(data.currency)}"`)}
<cac:Item>
${optionalElement('cbc:Description', item.description)}
${element('cbc:Name', item.name)}
${item.sellers_item_id || item.product_id ? `<cac:SellersItemIdentification>${element('cbc:ID', item.sellers_item_id || item.product_id || '')}</cac:SellersItemIdentification>` : ''}
<cac:ClassifiedTaxCategory>
${element('cbc:ID', vatCategory)}
${vatCategory === 'O' ? '' : element('cbc:Percent', formatAmount(vatRate))}
<cac:TaxScheme>${element('cbc:ID', 'VAT')}</cac:TaxScheme>
</cac:ClassifiedTaxCategory>
</cac:Item>
<cac:Price>${element('cbc:PriceAmount', formatAmount(item.price), ` currencyID="${escapeXml(data.currency)}"`)}</cac:Price>
</cac:InvoiceLine>`;
}

function withDefaultTaxSubtotals(data: InvoiceData): InvoiceData {
  if (Array.isArray(data.tax_subtotals) && data.tax_subtotals.length > 0) {
    return data;
  }

  const derivedLineTaxSubtotals = deriveTaxSubtotalsFromInvoiceItems(
    data.items
  );
  if (derivedLineTaxSubtotals.length > 0) {
    return {
      ...data,
      tax_subtotals: derivedLineTaxSubtotals,
    };
  }

  const taxAmount =
    typeof data.tax_amount === 'number' && Number.isFinite(data.tax_amount)
      ? data.tax_amount
      : 0;
  const taxableAmount =
    typeof data.tax_exclusive_amount === 'number' &&
    Number.isFinite(data.tax_exclusive_amount)
      ? data.tax_exclusive_amount
      : typeof data.subtotal === 'number' && Number.isFinite(data.subtotal)
        ? data.subtotal
        : 0;
  const merchantVatRate =
    typeof data.merchant?.vat_rate === 'number' &&
    Number.isFinite(data.merchant.vat_rate)
      ? data.merchant.vat_rate
      : 0;

  if (
    taxAmount === 0 &&
    data.merchant?.vat_registration_status === 'registered'
  ) {
    return data;
  }

  return {
    ...data,
    tax_subtotals: [
      taxAmount > 0
        ? {
            vat_category_code: 'S',
            vat_rate: merchantVatRate,
            taxable_amount: taxableAmount,
            tax_amount: taxAmount,
          }
        : {
            vat_category_code: 'O',
            vat_rate: 0,
            taxable_amount: taxableAmount,
            tax_amount: 0,
            exemption_reason: 'Outside scope of VAT',
          },
    ],
  };
}

function validatePeppolInvoiceData(data: InvoiceData) {
  const errors: string[] = [];

  if (!normalizeText(data.invoice_number))
    errors.push('invoice_number is required');
  if (!isValidDate(data.issue_date)) errors.push('issue_date is required');
  if (!normalizeText(data.invoice_type_code))
    errors.push('invoice_type_code is required');
  if (normalizeText(data.invoice_type_code) === '381') {
    errors.push('credit note UBL generation is not supported');
  }
  if (!/^[A-Z]{3}$/.test(data.currency))
    errors.push('currency must be an ISO 4217 code');
  if (!normalizeText(data.merchant?.business_name))
    errors.push('merchant.business_name is required');
  if (!normalizeText(data.customer?.name))
    errors.push('customer.name is required');
  if (!supplierEndpoint(data)) {
    errors.push(
      'merchant.endpoint_id or merchant.tax_identification_number is required'
    );
  }
  if (!customerEndpoint(data)) {
    errors.push('customer.endpoint_id or customer.tax_id is required');
  }
  if (!normalizeText(data.payment_account?.account_number)) {
    errors.push('payment_account.account_number is required');
  }
  if (!Array.isArray(data.items) || data.items.length === 0)
    errors.push('at least one invoice line is required');
  if (!Array.isArray(data.tax_subtotals) || data.tax_subtotals.length === 0)
    errors.push('at least one tax subtotal is required');

  for (const item of Array.isArray(data.items) ? data.items : []) {
    if (!normalizeText(item.name))
      errors.push(`invoice line ${item.line_id} name is required`);
    if (item.quantity <= 0)
      errors.push(`invoice line ${item.line_id} quantity must be positive`);
    if (item.line_extension_amount < 0) {
      errors.push(`invoice line ${item.line_id} amount must be non-negative`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Cannot generate Peppol UBL invoice: ${errors.join('; ')}`);
  }
}

function withGiftWrappingTaxSubtotal(data: InvoiceData): InvoiceData {
  const giftWrappingFee = data.gift_wrapping_fee ?? 0;
  if (giftWrappingFee <= 0) return data;

  // Peppol requires an O breakdown to be the only VAT category in the invoice.
  if (
    data.tax_amount !== 0 ||
    data.items.some((item) => normalizeVatCategory(item) !== 'O') ||
    data.tax_subtotals.some((subtotal) => subtotal.vat_category_code !== 'O')
  ) {
    throw new Error(
      'Peppol gift wrapping cannot be combined with other VAT categories'
    );
  }

  return {
    ...data,
    tax_subtotals: [
      {
        vat_category_code: 'O',
        vat_rate: 0,
        tax_amount: 0,
        taxable_amount:
          data.items.reduce(
            (sum, item) => sum + item.line_extension_amount,
            0
          ) +
          data.shipping_fee +
          giftWrappingFee -
          data.discount_amount,
        exemption_reason: data.merchantRecordedPricing
          ? data.tax_subtotals[0]?.exemption_reason
          : data.tax_subtotals[0]?.exemption_reason || 'Not subject to VAT',
      },
    ],
  };
}

export function generatePeppolInvoiceXml(data: InvoiceData) {
  const normalizedData = withGiftWrappingTaxSubtotal(
    withDefaultTaxSubtotals(data)
  );
  validatePeppolInvoiceData(normalizedData);

  if (normalizedData.merchantRecordedPricing) {
    const lineNet = normalizedData.items.reduce(
      (sum, item) => sum + item.line_extension_amount,
      0
    );
    const netWithCharges =
      lineNet +
      normalizedData.shipping_fee +
      (normalizedData.gift_wrapping_fee ?? 0) -
      normalizedData.discount_amount;
    // BR-CO-13 requires net lines. The immutable order can include VAT
    // in its line prices, which the branded PDF presents as recorded.
    if (
      formatAmount(lineNet) !== formatAmount(normalizedData.subtotal) ||
      formatAmount(netWithCharges) !==
        formatAmount(normalizedData.tax_exclusive_amount)
    ) {
      throw new Error(
        'Pinned invoice amounts do not reconcile as Peppol net lines'
      );
    }
    const taxableBase = normalizedData.tax_subtotals.reduce(
      (sum, subtotal) => sum + subtotal.taxable_amount,
      0
    );
    if (formatAmount(taxableBase) !== formatAmount(netWithCharges)) {
      throw new Error(
        'Pinned invoice charges or allowances lack a Peppol tax allocation'
      );
    }
    if (
      normalizedData.tax_subtotals.some(
        (subtotal) =>
          EXEMPTION_REASON_REQUIRED_VAT_CATEGORIES.has(
            normalizeText(subtotal.vat_category_code)
          ) && !normalizeText(subtotal.exemption_reason)
      )
    ) {
      throw new Error(
        'Pinned exempt tax breakdown is missing a Peppol exemption reason'
      );
    }
  }

  const buyerReference =
    normalizedData.buyer_reference ||
    normalizedData.purchase_order_reference ||
    normalizedData.customer.email ||
    normalizedData.customer.name ||
    DEFAULT_BUYER_REFERENCE;
  const dueDate =
    normalizedData.due_date ||
    (normalizedData.payment_terms
      ? null
      : new Date(
          normalizedData.issue_date.getTime() + 14 * 24 * 60 * 60 * 1000
        ));

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
${element('cbc:CustomizationID', PEPPOL_CUSTOMIZATION_ID)}
${element('cbc:ProfileID', PEPPOL_PROFILE_ID)}
${element('cbc:ID', normalizedData.invoice_number)}
${element('cbc:IssueDate', formatDate(normalizedData.issue_date))}
${dueDate ? element('cbc:DueDate', formatDate(dueDate)) : ''}
${element('cbc:InvoiceTypeCode', normalizedData.invoice_type_code)}
${optionalElement('cbc:Note', normalizedData.notes)}
${normalizedData.tax_point_date ? element('cbc:TaxPointDate', formatDate(normalizedData.tax_point_date)) : ''}
${element('cbc:DocumentCurrencyCode', normalizedData.currency)}
${element('cbc:BuyerReference', buyerReference)}
${normalizedData.purchase_order_reference ? `<cac:OrderReference>${element('cbc:ID', normalizedData.purchase_order_reference)}</cac:OrderReference>` : ''}
${supplierParty(normalizedData)}
${customerParty(normalizedData)}
${paymentMeans(normalizedData)}
${normalizedData.payment_terms ? `<cac:PaymentTerms>${element('cbc:Note', normalizedData.payment_terms)}</cac:PaymentTerms>` : ''}
${documentLevelAllowanceCharges(normalizedData)}
${taxTotal(normalizedData)}
${legalMonetaryTotal(normalizedData)}
${normalizedData.items.map((item) => invoiceLine(normalizedData, item)).join('\n')}
</Invoice>`;
}

export function generatePeppolInvoiceXmlBlob(data: InvoiceData) {
  return new Blob([generatePeppolInvoiceXml(data)], {
    type: 'application/xml',
  });
}
