import { AlertCircle, CheckCircle } from 'lucide-react';
import type { ShippingCalculationResult } from '@/app/actions/repair';
import { cn } from '@/lib/utils';

interface RepairReviewFormData {
  deviceType?: string;
  deviceModel?: string;
  issueDescription?: string;
  customerName?: string;
  customerPhone?: string;
  preferredDate?: string;
  serviceType?: string;
  pickupAddress?: string;
}

interface RepairReviewStepProps {
  formData: RepairReviewFormData;
  shippingQuote: ShippingCalculationResult | null;
}

/**
 * Step 2 of the repair booking wizard: a read-only summary of everything the
 * customer entered, plus the "this isn't a confirmed appointment yet" notice.
 * Pure presentational — no react-hook-form dependency.
 */
export function RepairReviewStep({
  formData,
  shippingQuote,
}: RepairReviewStepProps) {
  return (
    <div className="space-y-6">
      <div className="repair-wizard-review space-y-4 rounded-2xl bg-muted/50 p-5 sm:p-6">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <CheckCircle className="size-5 text-primary" /> Summary
        </h3>

        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Device</dt>
            <dd className="break-words font-medium">
              {formData.deviceType} - {formData.deviceModel}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Issue</dt>
            <dd className="break-words font-medium">
              {formData.issueDescription}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Contact</dt>
            <dd className="break-words font-medium">{formData.customerName}</dd>
            <dd className="text-xs text-muted-foreground">
              {formData.customerPhone}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Preferred date</dt>
            <dd className="break-words font-medium">
              {formData.preferredDate
                ? new Date(formData.preferredDate).toLocaleDateString()
                : 'As soon as possible'}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">Service Method</dt>
            <dd className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 font-medium capitalize">
                {formData.serviceType}
                {formData.serviceType === 'pickup' &&
                  formData.pickupAddress && (
                    <span className="block break-words text-xs text-muted-foreground normal-case">
                      ({formData.pickupAddress})
                    </span>
                  )}
              </p>
              {formData.serviceType === 'pickup' && shippingQuote && (
                <span
                  className={cn(
                    'rounded px-2 py-0.5 text-sm font-bold',
                    shippingQuote.isFree
                      ? 'bg-green-100 text-green-700'
                      : 'bg-gray-100 text-gray-700'
                  )}
                >
                  {shippingQuote.formattedPrice}
                </span>
              )}
            </dd>
          </div>
        </dl>
      </div>

      <div className="flex items-start gap-3 rounded-md bg-blue-50 p-4 text-sm text-blue-800">
        <AlertCircle className="mt-0.5 size-5 shrink-0" />
        <p>
          Submitting this request does not guarantee an appointment slot. The
          merchant will review and confirm availability.
        </p>
      </div>
    </div>
  );
}
