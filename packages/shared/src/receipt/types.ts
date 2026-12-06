export interface ReceiptMerchant {
  business_name: string | null;
  business_type?: string | null;
  logo_url: string | null;
  email: string;
  phone: string | null;
  support_email: string | null;
  support_phone: string | null;
  business_address: string | null;
  registered_address?: {
    street?: string | null;
    city?: string | null;
    state?: string | null;
    postal_code?: string | null;
    country?: string | null;
  } | null;
  cac_rc_number: string | null;
  tax_identification_number: string | null;
  legal_entity_name: string | null;
  brand_colors?: { primary: string; background?: string; accent: string };
  vat_registration_status: string | null;
  vat_rate: number | null;
  bank_code: string | null;
  bank_account_number: string | null;
  bank_name?: string | null;
  bank_account_name?: string | null;
  social_media?: {
    instagram?: string;
    facebook?: string;
    twitter?: string;
    tiktok?: string;
  } | null;
  pages?: {
    terms?: string;
  } | null;
}

export interface ReceiptFulfillmentDetails {
  imei?: string | null;
  items?: Array<{
    id?: string | null;
    imei?: string | null;
    orderItemId?: string | null;
    order_item_id?: string | null;
    productName?: string | null;
    product_name?: string | null;
    serialNumber?: string | null;
    serial_number?: string | null;
    variantName?: string | null;
    variant_name?: string | null;
  }> | null;
  serialNumber?: string | null;
  serial_number?: string | null;
}

export interface ReceiptOrder {
  order_number: string;
  created_at: string;
  transaction_date?: string | null;
  invoice_issue_date?: string | null;
  currency: string;
  total: number;
  subtotal: number;
  shipping_fee: number;
  gift_wrapping_fee?: number;
  tax_basis?: 'exclusive' | 'inclusive';
  tax_amount: number;
  discount_amount: number;
  amount_paid: number;
  balance: number;
  payment_status: string;
  payment_method: string | null;
  // Invoice-only terms/notes/FIRS: the preview renders them like the
  // emailed PDF so the app never shows a materially incomplete invoice.
  invoice_note?: string | null;
  notes?: string | null;
  payment_due_date?: string | null;
  payment_terms?: string | null;
  buyer_reference?: string | null;
  firs_irn?: string | null;
  firs_csid?: string | null;
  is_credit_order?: boolean;
  billing_company_name?: string | null;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  shipping_address?: {
    address_line1?: string;
    address_line2?: string;
    city?: string;
    state?: string;
    postal_code?: string;
    country?: string;
  } | null;
  virtual_account?: {
    account_number: string;
    bank_name: string;
    account_name: string;
  } | null;
  fulfillment_details?: ReceiptFulfillmentDetails | null;
  items: Array<{
    id?: string | null;
    line_id?: number;
    product_id?: string | null;
    product_name: string;
    name?: string;
    condition?: string | null;
    variant_id?: string | null;
    variant_name?: string | null;
    description?: string | null;
    quantity: number;
    price: number;
    assurance_fee?: number | null;
    line_extension_amount?: number;
    unit_code?: string | null;
    vat_category_code?: string | null;
    vat_rate?: number | null;
    vat_amount?: number | null;
    sellers_item_id?: string | null;
    /**
     * @deprecated Keep fulfillment identifiers in `fulfillment_details`.
     * These flat fields are read only for legacy order snapshots.
     */
    imei?: string | null;
    /**
     * @deprecated Keep fulfillment identifiers in `fulfillment_details`.
     * These flat fields are read only for legacy order snapshots.
     */
    serial_number?: string | null;
    /**
     * @deprecated Keep fulfillment identifiers in `fulfillment_details`.
     * These flat fields are read only for legacy order snapshots.
     */
    serialNumber?: string | null;
    fulfillment_details?: ReceiptFulfillmentDetails | null;
  }>;
  transactions?: Array<{
    amount: number;
    transaction_type?: 'payment' | 'refund';
    created_at: string | null;
    description: string | null;
    metadata: { payment_method?: string } | null;
  }>;
  // Stored VAT subtotal rows (order_tax_subtotals): invoices and
  // proformas render the category breakdown like the emailed PDF.
  tax_subtotals?: Array<{
    vat_category_code?: string | null;
    vat_rate?: number | null;
    taxable_amount?: number | null;
    tax_amount?: number | null;
    exemption_reason?: string | null;
  } | null> | null;
}

export type ReceiptDocumentKind = 'receipt' | 'invoice' | 'proforma';

export interface ReceiptPolicyLinks {
  warranty?: string;
  returns?: string;
}

export interface ProformaPolicyLinks {
  terms?: string;
  returns?: string;
}

export interface ReceiptOptions {
  proformaPolicyLinks?: ProformaPolicyLinks;
  receiptPolicyLinks?: ReceiptPolicyLinks;
  invoiceTypeCode?: string | null;
  complianceNote?: string;
  qrCodeDataUri?: string;
  storeUrl?: string;
  paymentLink?: string;
  svgXml?: string;
  /**
   * Explicit invoices also apply to paid orders. Proformas apply to unpaid
   * orders. By default, paid orders produce receipts and others produce invoices.
   */
  documentKind?: ReceiptDocumentKind;
}
