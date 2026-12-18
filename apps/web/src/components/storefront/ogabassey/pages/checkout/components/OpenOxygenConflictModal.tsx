'use client';

import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/currency';
import type {
  OpenOxygenCheckoutOrder,
  OpenOxygenConflictChoice,
} from '../hooks/open-oxygen-order-guard';
import { useNativeModalDialog } from '../hooks/use-native-modal-dialog';

interface OpenOxygenConflictModalProps {
  openOrder: OpenOxygenCheckoutOrder | null;
  onChoose: (choice: OpenOxygenConflictChoice) => void;
}

export function OpenOxygenConflictModal({
  openOrder,
  onChoose,
}: OpenOxygenConflictModalProps) {
  if (!openOrder) return null;

  return (
    <ActiveOpenOxygenConflictDialog openOrder={openOrder} onChoose={onChoose} />
  );
}

function ActiveOpenOxygenConflictDialog({
  openOrder,
  onChoose,
}: {
  openOrder: OpenOxygenCheckoutOrder;
  onChoose: (choice: OpenOxygenConflictChoice) => void;
}) {
  const dialogRef = useNativeModalDialog(() => onChoose('keep'));
  const formattedTotal = formatCurrency(
    openOrder.total,
    'NG',
    undefined,
    openOrder.currency || 'NGN'
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="open-oxygen-conflict-title"
      className="fixed inset-0 z-50 m-auto w-full max-w-md rounded-2xl border bg-background p-6 text-foreground shadow-xl backdrop:bg-black/50"
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <h2 id="open-oxygen-conflict-title" className="text-lg font-semibold">
            You already have an open Oxygen order
          </h2>
          <p className="text-sm text-muted-foreground">
            {openOrder.previousOrderNumber &&
              `Order #${openOrder.previousOrderNumber} is closed. `}
            Order{' '}
            <span className="font-medium text-foreground">
              #{openOrder.orderNumber}
            </span>{' '}
            ({formattedTotal}) is still awaiting payment.{' '}
            {openOrder.canCancel === false
              ? 'Resume this order or review your orders before starting a new one.'
              : 'Resume it or cancel it before creating a new order.'}
          </p>
        </div>

        <div className="flex flex-col gap-2 pt-2">
          <Button
            type="button"
            onClick={() => onChoose('resume')}
            className="w-full"
          >
            Resume Existing Order
          </Button>
          {openOrder.canCancel !== false ? (
            <Button
              type="button"
              variant="destructive"
              onClick={() => onChoose('cancel_and_continue')}
              className="w-full"
            >
              Cancel Previous &amp; Continue
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            onClick={() => onChoose('keep')}
            className="w-full"
          >
            Keep Previous
          </Button>
        </div>
      </div>
    </dialog>
  );
}
