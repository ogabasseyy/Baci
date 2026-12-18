import { Check, Clock, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

const INTERRUPTED_PROGRESS_LABELS = new Map([
  ['awaiting_payment', 'Awaiting payment'],
  ['payment_failed', 'Payment failed'],
  ['cancelled', 'Order Cancelled'],
  ['failed', 'Order Failed'],
  ['returned', 'Order Returned'],
]);

export function TrackOrderProgress({
  status,
  latestUpdate,
}: {
  status: string;
  latestUpdate: string;
}) {
  const stages = [
    { id: 'placed', label: 'Placed' },
    { id: 'processing', label: 'Processing' },
    { id: 'shipped', label: 'Shipped' },
    { id: 'delivered', label: 'Delivered' },
  ];

  // Normalize status for comparison
  const normalizedStatus = status.toLowerCase();
  const label = INTERRUPTED_PROGRESS_LABELS.get(normalizedStatus);
  if (label) {
    const isWaiting = normalizedStatus === 'awaiting_payment';
    const StatusIcon = isWaiting ? Clock : XCircle;
    return (
      <div className="py-5 w-full max-w-2xl mx-auto">
        <output aria-label={label} className="flex flex-col items-center gap-3">
          <div
            className={cn(
              'size-12 rounded-full flex items-center justify-center',
              isWaiting
                ? 'bg-muted text-muted-foreground'
                : 'bg-destructive/10 text-destructive'
            )}
          >
            <StatusIcon aria-hidden="true" className="size-7" />
          </div>
          <span
            className={cn(
              'inline-block px-4 py-1.5 rounded-full text-sm font-medium border',
              isWaiting
                ? 'bg-muted text-muted-foreground'
                : 'bg-destructive/10 text-destructive border-destructive/20'
            )}
          >
            {label}
          </span>
        </output>
        <div className="mt-6 text-center">
          <p className="tracking-update text-sm text-muted-foreground bg-gray-50 dark:bg-gray-900 inline-block px-4 py-1.5 rounded-full border border-gray-100 dark:border-gray-800">
            Latest update: {latestUpdate}
          </p>
        </div>
      </div>
    );
  }

  // Determine active index
  let activeIndex = 0;
  if (normalizedStatus === 'delivered' || normalizedStatus === 'completed')
    activeIndex = 3;
  else if (normalizedStatus === 'shipped') activeIndex = 2;
  else if (['confirmed', 'processing', 'current'].includes(normalizedStatus))
    activeIndex = 1;
  else activeIndex = 0; // pending/placed

  return (
    <div className="py-5 w-full max-w-2xl mx-auto">
      <div
        className="tracking-stages relative grid grid-cols-4 items-start"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={stages.length - 1}
        aria-valuenow={activeIndex}
        aria-valuetext={stages[activeIndex].label}
        aria-label="Order progress"
      >
        <div className="tracking-stage-track" aria-hidden="true">
          <div
            style={{ width: `${(activeIndex / (stages.length - 1)) * 100}%` }}
          />
        </div>

        {stages.map((stage, index) => {
          const isCompleted = index <= activeIndex;

          return (
            <div
              key={stage.id}
              className="relative z-10 flex min-w-0 flex-col items-center gap-2"
            >
              <div
                className={cn(
                  'tracking-stage-marker rounded-full flex items-center justify-center border-2',
                  isCompleted
                    ? 'tracking-stage-marker-current'
                    : 'tracking-stage-marker-pending',
                  index === activeIndex && 'tracking-stage-marker-active'
                )}
              >
                {isCompleted ? (
                  <Check className="size-5 font-bold" strokeWidth={3} />
                ) : (
                  <div className="size-2.5 rounded-full bg-gray-300 dark:bg-gray-600" />
                )}
              </div>
              <div className="tracking-stage-label text-center">
                <p
                  className={cn(
                    'font-medium',
                    isCompleted
                      ? 'tracking-stage-label-current font-bold'
                      : 'text-muted-foreground'
                  )}
                >
                  {stage.label}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-5 text-center">
        <p className="tracking-update text-sm text-muted-foreground bg-gray-50 dark:bg-gray-900 inline-block px-4 py-1.5 rounded-full border border-gray-100 dark:border-gray-800">
          Latest update: {latestUpdate}
        </p>
      </div>
    </div>
  );
}
