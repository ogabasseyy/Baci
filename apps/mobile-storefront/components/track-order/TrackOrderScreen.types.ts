export interface TimelineEvent {
  status: string;
  title: string;
  description: string;
  timestamp: string;
  icon:
    | 'order'
    | 'payment'
    | 'processing'
    | 'shipped'
    | 'delivered'
    | 'cancelled'
    | 'returned';
}

export interface TrackOrderItem {
  id: string;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  product_image: string | null;
}

export interface TrackOrderData {
  order: {
    id: string;
    order_number: string;
    status: string;
    payment_status: string;
    created_at: string;
    subtotal: number;
    shipping_cost: number;
    discount_amount: number;
    tax_amount?: number | null;
    gift_wrapping_fee?: number | null;
    total: number;
    // Prior-payment evidence for wallet/savings-credited invoices.
    // Optional: older responses omit it and classify status-only.
    amount_paid?: number | null;
    currency: string;
    // Terminal immediate-order after() delivery (invoice artifacts built
    // and proforma emailed). Optional: older responses omit it.
    notification_delivered?: boolean | null;
    // Stored payment method + raw shipping status for the
    // invoice_generated gate. Optional: older responses omit them.
    payment_method?: string | null;
    shipping_status?: string | null;
    // Server-confirmed inventory proof for paid orders. Optional: older
    // responses omit it (treated as unconfirmed).
    inventory_confirmed?: boolean | null;
  };
  customer: {
    name: string;
    email: string;
    phone: string;
  };
  shipping_address: {
    address: string;
    city: string;
    state: string;
    country: string;
  };
  items: TrackOrderItem[];
  timeline: TimelineEvent[];
  shipping_tracking: {
    provider: string;
    tracking_number: string;
    tracking_url: string;
  } | null;
  estimated_delivery: string | null;
  merchant: {
    name: string;
    logo: string | null;
    support_email: string | null;
    support_phone: string | null;
  };
}
