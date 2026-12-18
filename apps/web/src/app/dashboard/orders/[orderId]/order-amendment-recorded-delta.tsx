import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function OrderAmendmentRecordedDelta({
  isRefund,
  amount,
  method,
  onMethodChange,
  receiptReference,
  onReceiptReferenceChange,
}: {
  isRefund: boolean;
  amount: string;
  method: string;
  onMethodChange: (value: string) => void;
  receiptReference: string;
  onReceiptReferenceChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-3">
      <p className="text-sm">
        {isRefund
          ? `Record the ${amount} refund sent to the customer.`
          : `Record the ${amount} payment received from the customer.`}
      </p>
      <div className="grid gap-1.5">
        <Label htmlFor="amendment-recorded-method">
          {isRefund ? 'Refund sent' : 'Payment received'}
        </Label>
        <select
          id="amendment-recorded-method"
          className="h-10 rounded-md border bg-background px-3 text-sm"
          value={method}
          onChange={(event) => onMethodChange(event.target.value)}
        >
          <option value="">Select a method</option>
          <option value="cash">Cash</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="pos">POS</option>
        </select>
      </div>
      {(method === 'bank_transfer' || method === 'pos') && (
        <div className="grid gap-1.5">
          <Label htmlFor="amendment-recorded-reference">
            {method === 'pos'
              ? 'POS receipt reference'
              : 'Bank transfer reference'}
          </Label>
          <Input
            id="amendment-recorded-reference"
            aria-describedby="amendment-recorded-reference-format"
            value={receiptReference}
            onChange={(event) => onReceiptReferenceChange(event.target.value)}
          />
          <p
            id="amendment-recorded-reference-format"
            className="text-sm text-muted-foreground"
          >
            Enter 8 to 100 characters starting with a letter or number. You can
            also use hyphens, underscores, periods, colons, and slashes.
          </p>
        </div>
      )}
    </div>
  );
}
