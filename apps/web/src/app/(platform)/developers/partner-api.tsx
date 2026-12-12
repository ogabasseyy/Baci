import { Button } from '@/components/ui/button';

const quote = {
  items: [{ listing_id: 'listing-one', quantity: 1 }],
  destination: {
    address_line1: '10 Example Street',
    city: 'Ikeja',
    state: 'Lagos',
    country_code: 'NG',
  },
};

const creditOrder = {
  quote_id: '20000000-0000-4000-8000-000000000001',
  partner_order_id: 'example-order-42',
  settlement_method: 'ship_on_credit',
  square_payment_reference: 'example-capture-42',
  recipient: {
    name: 'Example Recipient',
    phone: '+2348000000000',
    email: 'recipient@example.invalid',
  },
};

function RequestBody({ body }: { body: object }) {
  return (
    <details className="rounded-lg border bg-muted/40 text-sm">
      <summary className="cursor-pointer px-4 py-3 font-medium text-foreground">
        Example request body
      </summary>
      <pre className="overflow-x-auto border-t p-4 text-xs leading-6 text-foreground">
        <code>{JSON.stringify(body, null, 2)}</code>
      </pre>
    </details>
  );
}

function Endpoint({ children }: { children: string }) {
  return (
    <code className="block break-all font-mono text-sm font-semibold text-primary">
      {children}
    </code>
  );
}

export function PartnerApi() {
  return (
    <section
      id="partner-api"
      aria-labelledby="partner-heading"
      className="scroll-mt-24 space-y-6 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="partner-heading" className="text-2xl font-bold">
          Partner Commerce API
        </h2>
        <Button asChild variant="outline">
          <a href="/partners/v1/openapi.json" download="baci-partner-v1.json">
            Download partner OpenAPI 3.1
          </a>
        </Button>
      </div>
      <p>
        Connect your checkout to a Baci merchant. Baci provides a base URL and
        separate catalog, quote and order credentials for each approved
        connection. Use the base URL assigned to your connection. The endpoints
        below are relative to that URL.
      </p>
      <div className="space-y-2 rounded-xl border bg-card p-5 text-sm leading-relaxed">
        <h3 className="font-semibold">Ogabassey pilot</h3>
        <code>https://ogabassey.com/api/partners/v1</code>
        <p>
          Catalog reads and delivery quotes are available with credentials. Ship
          on Credit, automatic sync and live fulfillment require separate
          approval. Wait for confirmation before taking buyer payments.
        </p>
      </div>
      <p>
        Send <code>Authorization: Bearer &lt;credential&gt;</code> from your
        server over HTTPS. Use <code>Content-Type: application/json</code> for
        POST requests. All NGN amounts are in kobo. The examples use fictional
        identifiers.
      </p>
      <ol className="space-y-7 text-sm leading-6 text-muted-foreground">
        <li className="space-y-2">
          <h3 className="text-base font-semibold text-foreground">
            1. Import the catalog
          </h3>
          <Endpoint>GET /catalog</Endpoint>
          <p>
            Use the catalog credential. Store each <code>listing_id</code> and
            display <code>price_minor</code> as supplied. Save the complete
            snapshot and its <code>ETag</code>. Send that value in{' '}
            <code>If-None-Match</code> on the next poll. Keep the previous
            snapshot on a bodyless 304 or a temporary failure. Replace it only
            after validating a full 200 response.
          </p>
        </li>
        <li className="space-y-2">
          <h3 className="text-base font-semibold text-foreground">
            2. Quote delivery before charging
          </h3>
          <Endpoint>POST /quotes</Endpoint>
          <p>
            Use the quote credential with a real listing ID and the delivery
            address. Show <code>total_minor</code>, including tax and delivery.
            Save <code>quote_id</code> and check <code>expires_at</code>. A
            quote reserves no stock. Request a new quote if it expires or the
            destination or items change.
          </p>
          <RequestBody body={quote} />
        </li>
        <li className="space-y-2">
          <h3 className="text-base font-semibold text-foreground">
            3. Submit the captured order
          </h3>
          <Endpoint>POST /orders</Endpoint>
          <p>
            Use the order credential here and for all remaining steps. Send a
            unique UUID in <code>Idempotency-Key</code>. Retry an interrupted
            submission with the identical key and body. Never charge the buyer
            again to retry a request.
          </p>
          <p>
            <strong>Ship on Credit.</strong> After Square capture, send the
            quote ID, buyer details and capture reference. A 200 acceptance
            creates one unpaid invoice. Save <code>order_id</code>. The buyer’s
            payment to the partner is separate from the partner’s payment to the
            merchant.
          </p>
          <RequestBody body={creditOrder} />
          <p>
            <strong>Prepaid orders.</strong> Send the <code>payment</code>{' '}
            object defined in the contract instead of the credit fields. A 202
            receipt awaits verification. Look up the original reference with the
            following endpoint and the <code>partner_order_id</code> query
            parameter.
          </p>
          <Endpoint>GET /order-submissions</Endpoint>
          <p>
            Wait for <code>accepted</code> and an order ID. Keep the original
            references if the receipt enters <code>review_required</code>.
          </p>
        </li>
        <li className="space-y-2">
          <h3 className="text-base font-semibold text-foreground">
            4. Pay an invoice in installments
          </h3>
          <Endpoint>{'POST /orders/{orderId}/installments'}</Endpoint>
          <p>
            For an enabled Ogabassey credit order with{' '}
            <code>invoice_payment.provider</code> set to <code>piggyvest</code>,
            request the agreed amount with a fresh <code>Idempotency-Key</code>.
            For example, a ₦40,000 deposit on a ₦100,000 invoice leaves ₦60,000
            due.
          </p>
          <RequestBody body={{ amount_minor: 4000000 }} />
          <p>
            Repeat the same key and amount while <code>pending</code>. Transfer
            the exact amount once to the <code>active</code> account before
            expiry. If the status is <code>received</code>, wait for
            confirmation. A <code>paid</code> installment settles only that
            amount. Use a new key and a fresh account for the next installment
            on the same order.
          </p>
          <p>
            For Paystack invoices, use the account returned in{' '}
            <code>invoice_payment.account</code>. Skip the PiggyVest endpoint.
          </p>
        </li>
        <li className="space-y-2">
          <h3 className="text-base font-semibold text-foreground">
            5. Track delivery and settlement
          </h3>
          <Endpoint>{'GET /orders/{orderId}'}</Endpoint>
          <p>
            Read <code>payment_status</code>, <code>shipping_status</code> and{' '}
            <code>tracking</code>. Tracking is null until a waybill is
            available. A verified deposit changes the invoice to{' '}
            <code>partially_paid</code>. The merchant decides when to ship.
          </p>
          <p>
            When <code>invoice_payment.balance_due_on_delivery</code> is true,
            pay the remaining <code>balance_minor</code> using the appropriate
            provider flow. Confirm the order is <code>paid</code> with a zero
            balance.
          </p>
        </li>
      </ol>
      <p className="text-sm text-muted-foreground">
        For a 403, check the credential scope and merchant enablement. For a
        429, respect <code>Retry-After</code>. Keep the <code>request_id</code>{' '}
        for support and never include credentials in a support message.
      </p>
    </section>
  );
}
